import * as api from "../../api/account";
import { ApiError, onSessionEnd } from "../../api/client";
import { deriveMasterKeys } from "../../crypto/kdf";
import { openVault, type UnlockedVault } from "../../crypto/keys";
import type { Kek } from "../../crypto/primitives";
import { errorText } from "../../i18n/errors";
import type { MessageKey } from "../../i18n/messages";
import { startAutoLock } from "./autoLock";

export type Session =
  | { status: "loading" | "unreachable" }
  /** The notice says why a login that was under way has ended. */
  | { status: "loggedOut"; notice?: MessageKey }
  /** The login key was right, and the server waits for a 2FA code. */
  | { status: "twoFactor"; email: string }
  | { status: "locked"; account: api.Account }
  | { status: "unlocked"; account: api.Account; vault: UnlockedVault };

/** As long as the server waits for the code. */
const codeTime = 5 * 60_000;

/** What tabs tell each other: close the vault, or ask the server who is logged in. */
type TabMessage = "lock" | "changed";

/** Knows who is logged in. It is also the only place that keeps the key of the open vault. */
export class SessionStore {
  #session: Session = { status: "loading" };
  // Goes up whenever the vault has to be closed, so that an unlock still running then is dropped.
  #closings = 0;
  // While the server waits for the code. The vault opens with it once the code is right.
  #waiting: { kek: Kek; timer: ReturnType<typeof setTimeout> } | null = null;
  #channel: BroadcastChannel | null = null;
  readonly #listeners = new Set<() => void>();

  readonly getSession = (): Session => this.#session;

