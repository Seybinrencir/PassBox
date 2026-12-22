// @vitest-environment node
import "@vitest/web-worker";
import { expect, it, vi } from "vitest";
import * as api from "../../api/account";
import { ApiError } from "../../api/client";
import { openVault } from "../../crypto/keys";
import { readRecoveryKey } from "../../crypto/recovery";
import { prepareAccount } from "./newAccount";
import { SessionStore } from "./session";

vi.mock("../../api/account");

it("a new account can log in, unlock and recover with what the server has stored", async () => {
  const email = "ayse@example.com";
  const password = "Çilek reçeli, yedi kavanoz";
  const { recoveryKey, data } = await prepareAccount(password);
  const [master, recovery] = data.vault_keys;
  if (!master || !recovery) throw new Error("A copy of the vault key is missing.");
  const { kdf_salt, kdf_params } = data;
  vi.mocked(api.getKdfSettings).mockResolvedValue({ kdf_salt, kdf_params });
  const account = {
    ...{ email, is_admin: false, two_factor: null, two_factor_required: false },
    ...{ kdf_salt, kdf_params },
  };
  vi.mocked(api.getAccount).mockResolvedValue(account);
  vi.mocked(api.getVault).mockResolvedValue({ id: data.vault_id, key: master });
  vi.mocked(api.logIn).mockImplementation((_email, key) =>
    key === data.auth_key
      ? Promise.resolve(false)
      : Promise.reject(new ApiError("invalid_credentials", 400)),
  );

  const store = new SessionStore();
  await expect(store.logIn(email, "another password")).rejects.toThrow("invalid_credentials");
  await store.logIn(email, password);
  expect(store.getSession().status).toBe("unlocked");
  store.lock();
  await expect(store.unlock("another password")).rejects.toThrow("decrypt");
  expect(store.getSession().status).toBe("locked");
  await store.unlock(password);
  expect(store.getSession().status).toBe("unlocked");

  const { authKey, kek } = await readRecoveryKey(recoveryKey);
  expect(authKey).toBe(data.recovery_auth_key);
  await expect(openVault(data.vault_id, recovery, kek)).resolves.toBeDefined();
  expect(JSON.stringify(data)).not.toContain(recoveryKey);
  // Five derivations with the real settings.
}, 30_000);
