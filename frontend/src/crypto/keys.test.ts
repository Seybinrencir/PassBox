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
const note: Item = { type: "note", name: "Note", folderId: null, favorite: false, text: "secret" };
let master: Kek;
let recovery: Kek;

beforeAll(async () => {
  const { nfc, kdf_salt, kdf_params } = vectors.master_password;
  ({ kek: master } = await deriveMasterKeys(nfc, { kdf_salt: hexToBase64(kdf_salt), kdf_params }));
  ({ kek: recovery } = await readRecoveryKey(vectors.recovery_key.text));
});

describe("a VEK copy does not open", () => {
  it("with a wrong password", async () => {
    const settings = {
      kdf_salt: hexToBase64(vectors.master_password.kdf_salt),
      kdf_params: vectors.master_password.kdf_params,
    };
    const wrong = await deriveMasterKeys(vectors.master_password.nfc.toUpperCase(), settings);
    await expect(openVault(vaultId, copies.master, wrong.kek)).rejects.toThrow(
      new CryptoError("decrypt"),
    );
  });

  it("with the key of the other copy", async () => {
    await expect(openVault(vaultId, copies.recovery, master)).rejects.toThrow(
      new CryptoError("decrypt"),
    );
  });

  it("if the right key is given as a key of the other kind", async () => {
    const mislabeled: Kek = { kind: "recovery", key: master.key };
    await expect(openVault(vaultId, copies.master, mislabeled)).rejects.toThrow(
      new CryptoError("decrypt"),
    );
  });

  it("with the ID of another vault", async () => {
    await expect(openVault(crypto.randomUUID(), copies.master, master)).rejects.toThrow(
      new CryptoError("decrypt"),
    );
  });

  it.each<[string, Partial<VaultKeyCopy>, CryptoError]>([
    [
      "with one bit changed",
      { wrapped_key: flipBit(copies.master.wrapped_key) },
      new CryptoError("decrypt"),
    ],
    ["with a changed nonce", { nonce: flipBit(copies.master.nonce) }, new CryptoError("decrypt")],
    ["with an unknown version", { version: 2 }, new CryptoError("version")],
    [
      "if it is too short",
      { wrapped_key: hexToBase64(wrapped.master.wrapped_key.slice(2)) },
      new CryptoError("format"),
    ],
    ["with a 16-byte nonce", { nonce: hexToBase64("00".repeat(16)) }, new CryptoError("format")],
  ])("%s", async (_name, change, error) => {
    await expect(openVault(vaultId, { ...copies.master, ...change }, master)).rejects.toThrow(error);
  });

  it("if the vault ID is written in uppercase", async () => {
    await expect(openVault(vaultId.toUpperCase(), copies.master, master)).rejects.toThrow(
      new CryptoError("format"),
    );
  });
});

it("the VEK copies are the same as the bytes in the document", async () => {
  nextNonce(wrapped.master.nonce);
  expect(await rewrapVaultKey(vaultId, copies.recovery, recovery, master)).toEqual(copies.master);
  nextNonce(wrapped.recovery.nonce);
  expect(await rewrapVaultKey(vaultId, copies.master, master, recovery)).toEqual(copies.recovery);
});

it("both copies open a new vault, and the VEK cannot be exported", async () => {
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

it("old items open after the Master Password and Recovery Key change, old keys do not", async () => {
  const settings = () => ({ ...newKdfSettings(), kdf_params: fastKdfParams });
  const oldMaster = await deriveMasterKeys("old password 2026", settings());
  const oldRecovery = await createRecoveryKey();
  const { vault, copies: old } = await createVault(oldMaster.kek, oldRecovery.kek);
  const item = await encryptItem(vault, newItemId(), 1, note);

  // The password changes, the Recovery Key stays the same.
  const newMaster = await deriveMasterKeys("new password 2026", settings());
  const masterCopy = await rewrapVaultKey(vault.id, old[0], oldMaster.kek, newMaster.kek);
  const withPassword = await openVault(vault.id, masterCopy, newMaster.kek);
  expect(await decryptItem(withPassword, item)).toEqual(note);
  await expect(openVault(vault.id, masterCopy, oldMaster.kek)).rejects.toThrow(
    new CryptoError("decrypt"),
  );
  const { kek: typed } = await readRecoveryKey(oldRecovery.text);
  expect(await decryptItem(await openVault(vault.id, old[1], typed), item)).toEqual(note);

  // Recovery: the vault opens with the Recovery Key, and a new Recovery Key is issued.
  const newRecovery = await createRecoveryKey();
  const recoveryCopy = await rewrapVaultKey(vault.id, old[1], typed, newRecovery.kek);
  const withRecovery = await openVault(vault.id, recoveryCopy, newRecovery.kek);
  expect(await decryptItem(withRecovery, item)).toEqual(note);
  await expect(openVault(vault.id, recoveryCopy, typed)).rejects.toThrow(
    new CryptoError("decrypt"),
  );
});
