import { CryptoError } from "./error";
import {
  deriveBytes,
  deriveKeys,
  hkdfSource,
  randomBytes,
  type DerivedKeys,
} from "./primitives";

// Without U and without I, L and O, which look like digits (Crockford Base32).
const alphabet = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
const secretLength = 32;
const checkLength = 3;
const textLength = ((secretLength + checkLength) * 8) / 5;

/** A new Recovery Key. `text` is shown to the user once and is not sent to the server. */
export async function createRecoveryKey(): Promise<DerivedKeys & { text: string }> {
  const secret = randomBytes(secretLength);
  const bytes = [...secret]; // hkdfSource zeroes secret.
  const source = await hkdfSource(secret);
  bytes.push(...(await deriveCheck(source)));
  const characters = regroup(bytes, 8, 5).map((digit) => alphabet.charAt(digit));
  const text = characters.join("").replace(/(.{4})(?=.)/g, "$1-");
  return { text, ...(await deriveKeys("recovery", source)) };
}

/** Reads the Recovery Key the user typed. A typo is caught here, before it goes to the server. */
export async function readRecoveryKey(text: string): Promise<DerivedKeys> {
  const digits = Array.from(normalize(text), (character) => alphabet.indexOf(character));
  if (digits.includes(-1)) throw new CryptoError("recovery_key_character");
  if (digits.length !== textLength) throw new CryptoError("recovery_key_length");
  const bytes = regroup(digits, 5, 8);
  const source = await hkdfSource(Uint8Array.from(bytes.slice(0, secretLength)));
  const check = await deriveCheck(source);
  if (check.some((byte, index) => byte !== bytes[secretLength + index])) {
    throw new CryptoError("recovery_key_typo");
  }
  return deriveKeys("recovery", source);
}

function deriveCheck(source: CryptoKey) {
  return deriveBytes(source, "passbox/recovery/check/v1", checkLength);
}

function normalize(text: string): string {
  return (
    text
      // Phone keyboards may put a long dash instead of "-".
      .replace(/[\s\p{Dash_Punctuation}]/gu, "")
      .replace(/[IiıİLl]/g, "1")
      .replace(/[Oo]/g, "0")
      .replace(/[a-z]/g, (letter) => letter.toUpperCase())
  );
}

/** Splits a list of digits into another bit width, with the most significant bit first. */
function regroup(digits: number[], from: number, to: number): number[] {
  const result: number[] = [];
  let buffer = 0;
  let bits = 0;
  for (const digit of digits) {
    buffer = (buffer << from) | digit;
    bits += from;
    while (bits >= to) {
      bits -= to;
      result.push(buffer >> bits);
      buffer &= (1 << bits) - 1;
    }
  }
  return result;
}
