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

/** `length` verilirse metin tam o kadar bayt taşımalıdır. */
export function fromBase64(text: string, length?: number): Bytes {
  let binary: string;
  try {
    binary = atob(text);
  } catch {
    throw new CryptoError("format");
  }
  // atob boşluğu, eksik "=" işaretini ve sondaki fazla bitleri hoş görür.
  const canonical = btoa(binary) === text;
  if (!canonical || binary.length !== (length ?? binary.length)) throw new CryptoError("format");
  return Uint8Array.from(binary, (character) => character.charCodeAt(0));
}

/** Kimlikler AAD'ye metin olarak girer; büyük harfli hali başka bir metin olurdu. */
export function isUuid(text: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(text);
}
