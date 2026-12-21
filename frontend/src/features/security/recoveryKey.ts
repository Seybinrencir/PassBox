import type { RecoveryKeyRenewal } from "../../api/security";
import type { KdfSettings } from "../../crypto/kdf";
import { rewrapVaultKey } from "../../crypto/keys";
import { createRecoveryKey } from "../../crypto/recovery";
import { checkCopy, confirmPassword } from "./password";

export interface PreparedRecoveryKey {
  /** Shown to the user once. It does not go to the server. */
  text: string;
  /** Goes to the server once the user has saved the key. */
  renewal: RecoveryKeyRenewal;
}

/** A new Recovery Key that opens the same vault. Nothing is sent yet. */
export async function prepareRecoveryKey(
  account: KdfSettings,
  password: string,
): Promise<PreparedRecoveryKey> {
  const confirmed = await confirmPassword(account, password);
  const recovery = await createRecoveryKey();
  const { vaultId, copy, kek } = confirmed;
  const wrapped = await rewrapVaultKey(vaultId, copy, kek, recovery.kek);
  await checkCopy(vaultId, wrapped, recovery.kek);
  return {
    text: recovery.text,
    renewal: {
      auth_key: confirmed.authKey,
      recovery_auth_key: recovery.authKey,
      vault_key: wrapped,
    },
  };
}
