import { afterEach, beforeEach, expect, it, vi } from "vitest";
import * as api from "../../api/account";
import { ApiError } from "../../api/client";
import { CryptoError } from "../../crypto/error";
import * as kdf from "../../crypto/kdf";
import * as keys from "../../crypto/keys";
import type { DerivedKeys } from "../../crypto/primitives";
import { SessionStore } from "./session";

vi.mock("../../api/account");
vi.mock("../../crypto/kdf");
vi.mock("../../crypto/keys");

const account: api.Account = {
  email: "ayse@example.com",
  is_admin: false,
  two_factor: null,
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
