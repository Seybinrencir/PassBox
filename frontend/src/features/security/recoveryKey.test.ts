// @vitest-environment node
import "@vitest/web-worker";
import { beforeAll, expect, it, vi } from "vitest";
import * as api from "../../api/account";
import { CryptoError } from "../../crypto/error";
import { decryptItem, encryptItem, newItemId } from "../../crypto/items";
import { deriveMasterKeys } from "../../crypto/kdf";
import { openVault, type VaultKeyCopy } from "../../crypto/keys";
import { readRecoveryKey } from "../../crypto/recovery";
import type { Item } from "../../crypto/schema";
import { prepareAccount } from "../auth/newAccount";
import { prepareRecoveryKey } from "./recoveryKey";

vi.mock("../../api/account");

const password = "Çilek reçeli, yedi kavanoz";
const note: Item = { type: "note", name: "Note", folderId: null, favorite: false, text: "secret" };
let account: api.NewAccount;
let oldKey: string;
let master: VaultKeyCopy;

beforeAll(async () => {
  ({ data: account, recoveryKey: oldKey } = await prepareAccount(password));
  const copy = account.vault_keys.find(({ kind }) => kind === "master");
  if (!copy) throw new Error("The master copy of the vault key is missing.");
  master = copy;
}, 30_000);

it("the new Recovery Key opens the same vault, and the old one no longer does", async () => {
  vi.mocked(api.getVault).mockResolvedValue({ id: account.vault_id, key: master });
  const { kek } = await deriveMasterKeys(password, account);
  const item = await encryptItem(
    await openVault(account.vault_id, master, kek),
    newItemId(),
    1,
    note,
  );

  const { text, renewal } = await prepareRecoveryKey(account, password);
  expect(text).not.toBe(oldKey);
  expect(renewal.auth_key).toBe(account.auth_key);
  expect(renewal.vault_key.kind).toBe("recovery");
  const fresh = await readRecoveryKey(text);
  expect(renewal.recovery_auth_key).toBe(fresh.authKey);
  const vault = await openVault(account.vault_id, renewal.vault_key, fresh.kek);
  expect(await decryptItem(vault, item)).toEqual(note);
  const stale = await readRecoveryKey(oldKey);
  await expect(openVault(account.vault_id, renewal.vault_key, stale.kek)).rejects.toThrow(
    "decrypt",
  );
  const sent = JSON.stringify(renewal);
  for (const secret of [password, text, text.replaceAll("-", "")]) {
    expect(sent).not.toContain(secret);
  }
}, 30_000);

it("a wrong Master Password gives no new key", async () => {
  vi.mocked(api.getVault).mockResolvedValue({ id: account.vault_id, key: master });
  const failure = await prepareRecoveryKey(account, "Yanlış parola, iki kavanoz").catch(
    (error: unknown) => error,
  );
  expect(failure).toEqual(new CryptoError("decrypt"));
}, 30_000);
