import { afterEach, beforeEach, expect, it, vi } from "vitest";
import * as api from "../../api/account";
import { ApiError, request } from "../../api/client";
import { startTwoFactor } from "../../api/security";
import { CryptoError } from "../../crypto/error";
import * as kdf from "../../crypto/kdf";
import * as keys from "../../crypto/keys";
import type { DerivedKeys } from "../../crypto/primitives";
import { SessionStore } from "./session";

vi.mock("../../api/account");
vi.mock("../../api/security");
vi.mock("../../crypto/kdf");
vi.mock("../../crypto/keys");

const account: api.Account = {
  email: "ayse@example.com",
  is_admin: false,
  two_factor: null,
  two_factor_required: false,
  kdf_salt: "salt",
  kdf_params: { algorithm: "argon2id", memory_kib: 65536, iterations: 3, parallelism: 4 },
};
const vault = { id: "vault", key: {} as CryptoKey };
const loggedOut = new ApiError("not_authenticated", 401);
let stops: (() => void)[] = [];

beforeEach(() => {
  vi.mocked(api.getAccount).mockResolvedValue(account);
  vi.mocked(api.logOut).mockResolvedValue();
  vi.mocked(api.getVault).mockResolvedValue({ id: "vault", key: {} as keys.VaultKeyCopy });
  vi.mocked(kdf.deriveMasterKeys).mockResolvedValue({ authKey: "key", kek: {} } as DerivedKeys);
  vi.mocked(keys.openVault).mockResolvedValue(vault);
});

