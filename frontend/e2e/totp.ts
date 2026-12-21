/** The codes of an authenticator app (RFC 6238), computed apart from PassBox. */
import { createHmac } from "node:crypto";

const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
const period = 30_000;

function readBase32(text: string): Buffer {
  const bits = Array.from(text.replace(/=+$/, ""), (character) =>
    alphabet.indexOf(character).toString(2).padStart(5, "0"),
  ).join("");
  return Buffer.from((bits.match(/.{8}/g) ?? []).map((byte) => parseInt(byte, 2)));
}

export function totpCode(secret: string, time = Date.now()): string {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(time / period)));
  const hash = createHmac("sha1", readBase32(secret)).update(counter).digest();
  const offset = (hash.at(-1) ?? 0) & 0xf;
  return String((hash.readUInt32BE(offset) & 0x7fffffff) % 1_000_000).padStart(6, "0");
}

/** A code that the server does not accept now, even with the steps next to the current one. */
export function wrongCode(secret: string): string {
  const accepted = [-1, 0, 1].map((step) => totpCode(secret, Date.now() + step * period));
  let code = 0;
  while (accepted.includes(String(code).padStart(6, "0"))) code += 1;
  return String(code).padStart(6, "0");
}
