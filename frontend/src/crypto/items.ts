import { fromBase64, isUuid, toBase64, utf8, type Bytes } from "./encoding";
import { CryptoError } from "./error";
import type { UnlockedVault } from "./keys";
import { aesGcm, formatVersion, nonceLength, randomBytes } from "./primitives";
import { itemSchema, type Item } from "./schema";

/** An encrypted item as the server stores it, with the names from the API. */
export interface EncryptedItem {
  id: string;
  version: number;
  revision: number;
  nonce: string;
  ciphertext: string;
}

const blockLength = 256;
const maxLength = 64 * 1024;
const tagLength = 16;

export function newItemId(): string {
  return crypto.randomUUID();
}

/** `revision` is the value the item gets when written: 1 if new, one more with every change. */
export async function encryptItem(
  vault: UnlockedVault,
  id: string,
  revision: number,
  item: Item,
): Promise<EncryptedItem> {
  const checked = itemSchema.safeParse(item);
  if (!checked.success) throw new CryptoError("format");
  const plaintext = pad(utf8(JSON.stringify(checked.data)));
  if (plaintext.length > maxLength) throw new CryptoError("item_too_large");
  const nonce = randomBytes(nonceLength);
  const algorithm = aesGcm(nonce, aad(vault.id, id, revision));
  const ciphertext = await crypto.subtle.encrypt(algorithm, vault.key, plaintext);
  return {
    id,
    version: formatVersion,
    revision,
    nonce: toBase64(nonce),
    ciphertext: toBase64(new Uint8Array(ciphertext)),
  };
}

export async function decryptItem(vault: UnlockedVault, item: EncryptedItem): Promise<Item> {
  if (item.version !== formatVersion) throw new CryptoError("version");
  const algorithm = aesGcm(
    fromBase64(item.nonce, nonceLength),
    aad(vault.id, item.id, item.revision),
  );
  const ciphertext = fromBase64(item.ciphertext);
  const length = ciphertext.length - tagLength;
  if (length < blockLength || length > maxLength || length % blockLength !== 0) {
    throw new CryptoError("format");
  }
  let plaintext: ArrayBuffer;
  try {
    plaintext = await crypto.subtle.decrypt(algorithm, vault.key, ciphertext);
  } catch {
    throw new CryptoError("decrypt");
  }
  return parse(plaintext);
}

function aad(vaultId: string, id: string, revision: number): string {
  if (!isUuid(id) || !Number.isSafeInteger(revision) || revision < 1) {
    throw new CryptoError("format");
  }
  return `passbox/item/v1/${vaultId}/${id}/${String(revision)}`;
}

/**
 * Hides the exact size of the item from the server. JSON ignores the spaces at the end, so they are
 * not removed when decrypting.
 */
function pad(json: Bytes): Bytes {
  const padded = new Uint8Array(Math.ceil(json.length / blockLength) * blockLength);
  padded.fill(0x20);
  padded.set(json);
  return padded;
}

function parse(plaintext: ArrayBuffer): Item {
  try {
    const json = new TextDecoder("utf-8", { fatal: true }).decode(plaintext);
    return itemSchema.parse(JSON.parse(json));
  } catch {
    throw new CryptoError("format");
  }
}
