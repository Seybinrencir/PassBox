import { decryptItem, encryptItem, newItemId } from "../../crypto/items";
import { deriveMasterKeys, newKdfSettings } from "../../crypto/kdf";
import { createVault, openVault } from "../../crypto/keys";
import { createRecoveryKey } from "../../crypto/recovery";
import type { Item } from "../../crypto/schema";

/**
 * Tries the whole vault on this device: creates it, encrypts an item, unlocks it again and reads
 * the item. Returns how many seconds the key derivation took, the longest step of unlocking.
 */
export async function checkEncryption(): Promise<number> {
  const started = performance.now();
  const { kek } = await deriveMasterKeys("test password", newKdfSettings());
  const seconds = (performance.now() - started) / 1000;

  const recovery = await createRecoveryKey();
  const { vault, copies } = await createVault(kek, recovery.kek);
  const note: Item = { type: "note", name: "Test", folderId: null, favorite: false, text: "ığüşöç" };
  const encrypted = await encryptItem(vault, newItemId(), 1, note);
  const reopened = await openVault(vault.id, copies[1], recovery.kek);
  const decrypted = await decryptItem(reopened, encrypted);
  if (JSON.stringify(decrypted) !== JSON.stringify(note)) throw new Error("The item has changed.");
  return seconds;
}
