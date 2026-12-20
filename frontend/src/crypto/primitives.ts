/** The shared building blocks of docs/crypto.md. Not called from outside the module. */
import { toBase64, utf8, type Bytes } from "./encoding";

/** The format version that this interface writes and can read. */
export const formatVersion = 1;
export const nonceLength = 12;

export type KeyKind = "master" | "recovery";

/** The key that encrypts a copy of the VEK. It carries its kind because that is part of the AAD. */
export interface Kek {
  kind: KeyKind;
  key: CryptoKey;
}

export interface DerivedKeys {
  /** The authentication key that goes to the server, base64. */
  authKey: string;
  kek: Kek;
}

export function randomBytes(length: number): Bytes {
  return crypto.getRandomValues(new Uint8Array(length));
}

export function aesGcm(nonce: Bytes, aad: string): AesGcmParams {
  return { name: "AES-GCM", iv: nonce, additionalData: utf8(aad), tagLength: 128 };
}

export function hkdf(info: Bytes): HkdfParams {
  return { name: "HKDF", hash: "SHA-256", salt: new Uint8Array(), info };
}

/** Turns secret bytes into an HKDF source that cannot be exported and wipes them from the array. */
export async function hkdfSource(secret: Bytes): Promise<CryptoKey> {
  try {
    return await crypto.subtle.importKey("raw", secret, "HKDF", false, ["deriveBits", "deriveKey"]);
  } finally {
    secret.fill(0);
  }
}

export async function deriveBytes(
  source: CryptoKey,
  label: string,
  length: number,
): Promise<Bytes> {
  return new Uint8Array(await crypto.subtle.deriveBits(hkdf(utf8(label)), source, length * 8));
}

export async function deriveKeys(kind: KeyKind, source: CryptoKey): Promise<DerivedKeys> {
  const aes256 = { name: "AES-GCM", length: 256 };
  const [authKey, key] = await Promise.all([
    deriveBytes(source, `passbox/${kind}/auth/v1`, 32),
    crypto.subtle.deriveKey(hkdf(utf8(`passbox/${kind}/kek/v1`)), source, aes256, false, [
      "wrapKey",
      "unwrapKey",
    ]),
  ]);
  return { authKey: toBase64(authKey), kek: { kind, key } };
}
