// @vitest-environment node
import "@vitest/web-worker";
import { beforeAll, describe, expect, it } from "vitest";
import { CryptoError } from "./error";
import { decryptItem, encryptItem, newItemId } from "./items";
import { deriveMasterKeys, newKdfSettings } from "./kdf";
import { createVault, openVault, rewrapVaultKey, type VaultKeyCopy } from "./keys";
import type { Kek } from "./primitives";
import { createRecoveryKey, readRecoveryKey } from "./recovery";
import type { Item } from "./schema";
import { fastKdfParams, flipBit, hexToBase64, nextNonce, vectors } from "./testing";

const { vault_id: vaultId, ...wrapped } = vectors.vault_key;

function copyOf(kind: "master" | "recovery"): VaultKeyCopy {
  const { nonce, wrapped_key } = wrapped[kind];
  return {
    kind,
    version: 1,
    nonce: hexToBase64(nonce),
    wrapped_key: hexToBase64(wrapped_key),
  };
}

const copies = { master: copyOf("master"), recovery: copyOf("recovery") };
const note: Item = { type: "note", name: "Not", folderId: null, favorite: false, text: "gizli" };
let master: Kek;
let recovery: Kek;

beforeAll(async () => {
  const { nfc, kdf_salt, kdf_params } = vectors.master_password;
  ({ kek: master } = await deriveMasterKeys(nfc, { kdf_salt: hexToBase64(kdf_salt), kdf_params }));
  ({ kek: recovery } = await readRecoveryKey(vectors.recovery_key.text));
});

describe("VEK kopyası açılmaz", () => {
  it("yanlış parolayla", async () => {
    const settings = {
      kdf_salt: hexToBase64(vectors.master_password.kdf_salt),
      kdf_params: vectors.master_password.kdf_params,
    };
    const wrong = await deriveMasterKeys(vectors.master_password.nfc.toUpperCase(), settings);
    await expect(openVault(vaultId, copies.master, wrong.kek)).rejects.toThrow(
      new CryptoError("decrypt"),
    );
  });

  it("öteki kopyanın anahtarıyla", async () => {
    await expect(openVault(vaultId, copies.recovery, master)).rejects.toThrow(
      new CryptoError("decrypt"),
    );
  });

  it("doğru anahtar öteki türün anahtarı diye verilirse", async () => {
    const mislabeled: Kek = { kind: "recovery", key: master.key };
    await expect(openVault(vaultId, copies.master, mislabeled)).rejects.toThrow(
      new CryptoError("decrypt"),
    );
  });

  it("başka bir kasanın kimliğiyle", async () => {
    await expect(openVault(crypto.randomUUID(), copies.master, master)).rejects.toThrow(
      new CryptoError("decrypt"),
    );
  });

  it.each<[string, Partial<VaultKeyCopy>, CryptoError]>([
    [
      "bir biti değişmişse",
      { wrapped_key: flipBit(copies.master.wrapped_key) },
      new CryptoError("decrypt"),
    ],
    ["nonce'u değişmişse", { nonce: flipBit(copies.master.nonce) }, new CryptoError("decrypt")],
    ["sürümü tanınmıyorsa", { version: 2 }, new CryptoError("version")],
    [
      "kısaysa",
      { wrapped_key: hexToBase64(wrapped.master.wrapped_key.slice(2)) },
      new CryptoError("format"),
    ],
    ["nonce'u 16 baytsa", { nonce: hexToBase64("00".repeat(16)) }, new CryptoError("format")],
  ])("%s", async (_name, change, error) => {
    await expect(openVault(vaultId, { ...copies.master, ...change }, master)).rejects.toThrow(error);
  });

  it("kasa kimliği büyük harfle yazılmışsa", async () => {
    await expect(openVault(vaultId.toUpperCase(), copies.master, master)).rejects.toThrow(
      new CryptoError("format"),
    );
  });
});

it("VEK kopyaları belgedeki baytlarla aynıdır", async () => {
  nextNonce(wrapped.master.nonce);
  expect(await rewrapVaultKey(vaultId, copies.recovery, recovery, master)).toEqual(copies.master);
  nextNonce(wrapped.recovery.nonce);
  expect(await rewrapVaultKey(vaultId, copies.master, master, recovery)).toEqual(copies.recovery);
});

it("yeni kasayı iki kopyası da açar, VEK dışa aktarılamaz", async () => {
  const { vault, copies: created } = await createVault(master, recovery);
  expect(created.map(({ kind }) => kind)).toEqual(["master", "recovery"]);
  expect(created[0].nonce).not.toBe(created[1].nonce);
  const item = await encryptItem(vault, newItemId(), 1, note);
  for (const [copy, kek] of [
    [created[0], master],
    [created[1], recovery],
  ] as const) {
    const opened = await openVault(vault.id, copy, kek);
    expect(await decryptItem(opened, item)).toEqual(note);
    await expect(crypto.subtle.exportKey("raw", opened.key)).rejects.toThrow();
  }
  await expect(crypto.subtle.exportKey("raw", vault.key)).rejects.toThrow();
});

it("Master Password ve Recovery Key değişince eski kayıtlar açılır, eski anahtarlar açmaz", async () => {
  const settings = () => ({ ...newKdfSettings(), kdf_params: fastKdfParams });
  const oldMaster = await deriveMasterKeys("eski parola 2026", settings());
  const oldRecovery = await createRecoveryKey();
  const { vault, copies: old } = await createVault(oldMaster.kek, oldRecovery.kek);
  const item = await encryptItem(vault, newItemId(), 1, note);

  // Parola değişir, Recovery Key aynı kalır.
  const newMaster = await deriveMasterKeys("yeni parola 2026", settings());
  const masterCopy = await rewrapVaultKey(vault.id, old[0], oldMaster.kek, newMaster.kek);
  const withPassword = await openVault(vault.id, masterCopy, newMaster.kek);
  expect(await decryptItem(withPassword, item)).toEqual(note);
  await expect(openVault(vault.id, masterCopy, oldMaster.kek)).rejects.toThrow(
    new CryptoError("decrypt"),
  );
  const { kek: typed } = await readRecoveryKey(oldRecovery.text);
  expect(await decryptItem(await openVault(vault.id, old[1], typed), item)).toEqual(note);

  // Kurtarma: kasa Recovery Key ile açılır ve yeni bir Recovery Key verilir.
  const newRecovery = await createRecoveryKey();
  const recoveryCopy = await rewrapVaultKey(vault.id, old[1], typed, newRecovery.kek);
  const withRecovery = await openVault(vault.id, recoveryCopy, newRecovery.kek);
  expect(await decryptItem(withRecovery, item)).toEqual(note);
  await expect(openVault(vault.id, recoveryCopy, typed)).rejects.toThrow(
    new CryptoError("decrypt"),
  );
});
