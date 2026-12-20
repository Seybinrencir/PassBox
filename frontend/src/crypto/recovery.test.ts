// @vitest-environment node
import { describe, expect, it } from "vitest";
import { CryptoError } from "./error";
import { createRecoveryKey, readRecoveryKey } from "./recovery";
import { hexToBase64, vectors } from "./testing";

const { text, auth_key } = vectors.recovery_key;
const authKey = hexToBase64(auth_key);

function swapNeighbours(value: string, index: number): string {
  const characters = Array.from(value);
  const [first = "", second = ""] = characters.splice(index, 2);
  characters.splice(index, 0, second, first);
  return characters.join("");
}

describe("a typo is caught", () => {
  it.each([
    ["if a character is missing", text.slice(0, -1), "recovery_key_length"],
    ["if there is an extra character", `${text}0`, "recovery_key_length"],
    ["if the text is empty", "", "recovery_key_length"],
    ["if a letter is not in the alphabet", text.replace("G", "U"), "recovery_key_character"],
    ["if there is a Turkish letter", text.replace("G", "Ğ"), "recovery_key_character"],
    ["if a character is wrong", text.replace("G", "H"), "recovery_key_typo"],
    ["if two neighbouring characters are swapped", swapNeighbours(text, 5), "recovery_key_typo"],
    ["if two groups are swapped", text.replace("810M-4GT4", "4GT4-810M"), "recovery_key_typo"],
  ] as const)("%s", async (_name, typed, code) => {
    expect(typed).not.toBe(text);
    await expect(readRecoveryKey(typed)).rejects.toThrow(new CryptoError(code));
  });
});

it.each([
  ["as it is", text],
  ["in lowercase", text.toLowerCase()],
  ["without dashes", text.replaceAll("-", "")],
  ["with spaces and line breaks", ` ${text.replaceAll("-", " \n")} `],
  ["with long dashes", text.replaceAll("-", "–")],
  ["with I and O instead of 1 and 0", text.replaceAll("1", "I").replaceAll("0", "O")],
  ["with a Turkish ı and a lowercase o", text.replaceAll("1", "ı").replaceAll("0", "o")],
  ["with a Turkish İ", text.replaceAll("1", "İ")],
  ["with l instead of 1", text.replaceAll("1", "l")],
])("reads a Recovery Key typed %s", async (_name, typed) => {
  const keys = await readRecoveryKey(typed);
  expect(keys.authKey).toBe(authKey);
  expect(keys.kek.kind).toBe("recovery");
});

it("a new Recovery Key has 14 groups of four and gives the same keys when typed", async () => {
  const created = await Promise.all(Array.from({ length: 20 }, createRecoveryKey));
  expect(new Set(created.map((key) => key.text)).size).toBe(20);
  for (const key of created) {
    expect(key.text).toMatch(/^([0-9A-HJKMNP-TV-Z]{4}-){13}[0-9A-HJKMNP-TV-Z]{4}$/);
    expect((await readRecoveryKey(key.text)).authKey).toBe(key.authKey);
  }
});

it("the recovery KEK cannot be exported", async () => {
  const { kek } = await readRecoveryKey(text);
  await expect(crypto.subtle.exportKey("raw", kek.key)).rejects.toThrow();
});
