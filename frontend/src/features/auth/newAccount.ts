import type { NewAccount } from "../../api/account";
import { deriveMasterKeys, newKdfSettings } from "../../crypto/kdf";
import { createVault } from "../../crypto/keys";
import { createRecoveryKey } from "../../crypto/recovery";

export interface PreparedAccount {
  /** Shown to the user once. It does not go to the server. */
  recoveryKey: string;
  /** Goes to the server. */
  data: NewAccount;
}

/** Creates the keys and the vault of a new account. Nothing is sent yet. */
export async function prepareAccount(password: string): Promise<PreparedAccount> {
  const settings = newKdfSettings();
  const [master, recovery] = await Promise.all([
    deriveMasterKeys(password, settings),
    createRecoveryKey(),
  ]);
  const { vault, copies } = await createVault(master.kek, recovery.kek);
  return {
    recoveryKey: recovery.text,
    data: {
      ...settings,
      auth_key: master.authKey,
      recovery_auth_key: recovery.authKey,
      vault_id: vault.id,
      vault_keys: copies,
    },
  };
}
