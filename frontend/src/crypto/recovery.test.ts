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

describe("yazım hatası yakalanır", () => {
  it.each([
    ["bir karakter eksikse", text.slice(0, -1), "recovery_key_length"],
    ["bir karakter fazlaysa", `${text}0`, "recovery_key_length"],
    ["boşsa", "", "recovery_key_length"],
    ["alfabede olmayan harf varsa", text.replace("G", "U"), "recovery_key_character"],
    ["Türkçe harf varsa", text.replace("G", "Ğ"), "recovery_key_character"],
    ["bir karakter yanlışsa", text.replace("G", "H"), "recovery_key_typo"],
    ["yan yana iki karakter yer değiştirmişse", swapNeighbours(text, 5), "recovery_key_typo"],
    ["iki grup yer değiştirmişse", text.replace("810M-4GT4", "4GT4-810M"), "recovery_key_typo"],
  ] as const)("%s", async (_name, typed, code) => {
    expect(typed).not.toBe(text);
    await expect(readRecoveryKey(typed)).rejects.toThrow(new CryptoError(code));
  });
});

it.each([
  ["olduğu gibi", text],
  ["küçük harfle", text.toLowerCase()],
  ["tiresiz", text.replaceAll("-", "")],
  ["boşluk ve satır sonuyla", ` ${text.replaceAll("-", " \n")} `],
  ["uzun tireyle", text.replaceAll("-", "–")],
  ["1 ve 0 yerine I ve O ile", text.replaceAll("1", "I").replaceAll("0", "O")],
  ["Türkçe klavyedeki ı ve küçük o ile", text.replaceAll("1", "ı").replaceAll("0", "o")],
  ["Türkçe klavyedeki İ ile", text.replaceAll("1", "İ")],
  ["1 yerine l ile", text.replaceAll("1", "l")],
])("%s yazılan Recovery Key okunur", async (_name, typed) => {
  const keys = await readRecoveryKey(typed);
  expect(keys.authKey).toBe(authKey);
  expect(keys.kek.kind).toBe("recovery");
});

it("üretilen Recovery Key dörtlü 14 gruptur, yazılınca aynı anahtarları verir", async () => {
  const created = await Promise.all(Array.from({ length: 20 }, createRecoveryKey));
  expect(new Set(created.map((key) => key.text)).size).toBe(20);
  for (const key of created) {
    expect(key.text).toMatch(/^([0-9A-HJKMNP-TV-Z]{4}-){13}[0-9A-HJKMNP-TV-Z]{4}$/);
    expect((await readRecoveryKey(key.text)).authKey).toBe(key.authKey);
  }
});

it("kurtarma KEK'i dışa aktarılamaz", async () => {
  const { kek } = await readRecoveryKey(text);
  await expect(crypto.subtle.exportKey("raw", kek.key)).rejects.toThrow();
});
