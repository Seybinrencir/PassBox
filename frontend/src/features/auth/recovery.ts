import type { NewKeys, Vault } from "../../api/account";
import { deriveMasterKeys, newKdfSettings } from "../../crypto/kdf";
import { openVault, rewrapVaultKey, type UnlockedVault } from "../../crypto/keys";
import type { Kek } from "../../crypto/primitives";
import { createRecoveryKey } from "../../crypto/recovery";
import { checkCopy } from "../security/password";

export interface PreparedRecovery {
  /** The new Recovery Key. Shown to the user once; it does not go to the server. */
  recoveryKey: string;
  /** Goes to the server once the user has saved the new Recovery Key. */
  keys: NewKeys;
  /** The vault, opened with the new Master Password. */
  vault: UnlockedVault;
}

/**
 * A new Master Password and a new Recovery Key for the vault that the old Recovery Key opened, with
 * its KEK. The VEK stays the same, so the items stay as they are. Nothing is sent yet.
 */
export async function prepareRecovery(
  vault: Vault,
  kek: Kek,
  password: string,
): Promise<PreparedRecovery> {
  const settings = newKdfSettings();
  const [master, recovery] = await Promise.all([
    deriveMasterKeys(password, settings),
    createRecoveryKey(),
  ]);
  const [masterCopy, recoveryCopy] = await Promise.all([
    rewrapVaultKey(vault.id, vault.key, kek, master.kek),
    rewrapVaultKey(vault.id, vault.key, kek, recovery.kek),
  ]);
  await checkCopy(vault.id, masterCopy, master.kek);
  await checkCopy(vault.id, recoveryCopy, recovery.kek);
  return {
    recoveryKey: recovery.text,
    keys: {
      ...settings,
      auth_key: master.authKey,
      recovery_auth_key: recovery.authKey,
      vault_keys: [masterCopy, recoveryCopy],
    },
    vault: await openVault(vault.id, masterCopy, master.kek),
  };
}
