// @vitest-environment node
import { expect, it } from "vitest";
import { fromBase64, isUuid, toBase64, utf8 } from "./encoding";
import { CryptoError } from "./error";

it.each([
  ["dolgusu eksik", "Zg"],
  ["boşluk içeren", "Zm 9v"],
  ["satır sonu içeren", "Zm9v\n"],
  ["URL alfabesiyle yazılmış", "-_-_"],
  ["sondaki fazla bitleri dolu", "Zh=="],
  ["base64 olmayan", "Zm9v!"],
])("%s metni reddeder", (_name, text) => {
  expect(() => fromBase64(text)).toThrow(new CryptoError("format"));
});

it("uzunluğu tutmayan baytları reddeder", () => {
  expect(() => fromBase64("Zm9v", 4)).toThrow(new CryptoError("format"));
  expect(fromBase64("Zm9v", 3)).toEqual(utf8("foo"));
});

// RFC 4648, bölüm 10
it.each([
  ["", ""],
  ["f", "Zg=="],
  ["fo", "Zm8="],
  ["foo", "Zm9v"],
  ["foobar", "Zm9vYmFy"],
])("%j ile %j birbirine çevrilir", (text, base64) => {
  expect(toBase64(utf8(text))).toBe(base64);
  expect(fromBase64(base64)).toEqual(utf8(text));
});

it("her bayt değerini korur", () => {
  const bytes = Uint8Array.from({ length: 256 }, (_, index) => index);
  expect(fromBase64(toBase64(bytes))).toEqual(bytes);
});

it("kimliğin yalnızca küçük harfli ve tireli yazılışını kabul eder", () => {
  const id = "3f1c2a9e-5b7d-4e21-8c64-0a9b8c7d6e5f";
  expect(isUuid(id)).toBe(true);
  for (const other of [id.toUpperCase(), id.replaceAll("-", ""), `{${id}}`, `${id}\n`, `${id}/1`]) {
    expect(isUuid(other)).toBe(false);
  }
});
