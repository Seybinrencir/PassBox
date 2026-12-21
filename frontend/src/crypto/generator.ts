/** Passwords for items. They come from Web Crypto, so they are generated in this module. */

/** No quotes, backslashes, brackets or spaces, which break many configuration files and shells. */
export const characterSets = {
  lowercase: "abcdefghijklmnopqrstuvwxyz",
  uppercase: "ABCDEFGHIJKLMNOPQRSTUVWXYZ",
  digits: "0123456789",
  symbols: "!#$%&*+-.:;=?@^_~",
} as const;

export type CharacterSet = keyof typeof characterSets;

export interface GeneratorOptions {
  length: number;
  sets: CharacterSet[];
}

export const minPasswordLength = 8;
export const maxPasswordLength = 128;

/**
 * Every password that has each chosen kind of character at least once is equally likely. Passwords
 * without one of them are thrown away and drawn again; picking that character separately would
 * make its place in the password easier to guess.
 */
export function generatePassword({ length, sets }: GeneratorOptions): string {
  const chosen = [...new Set(sets)].map((set) => characterSets[set]);
  if (!Number.isInteger(length) || length < minPasswordLength || length > maxPasswordLength) {
    const range = `${String(minPasswordLength)} and ${String(maxPasswordLength)}`;
    throw new RangeError(`The length must be between ${range}.`);
  }
  if (chosen.length === 0) throw new RangeError("At least one kind of character is needed.");
  const alphabet = chosen.join("");
  for (;;) {
    const password = Array.from({ length }, () => alphabet.charAt(uniformIndex(alphabet.length)));
    if (chosen.every((set) => password.some((character) => set.includes(character)))) {
      return password.join("");
    }
  }
}

/** A random number below `size`, each one equally likely. */
export function uniformIndex(size: number): number {
  // 2³² is not a multiple of most sizes. The remainder at the top is drawn again, otherwise the
  // first numbers would come up more often than the others.
  const limit = 2 ** 32 - (2 ** 32 % size);
  const value = new Uint32Array(1);
  do crypto.getRandomValues(value);
  while ((value[0] ?? limit) >= limit);
  return (value[0] ?? 0) % size;
}
