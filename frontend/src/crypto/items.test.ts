// @vitest-environment node
import { beforeAll, describe, expect, it } from "vitest";
import { fromBase64, toBase64, utf8, type Bytes } from "./encoding";
import { CryptoError } from "./error";
import { decryptItem, encryptItem, newItemId, type EncryptedItem } from "./items";
import { openVault, type UnlockedVault } from "./keys";
import { aesGcm, randomBytes } from "./primitives";
import { readRecoveryKey } from "./recovery";
import type { Item } from "./schema";
import { flipBit, hexToBase64, nextNonce, vectors } from "./testing";

const expected = vectors.item;
const encrypted: EncryptedItem = {
  id: expected.item_id,
  version: 1,
  revision: expected.revision,
  nonce: hexToBase64(expected.nonce),
  ciphertext: hexToBase64(expected.ciphertext),
};
const login = JSON.parse(expected.json) as Extract<Item, { type: "login" }>;
let vault: UnlockedVault;

beforeAll(async () => {
  const { vault_id, recovery } = vectors.vault_key;
  const { kek } = await readRecoveryKey(vectors.recovery_key.text);
  const copy = {
    kind: "recovery",
    version: 1,
    nonce: hexToBase64(recovery.nonce),
    wrapped_key: hexToBase64(recovery.wrapped_key),
  } as const;
  vault = await openVault(vault_id, copy, kek);
});

describe("an item does not open", () => {
  it.each<[string, Partial<EncryptedItem>, CryptoError]>([
    ["in place of another item", { id: newItemId() }, new CryptoError("decrypt")],
    ["with another revision", { revision: 8 }, new CryptoError("decrypt")],
    [
      "with one bit changed",
      { ciphertext: flipBit(encrypted.ciphertext) },
      new CryptoError("decrypt"),
    ],
    [
      "with a changed authentication tag",
      { ciphertext: flipBit(encrypted.ciphertext, 271) },
      new CryptoError("decrypt"),
    ],
    ["with a changed nonce", { nonce: flipBit(encrypted.nonce) }, new CryptoError("decrypt")],
    ["with an unknown version", { version: 2 }, new CryptoError("version")],
    ["with an uppercase ID", { id: encrypted.id.toUpperCase() }, new CryptoError("format")],
    ["with revision zero", { revision: 0 }, new CryptoError("format")],
    ["with a fractional revision", { revision: 7.5 }, new CryptoError("format")],
    ["if it is empty", { ciphertext: "" }, new CryptoError("format")],
    [
      "if its size is not a multiple of 256",
      { ciphertext: hexToBase64(expected.ciphertext.slice(2)) },
      new CryptoError("format"),
    ],
  ])("%s", async (_name, change, error) => {
    await expect(decryptItem(vault, { ...encrypted, ...change })).rejects.toThrow(error);
  });

  it("in another vault with the same key", async () => {
    const other = { id: crypto.randomUUID(), key: vault.key };
    await expect(decryptItem(other, encrypted)).rejects.toThrow(new CryptoError("decrypt"));
  });
});

describe("content encrypted with the right key", () => {
  /** Encrypts content that the module would not write, with the real key and AAD. */
  async function sealRaw(content: Bytes): Promise<EncryptedItem> {
    const plaintext = new Uint8Array(256).fill(0x20);
    plaintext.set(content);
    const nonce = randomBytes(12);
    const place = `passbox/item/v1/${vault.id}/${encrypted.id}/${String(encrypted.revision)}`;
    const sealed = await crypto.subtle.encrypt(aesGcm(nonce, place), vault.key, plaintext);
    return {
      ...encrypted,
      nonce: toBase64(nonce),
      ciphertext: toBase64(new Uint8Array(sealed)),
    };
  }

  it.each<[string, Bytes]>([
    ["is not JSON", utf8("secret-Password-1")],
    ["is not UTF-8", Uint8Array.of(0x22, 0xff, 0x22)],
    ["breaks the schema", utf8(JSON.stringify({ ...login, type: "card" }))],
    ["has an unknown field", utf8(JSON.stringify({ ...login, pin: "1234" }))],
  ])("is rejected and does not leak into the error if it %s", async (_name, content) => {
    const error: unknown = await decryptItem(vault, await sealRaw(content)).catch(
      (caught: unknown) => caught,
    );
    expect(error).toEqual(new CryptoError("format"));
    expect(error).not.toHaveProperty("cause");
  });

  it("opens if it is valid", async () => {
    expect(await decryptItem(vault, await sealRaw(utf8(expected.json)))).toEqual(login);
  });
});

