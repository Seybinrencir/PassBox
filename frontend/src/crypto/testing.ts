/** Used only by tests. The expected values are read from docs/crypto.md, not copied here. */
import { vi } from "vitest";
import document from "../../../docs/crypto.md?raw";
import { fromBase64, toBase64, type Bytes } from "./encoding";
import type { KdfParams } from "./schema";

interface WrappedKeyVector {
  aad: string;
  nonce: string;
  wrapped_key: string;
}

interface Vectors {
  master_password: {
    nfc: string;
    nfd: string;
    kdf_params: KdfParams;
    kdf_salt: string;
    auth_key: string;
  };
  recovery_key: { bytes: string; text: string; auth_key: string };
  vault_key: { vault_id: string; master: WrappedKeyVector; recovery: WrappedKeyVector };
  item: {
    item_id: string;
    revision: number;
    json: string;
    nonce: string;
    ciphertext: string;
  };
}

export const vectors = JSON.parse(/```json\n(.*?)\n```/s.exec(document)?.[1] ?? "") as Vectors;

/** The lowest accepted settings, to keep tests short when the values do not matter. */
export const fastKdfParams: KdfParams = {
  algorithm: "argon2id",
  memory_kib: 19 * 1024,
  iterations: 2,
  parallelism: 1,
};

export function fromHex(hex: string): Bytes {
  return Uint8Array.from(hex.match(/../g) ?? [], (byte) => parseInt(byte, 16));
}

export function hexToBase64(hex: string): string {
  return toBase64(fromHex(hex));
}

export function flipBit(base64: string, index = 0): string {
  const bytes = fromBase64(base64);
  bytes.set([(bytes[index] ?? 0) ^ 1], index);
  return toBase64(bytes);
}

/** Makes the next random value the nonce from the document. */
export function nextNonce(hex: string): void {
  vi.spyOn(crypto, "getRandomValues").mockImplementationOnce((array) => {
    (array as unknown as Bytes).set(fromHex(hex));
    return array;
  });
}
