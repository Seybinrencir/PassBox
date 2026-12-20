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

describe("kayıt açılmaz", () => {
  it.each<[string, Partial<EncryptedItem>, CryptoError]>([
    ["başka bir kaydın yerine konursa", { id: newItemId() }, new CryptoError("decrypt")],
    ["başka bir revision ile gelirse", { revision: 8 }, new CryptoError("decrypt")],
    [
      "bir biti değişmişse",
      { ciphertext: flipBit(encrypted.ciphertext) },
      new CryptoError("decrypt"),
    ],
    [
      "doğrulama etiketi değişmişse",
      { ciphertext: flipBit(encrypted.ciphertext, 271) },
      new CryptoError("decrypt"),
    ],
    ["nonce'u değişmişse", { nonce: flipBit(encrypted.nonce) }, new CryptoError("decrypt")],
    ["sürümü tanınmıyorsa", { version: 2 }, new CryptoError("version")],
    ["kimliği büyük harfliyse", { id: encrypted.id.toUpperCase() }, new CryptoError("format")],
    ["revision sıfırsa", { revision: 0 }, new CryptoError("format")],
    ["revision kesirliyse", { revision: 7.5 }, new CryptoError("format")],
    ["boşsa", { ciphertext: "" }, new CryptoError("format")],
    [
      "boyu 256'nın katı değilse",
      { ciphertext: hexToBase64(expected.ciphertext.slice(2)) },
      new CryptoError("format"),
    ],
  ])("%s", async (_name, change, error) => {
    await expect(decryptItem(vault, { ...encrypted, ...change })).rejects.toThrow(error);
  });

  it("aynı anahtarla, başka bir kasada", async () => {
    const other = { id: crypto.randomUUID(), key: vault.key };
    await expect(decryptItem(other, encrypted)).rejects.toThrow(new CryptoError("decrypt"));
  });
});

describe("doğru anahtarla şifrelenmiş olsa da", () => {
  /** Modülün yazmayacağı bir içeriği, gerçek anahtar ve AAD ile şifreler. */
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
    ["JSON olmayan", utf8("gizli-Parola-1")],
    ["UTF-8 olmayan", Uint8Array.of(0x22, 0xff, 0x22)],
    ["şemaya uymayan", utf8(JSON.stringify({ ...login, type: "kart" }))],
    ["tanınmayan alan taşıyan", utf8(JSON.stringify({ ...login, pin: "1234" }))],
  ])("%s içerik reddedilir ve hataya sızmaz", async (_name, content) => {
    const error: unknown = await decryptItem(vault, await sealRaw(content)).catch(
      (caught: unknown) => caught,
    );
    expect(error).toEqual(new CryptoError("format"));
    expect(error).not.toHaveProperty("cause");
  });

  it("geçerli içerik açılır", async () => {
    expect(await decryptItem(vault, await sealRaw(utf8(expected.json)))).toEqual(login);
  });
});

describe("kayıt şifrelenmez", () => {
  it("şemaya uymuyorsa", async () => {
    await expect(encryptItem(vault, newItemId(), 1, { ...login, name: " " })).rejects.toThrow(
      new CryptoError("format"),
    );
  });

  it.each([0, -1, 1.5, 2 ** 53])("revision %s ise", async (revision) => {
    await expect(encryptItem(vault, newItemId(), revision, login)).rejects.toThrow(
      new CryptoError("format"),
    );
  });

  it("64 KB'ı bir bayt bile aşıyorsa", async () => {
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

it("şifreli kayıt belgedeki baytlarla aynıdır", async () => {
  nextNonce(expected.nonce);
  expect(await encryptItem(vault, encrypted.id, encrypted.revision, login)).toEqual(encrypted);
  expect(await decryptItem(vault, encrypted)).toEqual(login);
});

it("aynı kayıt her seferinde başka bir nonce ile şifrelenir", async () => {
  const items = await Promise.all(
    Array.from({ length: 50 }, () => encryptItem(vault, encrypted.id, 1, login)),
  );
  expect(new Set(items.map(({ nonce }) => nonce)).size).toBe(50);
  expect(new Set(items.map(({ ciphertext }) => ciphertext)).size).toBe(50);
});

it("parolanın uzunluğu şifreli metnin boyundan anlaşılmaz", async () => {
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
    name: "Ödeme",
    folderId: "0b6c1f0e-9f64-4a53-9d0b-0f6f5c1f7a11",
    favorite: true,
    service: "Stripe",
    key: "pk_1",
    secret: "sk_1",
    environment: "live",
    expiresOn: "2027-02-28",
    notes: "satır 1\nsatır 2",
  },
  {
    type: "ssh",
    name: "Sunucu",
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
    name: "Üretim",
    folderId: null,
    favorite: false,
    engine: "postgresql",
    host: "db",
    port: null,
    database: "passbox",
    username: "passbox",
    password: '"tırnak" \\ ve boşluk ',
    notes: "",
  },
  { type: "folder", name: "İş" },
])("$type kaydı olduğu gibi geri gelir", async (item) => {
  expect(await decryptItem(vault, await encryptItem(vault, newItemId(), 1, item))).toEqual(item);
});