  readonly subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  };

  /** Asks the server who is logged in, then follows the clock and the other tabs until stopped. */
  start(): () => void {
    const channel = new BroadcastChannel("passbox");
    channel.onmessage = ({ data }: MessageEvent<TabMessage>) => {
      if (data === "lock") this.#close();
      else void this.refresh();
    };
    this.#channel = channel;
    const onPageShow = ({ persisted }: PageTransitionEvent) => {
      // The browser kept this page while the user was elsewhere, and it missed the messages.
      if (persisted) void this.refresh();
    };
    window.addEventListener("pageshow", onPageShow);
    const stopFollowing = [
      onSessionEnd(() => {
        this.#end();
      }),
      // Not told to the other tabs: the user may be working in one of them.
      startAutoLock(() => {
        this.#close();
      }),
      () => {
        window.removeEventListener("pageshow", onPageShow);
        channel.close();
      },
    ];
    void this.refresh();
    return () => {
      for (const stop of stopFollowing) stop();
    };
  }

  async refresh(): Promise<void> {
    this.#closings += 1;
    const loading: Session = { status: "loading" };
    this.#set(loading);
    let session: Session;
    try {
      session = { status: "locked", account: await api.getAccount() };
    } catch (error) {
      const known = error instanceof ApiError && error.code === "not_authenticated";
      session = { status: known ? "loggedOut" : "unreachable" };
    }
    // Something newer may have changed the state in the meantime.
    if (this.#session === loading) this.#set(session);
  }

  async logIn(email: string, password: string): Promise<void> {
    if (this.#session.status === "loggedOut" && this.#session.notice) {
      this.#set({ status: "loggedOut" });
    }
    const closings = this.#closings;
    const { authKey, kek } = await deriveMasterKeys(password, await api.getKdfSettings(email));
    const needsCode = await api.logIn(email, authKey);
    // Whoever was logged in before has been logged out.
    this.#tell("changed");
    if (!needsCode) {
      await this.#openVault(kek, closings);
    } else if (closings === this.#closings) {
      this.#set({ status: "twoFactor", email });
      this.#waiting = {
        kek,
        timer: setTimeout(() => {
          this.#endLogin("error.two_factor_expired");
        }, codeTime),
      };
    }
  }

  /** Opens the vault once the server has accepted the code. */
  async sendCode(code: string): Promise<void> {
    const waiting = this.#waiting;
    if (!waiting) return;
    const closings = this.#closings;
    try {
      await api.sendTwoFactorCode(code);
    } catch (error) {
      const ended =
        error instanceof ApiError && ["two_factor_expired", "locked_out"].includes(error.code);
      // Wrong codes and lost connections can be tried again; the login page says why not these.
      if (!ended) throw error;
      if (closings === this.#closings) this.#endLogin(errorText(error));
      return;
    }
    this.#tell("changed");
    if (closings !== this.#closings) {
      // The login was left meanwhile. The session is open, but the vault waits for the password.
      await this.refresh();
      return;
    }
    try {
      await this.#openVault(waiting.kek, closings);
    } catch (error) {
      // This page is gone by now.
      this.#set({ status: "loggedOut", notice: errorText(error) });
    }
  }

  /** After a recovery, which has logged this browser in with the new Master Password. */
  async recovered(vault: UnlockedVault): Promise<void> {
    this.#closings += 1;
    const closings = this.#closings;
    this.#tell("changed");
    const account = await api.getAccount();
    if (closings === this.#closings) this.#set({ status: "unlocked", account, vault });
    else await this.refresh();
  }

  /** Back to the login page. The server forgets the login after five minutes by itself. */
  cancelLogin(): void {
    if (this.#session.status === "twoFactor") this.#endLogin();
  }

  async unlock(password: string): Promise<void> {
    if (this.#session.status !== "locked") return;
    const { account } = this.#session;
    const closings = this.#closings;
    const { kek } = await deriveMasterKeys(password, account);
    const vault = await openOwnVault(kek);
    if (closings === this.#closings) this.#set({ status: "unlocked", account, vault });
  }

  lock(): void {
    this.#close();
    this.#tell("lock");
  }

  /**
   * Shows the account as the server has it after a change in this tab, such as 2FA. If the server
   * cannot be reached, the vault stays as it is and the error goes to the caller.
   */
  async reloadAccount(): Promise<void> {
    const session = this.#session;
    if (session.status !== "unlocked" && session.status !== "locked") return;
    const account = await api.getAccount();
    // Something else may have changed the state in the meantime.
    if (this.#session === session) this.#set({ ...session, account });
  }

  /** The other tabs lock as well, because they would unlock with the old settings. */
  async passwordChanged(): Promise<void> {
    this.#tell("changed");
    try {
      await this.reloadAccount();
    } catch {
      // Neither would this tab: it asks the server again, as after a reload.
      await this.refresh();
    }
  }

  async logOut(): Promise<void> {
    // The vault is closed first, so it does not stay open if the server cannot be reached.
    this.#closings += 1;
    this.#set({ status: "loading" });
    this.#tell("lock");
    try {
      await api.logOut();
    } catch {
      // refresh() shows what the state really is.
    }
    this.#tell("changed");
    await this.refresh();
  }

  #close(): void {
    this.#closings += 1;
    if (this.#session.status === "unlocked") {
      this.#set({ status: "locked", account: this.#session.account });
    }
  }

  #end(): void {
    this.#closings += 1;
    this.#set({ status: "loggedOut" });
  }

  #endLogin(notice?: MessageKey): void {
    // A code that is still on its way can open the session now, but not the vault.
    this.#closings += 1;
    this.#set(notice ? { status: "loggedOut", notice } : { status: "loggedOut" });
  }

  async #openVault(kek: Kek, closings: number): Promise<void> {
    try {
      const [account, vault] = await Promise.all([api.getAccount(), openOwnVault(kek)]);
      if (closings === this.#closings) this.#set({ status: "unlocked", account, vault });
      else await this.refresh();
    } catch (error) {
      // The password was right, so the lock screen could not explain this. The login page can.
      this.#end();
      await api.logOut().catch(() => undefined);
      this.#tell("changed");
      throw error;
    }
  }

  #set(session: Session): void {
    if (session.status !== "twoFactor" && this.#waiting) {
      clearTimeout(this.#waiting.timer);
      // The KEK is not kept a moment longer than the login needs it.
      this.#waiting = null;
    }
    this.#session = session;
    for (const listener of this.#listeners) listener();
  }

  #tell(message: TabMessage): void {
    this.#channel?.postMessage(message);
  }
}

async function openOwnVault(kek: Kek): Promise<UnlockedVault> {
  const { id, key } = await api.getVault();
  return openVault(id, key, kek);
}
