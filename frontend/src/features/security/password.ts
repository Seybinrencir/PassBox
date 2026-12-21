import { getVault } from "../../api/account";
import { ApiError } from "../../api/client";
import type { PasswordChange } from "../../api/security";
import { CryptoError } from "../../crypto/error";
import { deriveMasterKeys, newKdfSettings, type KdfSettings } from "../../crypto/kdf";
import { openVault, rewrapVaultKey, type VaultKeyCopy } from "../../crypto/keys";
import type { Kek } from "../../crypto/primitives";
import { errorText } from "../../i18n/errors";
import type { MessageKey } from "../../i18n/messages";

/** The keys of a Master Password that opened the vault. */
export interface Confirmed {
  authKey: string;
  kek: Kek;
  vaultId: string;
  /** The master copy of the VEK, which the KEK opens. */
  copy: VaultKeyCopy;
}

/**
 * Checks a Master Password that the user typed again. Only the right one opens the VEK, so a wrong
 * one gives a `decrypt` error before anything is sent.
 */
export async function confirmPassword(account: KdfSettings, password: string): Promise<Confirmed> {
  const { authKey, kek } = await deriveMasterKeys(password, account);
  const { id, key } = await getVault();
  await openVault(id, key, kek);
  return { authKey, kek, vaultId: id, copy: key };
}

/** Prepares the change to a new Master Password. Nothing is sent yet. */
export async function prepareNewPassword(
  account: KdfSettings,
  current: string,
  next: string,
): Promise<PasswordChange> {
  const old = await confirmPassword(account, current);
  // A new salt, and the current default settings.
  const settings = newKdfSettings();
  const fresh = await deriveMasterKeys(next, settings);
  const copy = await rewrapVaultKey(old.vaultId, old.copy, old.kek, fresh.kek);
  await checkCopy(old.vaultId, copy, fresh.kek);
  return { ...settings, auth_key: old.authKey, new_auth_key: fresh.authKey, vault_key: copy };
}

/** A copy that does not open would lock the user out of the vault, so it is never sent. */
export async function checkCopy(vaultId: string, copy: VaultKeyCopy, kek: Kek): Promise<void> {
  try {
    await openVault(vaultId, copy, kek);
  } catch {
    // Not a decrypt error, which would blame the password that the user typed.
    throw new Error("The new copy of the vault key does not open.");
  }
}

/**
 * Explains a failure of a form that asks for the Master Password again. The browser finds a wrong
 * password itself, because only the right one opens the VEK; the server says so only if the
 * password changed somewhere else in the meantime.
 */
export function explainConfirmation(wrong: MessageKey): (error: unknown) => MessageKey {
  return (error) => {
    const refused =
      (error instanceof CryptoError && error.code === "decrypt") ||
      (error instanceof ApiError && error.code === "invalid_credentials");
    return refused ? wrong : errorText(error);
  };
}
