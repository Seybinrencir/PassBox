// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import {
  characterSets,
  generatePassword,
  maxPasswordLength,
  minPasswordLength,
  uniformIndex,
  type CharacterSet,
} from "./generator";

const allSets = Object.keys(characterSets) as CharacterSet[];

/** Makes getRandomValues return these numbers, one per call. */
function nextRandomValues(...values: number[]) {
  const spy = vi.spyOn(crypto, "getRandomValues");
  for (const value of values) {
    spy.mockImplementationOnce((array) => {
      (array as Uint32Array).set([value]);
      return array;
    });
  }
  return spy;
}

describe("refuses", () => {
  it.each([minPasswordLength - 1, maxPasswordLength + 1, 12.5, Number.NaN])(
    "the length %s",
    (length) => {
      expect(() => generatePassword({ length, sets: allSets })).toThrow(RangeError);
    },
  );

  it("a password without any kind of character", () => {
    expect(() => generatePassword({ length: 20, sets: [] })).toThrow(RangeError);
  });
});

it.each<CharacterSet[]>([allSets, ["digits"], ["lowercase", "symbols"]])(
  "uses only the chosen characters, and each kind at least once: %j",
  (...sets) => {
    // Every character is ASCII, so splitting into UTF-16 units splits into characters.
    const allowed = new Set(sets.flatMap((set) => characterSets[set].split("")));
    for (let round = 0; round < 200; round += 1) {
      const password = generatePassword({ length: minPasswordLength, sets });
      expect(password).toHaveLength(minPasswordLength);
      const characters = password.split("");
      expect(characters.every((character) => allowed.has(character))).toBe(true);
      for (const set of sets) {
        expect(characters.some((character) => characterSets[set].includes(character))).toBe(true);
      }
    }
  },
);

it("draws a password again if a chosen kind of character is missing", () => {
  // The alphabet is the 26 letters and then the 10 digits: 0 is "a", 26 is "0".
  nextRandomValues(...Array<number>(8).fill(0), ...Array<number>(7).fill(1), 26);
  expect(generatePassword({ length: 8, sets: ["lowercase", "digits"] })).toBe("bbbbbbb0");
});

it("draws a number again from the top of the range, which would favour the first ones", () => {
  // 2³² = 429,496,729 × 10 + 6, so the last six values must not be used.
  const random = nextRandomValues(2 ** 32 - 1, 2 ** 32 - 6, 2 ** 32 - 7);
  expect(uniformIndex(10)).toBe(9);
  expect(random).toHaveBeenCalledTimes(3);
});

it("gives every number the same chance", () => {
  const size = Object.values(characterSets).join("").length;
  const draws = 200_000;
  const counts = new Array<number>(size).fill(0);
  for (let draw = 0; draw < draws; draw += 1) {
    const index = uniformIndex(size);
    counts[index] = (counts[index] ?? 0) + 1;
  }
  const expected = draws / size;
  const chiSquare = counts.reduce((sum, count) => sum + (count - expected) ** 2 / expected, 0);
  // With size - 1 = 78 degrees of freedom, a fair generator goes over 160 in fewer than one run in
  // a million. One that favours half of the characters by 5% scores about 500.
  expect(chiSquare).toBeLessThan(160);
});