afterEach(() => {
  for (const stop of stops) stop();
  stops = [];
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

async function openTab(): Promise<SessionStore> {
  const tab = new SessionStore();
  stops.push(tab.start());
  await vi.waitUntil(() => tab.getSession().status !== "loading");
  return tab;
}

async function openUnlockedTab(): Promise<SessionStore> {
  const tab = await openTab();
  await tab.unlock("password");
  expect(tab.getSession()).toEqual({ status: "unlocked", account, vault });
  return tab;
}

async function waitForStatus(tab: SessionStore, status: string): Promise<void> {
  await vi.waitFor(() => {
    expect(tab.getSession().status).toBe(status);
  });
}

it("asks for the password again after a reload", async () => {
  expect((await openTab()).getSession()).toEqual({ status: "locked", account });
});

it.each([
  ["asks for a login without a session", loggedOut, "loggedOut"],
  ["says if the server cannot be reached", new ApiError("network"), "unreachable"],
])("%s", async (_name, error, status) => {
  vi.mocked(api.getAccount).mockRejectedValue(error);
  expect((await openTab()).getSession().status).toBe(status);
});

it("opens the vault at login", async () => {
  vi.mocked(api.getAccount).mockRejectedValueOnce(loggedOut);
  const tab = await openTab();
  await tab.logIn(account.email, "password");
  expect(api.logIn).toHaveBeenCalledWith(account.email, "key");
  expect(tab.getSession()).toEqual({ status: "unlocked", account, vault });
});

it("stays on the login page if the server refuses the key", async () => {
  vi.mocked(api.getAccount).mockRejectedValue(loggedOut);
  vi.mocked(api.logIn).mockRejectedValue(new ApiError("invalid_credentials", 400));
  const tab = await openTab();
  await expect(tab.logIn(account.email, "wrong")).rejects.toThrow("invalid_credentials");
  expect(tab.getSession().status).toBe("loggedOut");
  expect(api.getVault).not.toHaveBeenCalled();
});

it("logs out again if the login worked but the vault does not open", async () => {
  vi.mocked(api.getAccount).mockRejectedValueOnce(loggedOut);
  vi.mocked(keys.openVault).mockRejectedValue(new CryptoError("decrypt"));
  const tab = await openTab();
  const seen: string[] = [];
  tab.subscribe(() => seen.push(tab.getSession().status));
  await expect(tab.logIn(account.email, "password")).rejects.toThrow("decrypt");
  expect(api.logOut).toHaveBeenCalledOnce();
  // Any other state would remove the login form, and the explanation with it.
  expect(new Set(seen)).toEqual(new Set(["loggedOut"]));
});

/** A tab where the login key was right and the server waits for the 2FA code. */
async function openWaitingTab(): Promise<{ tab: SessionStore; kek: object }> {
  vi.mocked(api.getAccount).mockRejectedValueOnce(loggedOut);
  const kek = { kind: "master" };
  vi.mocked(kdf.deriveMasterKeys).mockResolvedValue({ authKey: "key", kek } as DerivedKeys);
  vi.mocked(api.logIn).mockResolvedValue(true);
  const tab = await openTab();
  await tab.logIn(account.email, "password");
  expect(tab.getSession()).toEqual({ status: "twoFactor", email: account.email });
  return { tab, kek };
}

it("opens the vault only after the 2FA code", async () => {
  const { tab, kek } = await openWaitingTab();
  expect(api.getVault).not.toHaveBeenCalled();
  vi.mocked(api.sendTwoFactorCode).mockRejectedValueOnce(new ApiError("code_invalid", 400));
  await expect(tab.sendCode("000000")).rejects.toThrow("code_invalid");
  expect(tab.getSession().status).toBe("twoFactor");

  await tab.sendCode("123456");
  expect(api.sendTwoFactorCode).toHaveBeenLastCalledWith("123456");
  expect(keys.openVault).toHaveBeenCalledWith("vault", {}, kek);
  expect(tab.getSession()).toEqual({ status: "unlocked", account, vault });
});

it.each([
  ["two_factor_expired", "error.two_factor_expired"],
  ["locked_out", "error.locked_out"],
])("starts the login over when the server says %s", async (code, notice) => {
  const { tab } = await openWaitingTab();
  vi.mocked(api.sendTwoFactorCode).mockRejectedValue(new ApiError(code, 400));
  await tab.sendCode("123456");
  expect(tab.getSession()).toEqual({ status: "loggedOut", notice });
  await tab.sendCode("123456");
  expect(api.sendTwoFactorCode).toHaveBeenCalledOnce();

  // The notice goes away with the next attempt.
  vi.mocked(api.logIn).mockRejectedValue(new ApiError("invalid_credentials", 400));
  await expect(tab.logIn(account.email, "wrong")).rejects.toThrow("invalid_credentials");
  expect(tab.getSession()).toEqual({ status: "loggedOut" });
});

it("drops the key when the server stops waiting for the code", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  const { tab } = await openWaitingTab();
  vi.advanceTimersByTime(5 * 60_000 - 1);
  expect(tab.getSession().status).toBe("twoFactor");
  vi.advanceTimersByTime(1);
  expect(tab.getSession()).toEqual({ status: "loggedOut", notice: "error.two_factor_expired" });
  await tab.sendCode("123456");
  expect(api.sendTwoFactorCode).not.toHaveBeenCalled();
});

it("goes back to the login page without the key", async () => {
  const { tab } = await openWaitingTab();
  tab.cancelLogin();
  expect(tab.getSession()).toEqual({ status: "loggedOut" });
  await tab.sendCode("123456");
  expect(api.sendTwoFactorCode).not.toHaveBeenCalled();
});

it("does not open the vault with a code that arrives after the login was left", async () => {
  const { tab } = await openWaitingTab();
  let accept: () => void = () => undefined;
  vi.mocked(api.sendTwoFactorCode).mockReturnValue(
    new Promise((resolve) => {
      accept = resolve;
    }),
  );
  const sending = tab.sendCode("123456");
  tab.cancelLogin();
  accept();
  await sending;
  // The server did open the session, so the lock screen asks for the password.
  expect(tab.getSession()).toEqual({ status: "locked", account });
  expect(keys.openVault).not.toHaveBeenCalled();
});

it("drops the key when another tab logs in meanwhile", async () => {
  const { tab } = await openWaitingTab();
  const other = await openTab();
  vi.mocked(api.logIn).mockResolvedValue(false);
  await other.logIn(account.email, "password");
  await waitForStatus(tab, "locked");
  await tab.sendCode("123456");
  expect(api.sendTwoFactorCode).not.toHaveBeenCalled();
});

it("explains on the login page why the vault did not open after the code", async () => {
  const { tab } = await openWaitingTab();
  vi.mocked(keys.openVault).mockRejectedValue(new CryptoError("decrypt"));
  await tab.sendCode("123456");
  expect(tab.getSession()).toEqual({ status: "loggedOut", notice: "error.decrypt" });
  expect(api.logOut).toHaveBeenCalledOnce();
});

it("opens the vault that a recovery has opened, and the other tabs ask the server", async () => {
  vi.mocked(api.getAccount).mockRejectedValueOnce(loggedOut).mockRejectedValueOnce(loggedOut);
  const [tab, other] = [await openTab(), await openTab()];
  const recovered = { id: "vault", key: {} as CryptoKey };
  await tab.recovered(recovered);
  expect(tab.getSession()).toEqual({ status: "unlocked", account, vault: recovered });
  // The other tab is logged in too, but it does not have the key.
  await vi.waitFor(() => {
    expect(other.getSession()).toEqual({ status: "locked", account });
  });
  expect(keys.openVault).not.toHaveBeenCalled();
});

/** The account of someone who still has to set up a mandatory 2FA. */
const lacking: api.Account = { ...account, two_factor_required: true };

it("asks for the setup of a mandatory 2FA instead of the password", async () => {
  vi.mocked(api.getAccount).mockResolvedValue(lacking);
  expect((await openTab()).getSession()).toEqual({ status: "twoFactorSetup", account: lacking });
  const ready = { ...lacking, two_factor: { backup_codes_left: 10 } };
  vi.mocked(api.getAccount).mockResolvedValue(ready);
  expect((await openTab()).getSession()).toEqual({ status: "locked", account: ready });
});

it("goes on with the setup after a login that did not get the vault", async () => {
  vi.mocked(api.getAccount).mockRejectedValueOnce(loggedOut).mockResolvedValue(lacking);
  vi.mocked(api.getVault).mockRejectedValue(new ApiError("two_factor_required", 403));
  const tab = await openTab();
  await tab.logIn(account.email, "password");
  expect(tab.getSession()).toEqual({ status: "twoFactorSetup", account: lacking });
  expect(api.logOut).not.toHaveBeenCalled();
});

it("does not keep the vault of a recovery that still needs the setup", async () => {
  vi.mocked(api.getAccount).mockRejectedValueOnce(loggedOut).mockResolvedValue(lacking);
  const tab = await openTab();
  await tab.recovered(vault);
  expect(tab.getSession()).toEqual({ status: "twoFactorSetup", account: lacking });
});

it.each([
  ["another request is refused", () => Promise.resolve()],
  ["the user turns 2FA off", (tab: SessionStore) => tab.reloadAccount()],
])("closes an open vault for the setup when %s", async (_name, act) => {
  const tab = await openUnlockedTab();
  vi.mocked(api.getAccount).mockResolvedValue(lacking);
  vi.stubGlobal("fetch", () =>
    Promise.resolve(new Response('{"code": "two_factor_required"}', { status: 403 })),
  );
  await act(tab);
  if (tab.getSession().status === "unlocked") {
    await expect(request("GET", "vaults/")).rejects.toThrow("two_factor_required");
  }
  await waitForStatus(tab, "twoFactorSetup");
});

/** A tab where the Master Password was right and the page shows the QR code. */
async function openSetupTab(): Promise<{ tab: SessionStore; kek: object }> {
  vi.mocked(api.getAccount).mockResolvedValue(lacking);
  const kek = { kind: "master" };
  vi.mocked(kdf.deriveMasterKeys).mockResolvedValue({ authKey: "key", kek } as DerivedKeys);
  vi.mocked(startTwoFactor).mockResolvedValue({ secret: "SECRET", uri: "otpauth://" });
  const tab = await openTab();
  expect(await tab.startTwoFactorSetup("password")).toEqual({
    secret: "SECRET",
    uri: "otpauth://",
  });
  expect(kdf.deriveMasterKeys).toHaveBeenCalledWith("password", lacking);
  expect(startTwoFactor).toHaveBeenCalledWith("key");
  return { tab, kek };
}

it("opens the vault after the setup without asking for the password again", async () => {
  const { tab, kek } = await openSetupTab();
  const other = await openTab();
  const ready = { ...lacking, two_factor: { backup_codes_left: 10 } };
  vi.mocked(api.getAccount).mockRejectedValueOnce(new ApiError("network")).mockResolvedValue(ready);
  await expect(tab.finishTwoFactorSetup()).rejects.toThrow("network");
  // The page still shows the backup codes, and the user can try again.
  expect(tab.getSession().status).toBe("twoFactorSetup");

  await tab.finishTwoFactorSetup();
  expect(keys.openVault).toHaveBeenLastCalledWith("vault", {}, kek);
  expect(tab.getSession()).toEqual({ status: "unlocked", account: ready, vault });
  await vi.waitFor(() => {
    expect(other.getSession()).toEqual({ status: "locked", account: ready });
  });
});

it("keeps no key if the server refuses the password of the setup", async () => {
  vi.mocked(api.getAccount).mockResolvedValue(lacking);
  vi.mocked(startTwoFactor).mockRejectedValue(new ApiError("invalid_credentials", 400));
  const tab = await openTab();
  await expect(tab.startTwoFactorSetup("wrong")).rejects.toThrow("invalid_credentials");
  await tab.finishTwoFactorSetup();
  expect(api.getVault).not.toHaveBeenCalled();
});

it("starts the setup over, without the key, when the page was left", async () => {
  const { tab } = await openSetupTab();
  const seen: string[] = [];
  tab.subscribe(() => seen.push(tab.getSession().status));
  window.dispatchEvent(new Event("pagehide"));
  await waitForStatus(tab, "twoFactorSetup");
  // In between, the page and the secret on it were gone.
  expect(seen).toEqual(["loading", "twoFactorSetup"]);
  await tab.finishTwoFactorSetup();
  expect(api.getVault).not.toHaveBeenCalled();
});

it("stays locked with a wrong password", async () => {
  vi.mocked(keys.openVault).mockRejectedValue(new CryptoError("decrypt"));
  const tab = await openTab();
  await expect(tab.unlock("wrong")).rejects.toThrow("decrypt");
  expect(tab.getSession()).toEqual({ status: "locked", account });
});

it("drops the key when the vault is locked", async () => {
  const tab = await openUnlockedTab();
  tab.lock();
  expect(tab.getSession()).toEqual({ status: "locked", account });
});

it("drops an unlock that finishes after the page was left", async () => {
  const tab = await openTab();
  let finish: (opened: keys.UnlockedVault) => void = () => undefined;
  vi.mocked(keys.openVault).mockReturnValue(
    new Promise((resolve) => {
      finish = resolve;
    }),
  );
  const unlocking = tab.unlock("password");
  await vi.waitUntil(() => vi.mocked(keys.openVault).mock.calls.length > 0);
  window.dispatchEvent(new Event("pagehide"));
  finish(vault);
  await unlocking;
  expect(tab.getSession()).toEqual({ status: "locked", account });
});

it("still shows who is logged in if the page was left while the server was asked", async () => {
  let answer: (account: api.Account) => void = () => undefined;
  vi.mocked(api.getAccount).mockReturnValue(
    new Promise((resolve) => {
      answer = resolve;
    }),
  );
  const tab = new SessionStore();
  stops.push(tab.start());
  window.dispatchEvent(new Event("pagehide"));
  answer(account);
  await waitForStatus(tab, "locked");
});

it("asks the server again when the browser brings back a page that was left", async () => {
  const tab = await openUnlockedTab();
  window.dispatchEvent(new Event("pagehide"));
  vi.mocked(api.getAccount).mockRejectedValue(loggedOut);
  window.dispatchEvent(Object.assign(new Event("pageshow"), { persisted: true }));
  await waitForStatus(tab, "loggedOut");
});

it("locking one tab locks the others", async () => {
  const [first, second] = [await openUnlockedTab(), await openUnlockedTab()];
  first.lock();
  await waitForStatus(second, "locked");
});

it("logging out in one tab logs the others out", async () => {
  const [first, second] = [await openUnlockedTab(), await openUnlockedTab()];
  vi.mocked(api.logOut).mockImplementation(() => {
    vi.mocked(api.getAccount).mockRejectedValue(loggedOut);
    return Promise.resolve();
  });
  await first.logOut();
  expect(first.getSession().status).toBe("loggedOut");
  await waitForStatus(second, "loggedOut");
});

it("another user who logs in in one tab closes the vault in the others", async () => {
  const [first, second] = [await openUnlockedTab(), await openUnlockedTab()];
  const other = { ...account, email: "mehmet@example.com" };
  vi.mocked(api.getAccount).mockResolvedValue(other);
  await first.logIn(other.email, "password");
  await vi.waitFor(() => {
    expect(second.getSession()).toEqual({ status: "locked", account: other });
  });
});

it("shows the account as the server has it after a change, and locks the other tabs", async () => {
  const [first, second] = [await openUnlockedTab(), await openUnlockedTab()];
  const changed = { ...account, kdf_salt: "new salt" };
  vi.mocked(api.getAccount).mockResolvedValue(changed);
  await first.passwordChanged();
  // The vault key stays the same, so this tab keeps it.
  expect(first.getSession()).toEqual({ status: "unlocked", account: changed, vault });
  await vi.waitFor(() => {
    expect(second.getSession()).toEqual({ status: "locked", account: changed });
  });
});

it("shows a change of the account without locking any tab", async () => {
  const [first, second] = [await openUnlockedTab(), await openUnlockedTab()];
  const changed = { ...account, two_factor: { backup_codes_left: 10 } };
  vi.mocked(api.getAccount).mockResolvedValue(changed);
  await first.reloadAccount();
  expect(first.getSession()).toEqual({ status: "unlocked", account: changed, vault });
  expect(second.getSession()).toEqual({ status: "unlocked", account, vault });

  vi.mocked(api.getAccount).mockRejectedValue(new ApiError("network"));
  await expect(first.reloadAccount()).rejects.toThrow("network");
  expect(first.getSession()).toEqual({ status: "unlocked", account: changed, vault });
});

it("asks the server again if the changed account cannot be read", async () => {
  const tab = await openUnlockedTab();
  vi.mocked(api.getAccount).mockRejectedValue(new ApiError("network"));
  await tab.passwordChanged();
  // The vault would ask for the new password with the old settings.
  expect(tab.getSession().status).toBe("unreachable");
});

it("closes the vault at logout even if the server cannot be reached", async () => {
  const tab = await openUnlockedTab();
  vi.mocked(api.logOut).mockRejectedValue(new ApiError("network"));
  vi.mocked(api.getAccount).mockRejectedValue(new ApiError("network"));
  const leaving = tab.logOut();
  expect(tab.getSession().status).toBe("loading");
  await leaving;
  expect(tab.getSession().status).toBe("unreachable");
});
