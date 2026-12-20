import { decryptItem, encryptItem, newItemId } from "../../crypto/items";
import { deriveMasterKeys, newKdfSettings } from "../../crypto/kdf";
import { createVault, openVault } from "../../crypto/keys";
import { createRecoveryKey } from "../../crypto/recovery";
import type { Item } from "../../crypto/schema";

/**
 * Kasayı bu cihazda baştan sona dener: oluşturur, bir kayıt şifreler, kilidi yeniden açıp kaydı
 * okur. Kilit açmanın en uzun adımı olan anahtar türetmenin kaç saniye sürdüğünü verir.
 */
export async function checkEncryption(): Promise<number> {
  const started = performance.now();
  const { kek } = await deriveMasterKeys("deneme parolası", newKdfSettings());
  const seconds = (performance.now() - started) / 1000;

  const recovery = await createRecoveryKey();
  const { vault, copies } = await createVault(kek, recovery.kek);
  const note: Item = { type: "note", name: "Deneme", folderId: null, favorite: false, text: "ığüşöç" };
  const encrypted = await encryptItem(vault, newItemId(), 1, note);
  const reopened = await openVault(vault.id, copies[1], recovery.kek);
  const decrypted = await decryptItem(reopened, encrypted);
  if (JSON.stringify(decrypted) !== JSON.stringify(note)) throw new Error("Kayıt değişti.");
  return seconds;
}