describe("an item is not encrypted", () => {
  it("if it breaks the schema", async () => {
    await expect(encryptItem(vault, newItemId(), 1, { ...login, name: " " })).rejects.toThrow(
      new CryptoError("format"),
    );
  });

  it.each([0, -1, 1.5, 2 ** 53])("with revision %s", async (revision) => {
    await expect(encryptItem(vault, newItemId(), revision, login)).rejects.toThrow(
      new CryptoError("format"),
    );
  });

  it("if it is even one byte over 64 KB", async () => {
    const emptyLength = utf8(JSON.stringify({ ...login, notes: "" })).length;
    const largest = { ...login, notes: "x".repeat(64 * 1024 - emptyLength) };
    const item = await encryptItem(vault, newItemId(), 1, largest);
    expect(fromBase64(item.ciphertext)).toHaveLength(64 * 1024 + 16);
    expect(await decryptItem(vault, item)).toEqual(largest);
    await expect(
      encryptItem(vault, newItemId(), 1, { ...largest, notes: `${largest.notes}x` }),
    ).rejects.toThrow(new CryptoError("item_too_large"));
  });
});

it("the encrypted item is the same as the bytes in the document", async () => {
  nextNonce(expected.nonce);
  expect(await encryptItem(vault, encrypted.id, encrypted.revision, login)).toEqual(encrypted);
  expect(await decryptItem(vault, encrypted)).toEqual(login);
});

it("the same item is encrypted with a new nonce every time", async () => {
  const items = await Promise.all(
    Array.from({ length: 50 }, () => encryptItem(vault, encrypted.id, 1, login)),
  );
  expect(new Set(items.map(({ nonce }) => nonce)).size).toBe(50);
  expect(new Set(items.map(({ ciphertext }) => ciphertext)).size).toBe(50);
});

it("the size of the ciphertext does not reveal the length of the password", async () => {
  const lengths = await Promise.all(
    ["", "x".repeat(8), "x".repeat(40)].map(async (password) => {
      const item = await encryptItem(vault, newItemId(), 1, { ...login, password });
      return item.ciphertext.length;
    }),
  );
  expect(new Set(lengths).size).toBe(1);
});

it.each<Item>([
  {
    type: "apiKey",
    name: "Payments",
    folderId: "0b6c1f0e-9f64-4a53-9d0b-0f6f5c1f7a11",
    favorite: true,
    service: "Stripe",
    key: "pk_1",
    secret: "sk_1",
    environment: "live",
    expiresOn: "2027-02-28",
    notes: "line 1\nline 2",
  },
  {
    type: "ssh",
    name: "Server",
    folderId: null,
    favorite: false,
    host: "203.0.113.10",
    port: 2222,
    username: "root",
    password: "",
    privateKey: "-----BEGIN OPENSSH PRIVATE KEY-----\n…",
    passphrase: "ığüşöç İĞÜŞÖÇ 🔑",
    notes: "",
  },
  {
    type: "database",
    name: "Production",
    folderId: null,
    favorite: false,
    engine: "postgresql",
    host: "db",
    port: null,
    database: "passbox",
    username: "passbox",
    password: '"quotes" \\ and a space ',
    notes: "",
  },
  { type: "folder", name: "Work" },
])("an item of type $type comes back unchanged", async (item) => {
  expect(await decryptItem(vault, await encryptItem(vault, newItemId(), 1, item))).toEqual(item);
});
