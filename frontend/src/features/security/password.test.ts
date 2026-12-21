// @vitest-environment node
import "@vitest/web-worker";
import { beforeAll, expect, it, vi } from "vitest";
import * as api from "../../api/account";
import { ApiError } from "../../api/client";
import { CryptoError } from "../../crypto/error";
import { decryptItem, encryptItem, newItemId } from "../../crypto/items";
import { deriveMasterKeys } from "../../crypto/kdf";
import { openVault, type VaultKeyCopy } from "../../crypto/keys";
import type { Item } from "../../crypto/schema";
import { prepareAccount } from "../auth/newAccount";
import { explainConfirmation, prepareNewPassword } from "./password";

vi.mock("../../api/account");

const current = "Çilek reçeli, yedi kavanoz";
const next = "Mavi bisiklet, dört simit";
const note: Item = { type: "note", name: "Note", folderId: null, favorite: false, text: "secret" };
let account: api.NewAccount;
let master: VaultKeyCopy;

beforeAll(async () => {
  ({ data: account } = await prepareAccount(current));
  const copy = account.vault_keys.find(({ kind }) => kind === "master");
  if (!copy) throw new Error("The master copy of the vault key is missing.");
  master = copy;
}, 30_000);

it("the new password opens the same vault key, and the old one no longer does", async () => {
  vi.mocked(api.getVault).mockResolvedValue({ id: account.vault_id, key: master });
  const before = await openVault(
    account.vault_id,
    master,
    (await deriveMasterKeys(current, account)).kek,
  );
  const item = await encryptItem(before, newItemId(), 1, note);

  const change = await prepareNewPassword(account, current, next);
  // The server checks the old login key, and stores the rest.
  expect(change.auth_key).toBe(account.auth_key);
  expect(change.kdf_salt).not.toBe(account.kdf_salt);
  expect(change.kdf_params).toEqual(account.kdf_params);
  expect(change.vault_key.kind).toBe("master");
  const fresh = await deriveMasterKeys(next, change);
  expect(change.new_auth_key).toBe(fresh.authKey);
  const after = await openVault(account.vault_id, change.vault_key, fresh.kek);
  // The items are not encrypted again.
  expect(await decryptItem(after, item)).toEqual(note);
  const stale = await deriveMasterKeys(current, change);
  await expect(openVault(account.vault_id, change.vault_key, stale.kek)).rejects.toThrow("decrypt");
  const sent = JSON.stringify(change);
  expect(sent).not.toContain(current);
  expect(sent).not.toContain(next);
}, 30_000);

it("a wrong current password stops it before anything is prepared", async () => {
  vi.mocked(api.getVault).mockResolvedValue({ id: account.vault_id, key: master });
  const failure = await prepareNewPassword(account, "Yanlış parola, iki kavanoz", next).catch(
    (error: unknown) => error,
  );
  expect(failure).toEqual(new CryptoError("decrypt"));
}, 30_000);

it.each([
  ["the vault key does not open", new CryptoError("decrypt"), "changePassword.wrong"],
  ["the server refuses the key", new ApiError("invalid_credentials", 400), "changePassword.wrong"],
  ["too many attempts", new ApiError("locked_out", 429), "error.locked_out"],
  ["the server is unreachable", new ApiError("network"), "error.network"],
])("explains the failure when %s", (_name, error, text) => {
  expect(explainConfirmation("changePassword.wrong")(error)).toBe(text);
});
