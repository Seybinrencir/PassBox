// @vitest-environment node
import { expect, it } from "vitest";
import { fromBase64, isUuid, toBase64, utf8 } from "./encoding";
import { CryptoError } from "./error";

it.each([
  ["without padding", "Zg"],
  ["with a space", "Zm 9v"],
  ["with a line break", "Zm9v\n"],
  ["written in the URL alphabet", "-_-_"],
  ["with extra bits set at the end", "Zh=="],
  ["that is not base64", "Zm9v!"],
])("rejects text %s", (_name, text) => {
  expect(() => fromBase64(text)).toThrow(new CryptoError("format"));
});

it("rejects bytes of the wrong length", () => {
  expect(() => fromBase64("Zm9v", 4)).toThrow(new CryptoError("format"));
  expect(fromBase64("Zm9v", 3)).toEqual(utf8("foo"));
});

// RFC 4648, section 10
it.each([
  ["", ""],
  ["f", "Zg=="],
  ["fo", "Zm8="],
  ["foo", "Zm9v"],
  ["foobar", "Zm9vYmFy"],
])("converts %j to %j and back", (text, base64) => {
  expect(toBase64(utf8(text))).toBe(base64);
  expect(fromBase64(base64)).toEqual(utf8(text));
});

it("keeps every byte value", () => {
  const bytes = Uint8Array.from({ length: 256 }, (_, index) => index);
  expect(fromBase64(toBase64(bytes))).toEqual(bytes);
});

it("accepts an ID only in lowercase and with dashes", () => {
  const id = "3f1c2a9e-5b7d-4e21-8c64-0a9b8c7d6e5f";
  expect(isUuid(id)).toBe(true);
  for (const other of [id.toUpperCase(), id.replaceAll("-", ""), `{${id}}`, `${id}\n`, `${id}/1`]) {
    expect(isUuid(other)).toBe(false);
  }
});
