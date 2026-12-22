import type { KdfSettings } from "../crypto/kdf";
import type { VaultKeyCopy } from "../crypto/keys";
import { ApiError, request } from "./client";

export interface Account extends KdfSettings {
  email: string;
  is_admin: boolean;
  /** Null while two-step verification is off. */
  two_factor: { backup_codes_left: number } | null;
  /** Whether the admin has made it mandatory for everyone. */
  two_factor_required: boolean;
}

/** Everything that the server gets to know about a new account. */
export interface NewAccount extends KdfSettings {
  auth_key: string;
  recovery_auth_key: string;
  vault_id: string;
  vault_keys: VaultKeyCopy[];
}

/** The new Master Password and the new Recovery Key of a recovered account. */
export type NewKeys = Omit<NewAccount, "vault_id">;

/** What shows that someone may recover the account. */
export interface RecoveryProof {
  email: string;
  recovery_auth_key: string;
  /** The ID of the emailed code and the code, if PassBox sends email. */
  verification: string | null;
  code: string;
  /** A code of the authenticator app or a backup code, if 2FA is on. */
  two_factor_code: string;
}

export interface Vault {
  id: string;
  key: VaultKeyCopy;
}

/** Who can register: only invited people, everyone, or nobody. */
export type RegistrationMode = "invite" | "public" | "closed";

/** The invite, or the address that the user typed in public mode. */
export type Registrant = { invite: string } | { email: string };

export async function getRegistrationMode(): Promise<RegistrationMode> {
  const answer = (await request("GET", "auth/registration/")) as { mode: RegistrationMode };
  return answer.mode;
}

export async function getInvitedEmail(invite: string): Promise<string> {
  const answer = (await request("POST", "auth/invite/", { invite })) as { email: string };
  return answer.email;
}

/** Returns null if the account is ready, otherwise the ID that belongs to the emailed code. */
export async function register(who: Registrant, account: NewAccount): Promise<string | null> {
  const answer = (await request("POST", "auth/register/", { ...who, ...account })) as {
    verification: string | null;
  };
  return answer.verification;
}

export async function verifyEmail(verification: string, code: string): Promise<void> {
  await request("POST", "auth/verify-email/", { verification, code });
}

/** Returns null if PassBox does not send email, otherwise the ID that belongs to the emailed code. */
export async function startRecovery(email: string): Promise<string | null> {
  const answer = (await request("POST", "auth/recovery/start/", { email })) as {
    verification: string | null;
  };
  return answer.verification;
}

/** The recovery copy of the VEK, or null if the 2FA code is needed as well. */
export async function verifyRecovery(proof: RecoveryProof): Promise<Vault | null> {
  const answer = (await request("POST", "auth/recovery/verify/", proof)) as { vault?: Vault };
  return answer.vault ?? null;
}

/** The old Master Password and Recovery Key stop working, and this browser is logged in. */
export async function completeRecovery(keys: NewKeys): Promise<void> {
  await request("POST", "auth/recovery/complete/", keys);
}

export async function getKdfSettings(email: string): Promise<KdfSettings> {
  return (await request("POST", "auth/prelogin/", { email })) as KdfSettings;
}

/** True if the server asks for a 2FA code before it opens the session. */
export async function logIn(email: string, authKey: string): Promise<boolean> {
  const answer = await request("POST", "auth/login/", { email, auth_key: authKey });
  return (answer as { two_factor?: boolean } | null)?.two_factor === true;
}

/** A code of the authenticator app, or a backup code. */
export async function sendTwoFactorCode(code: string): Promise<void> {
  await request("POST", "auth/2fa/", { code });
}

export async function logOut(): Promise<void> {
  await request("POST", "auth/logout/");
}

export async function getAccount(): Promise<Account> {
  return (await request("GET", "account/")) as Account;
}

export async function getVault(): Promise<Vault> {
  const [vault] = (await request("GET", "vaults/")) as Vault[];
  if (!vault) throw new ApiError("unexpected");
  return vault;
}
