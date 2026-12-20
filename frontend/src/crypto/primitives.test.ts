// @vitest-environment node
import { expect, it } from "vitest";
import { hkdf, hkdfSource } from "./primitives";
import { fromHex } from "./testing";

const sequence = (start: number, length: number) =>
  Uint8Array.from({ length }, (_, index) => start + index);

// RFC 5869, ek A'nın SHA-256 örnekleri. PassBox salt kullanmaz, ilk ikisinde örneğinki eklenir.
it.each([
  {
    name: "A.1",
    secret: new Uint8Array(22).fill(0x0b),
    salt: sequence(0x00, 13),
    info: sequence(0xf0, 10),
    expected: "3cb25f25faacd57a90434f64d0362f2a2d2d0a90cf1a5a4c5db02d56ecc4c5bf34007208d5b887185865",
  },
  {
    name: "A.2",
    secret: sequence(0x00, 80),
    salt: sequence(0x60, 80),
    info: sequence(0xb0, 80),
    expected:
      "b11e398dc80327a1c8e7f78c596a49344f012eda2d4efad8a050cc4c19afa97c59045a99cac7827271cb41c65e590e09da3275600c2f09b8367793a9aca3db71cc30c58179ec3e87c14c01d5c1f3434f1d87",
  },
  {
    name: "A.3",
    secret: new Uint8Array(22).fill(0x0b),
    info: new Uint8Array(),
    expected: "8da4e775a563c18f715f802a063c5a31b8a11f5c5ee1879ec3454e5f3c738d2d9d201395faa4b61a96c8",
  },
])("HKDF, RFC 5869 örneği $name ile aynı sonucu verir", async ({ secret, salt, info, expected }) => {
  const algorithm = { ...hkdf(info), ...(salt && { salt }) };
  const output = fromHex(expected);
  const source = await hkdfSource(secret);
  const bits = await crypto.subtle.deriveBits(algorithm, source, output.length * 8);
  expect(new Uint8Array(bits)).toEqual(output);
});

it("gizli baytları içe aktardıktan sonra siler", async () => {
  const secret = new Uint8Array(32).fill(7);
  const source = await hkdfSource(secret);
  expect(secret).toEqual(new Uint8Array(32));
  expect(source.extractable).toBe(false);
});
