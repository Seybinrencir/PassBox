import { CryptoError } from "./error";

export type Bytes = Uint8Array<ArrayBuffer>;

export function utf8(text: string): Bytes {
  return new TextEncoder().encode(text);
}

export function toBase64(bytes: Bytes): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

/** If `length` is given, the text must carry exactly that many bytes. */
export function fromBase64(text: string, length?: number): Bytes {
  let binary: string;
  try {
    binary = atob(text);
  } catch {
    throw new CryptoError("format");
  }
  // atob tolerates spaces, a missing "=" sign and extra bits at the end.
  const canonical = btoa(binary) === text;
  if (!canonical || binary.length !== (length ?? binary.length)) throw new CryptoError("format");
  // A plain loop: Uint8Array.from with a function took most of the time to open 2,000 items.
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

/** IDs go into the AAD as text; an uppercase form would be a different text. */
export function isUuid(text: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(text);
}
