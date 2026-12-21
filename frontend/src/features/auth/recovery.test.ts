// @vitest-environment node
import "@vitest/web-worker";
import { expect, it } from "vitest";
import { CryptoError } from "../../crypto/error";
import { decryptItem, encryptItem, newItemId } from "../../crypto/items";
import { deriveMasterKeys } from "../../crypto/kdf";
import { openVault, type VaultKeyCopy } from "../../crypto/keys";
import { readRecoveryKey } from "../../crypto/recovery";
import type { Item } from "../../crypto/schema";
import { prepareAccount } from "./newAccount";
import { prepareRecovery } from "./recovery";

const note: Item = { type: "note", name: "Note", folderId: null, favorite: false, text: "secret" };

function copyOf(copies: VaultKeyCopy[], kind: VaultKeyCopy["kind"]): VaultKeyCopy {
  const copy = copies.find((each) => each.kind === kind);
  if (!copy) throw new Error(`The ${kind} copy of the vault key is missing.`);
  return copy;
}

it("a new Master Password and Recovery Key open the same vault, and the old key does not", async () => {
  const forgotten = "Çilek reçeli, yedi kavanoz";
  const { data: account, recoveryKey } = await prepareAccount(forgotten);
  const vaultId = account.vault_id;
  const { kek } = await deriveMasterKeys(forgotten, account);
  const before = await openVault(vaultId, copyOf(account.vault_keys, "master"), kek);
  const item = await encryptItem(before, newItemId(), 1, note);

  const old = await readRecoveryKey(recoveryKey);
  const recoveryCopy = { id: vaultId, key: copyOf(account.vault_keys, "recovery") };
  const password = "Yeşil kapı, sabah çayı, dört kedi";
  const { recoveryKey: text, keys, vault } = await prepareRecovery(recoveryCopy, old.kek, password);
  expect(text).not.toBe(recoveryKey);
  expect(keys.kdf_salt).not.toBe(account.kdf_salt);
  expect(keys.vault_keys.map(({ kind }) => kind)).toEqual(["master", "recovery"]);
  expect(keys.recovery_auth_key).not.toBe(old.authKey);
  // Neither the password nor the Recovery Key is in what goes to the server.
  expect(JSON.stringify(keys)).not.toContain(password);
  expect(JSON.stringify(keys)).not.toContain(text);

  // The vault that comes back is open with the new password, and its items stay as they were.
  expect(await decryptItem(vault, item)).toEqual(note);
  const fresh = await deriveMasterKeys(password, keys);
  expect(fresh.authKey).toBe(keys.auth_key);
  const reopened = await openVault(vaultId, copyOf(keys.vault_keys, "master"), fresh.kek);
  expect(await decryptItem(reopened, item)).toEqual(note);
  const renewed = await readRecoveryKey(text);
  expect(renewed.authKey).toBe(keys.recovery_auth_key);
  const recovered = await openVault(vaultId, copyOf(keys.vault_keys, "recovery"), renewed.kek);
  expect(await decryptItem(recovered, item)).toEqual(note);

  await expect(openVault(vaultId, copyOf(keys.vault_keys, "recovery"), old.kek)).rejects.toEqual(
    new CryptoError("decrypt"),
  );
}, 60_000);
