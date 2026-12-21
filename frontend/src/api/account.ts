import type { KdfSettings } from "../crypto/kdf";
import type { VaultKeyCopy } from "../crypto/keys";
import { ApiError, request } from "./client";

export interface Account extends KdfSettings {
  email: string;
  is_admin: boolean;
  /** Null while two-step verification is off. */
  two_factor: { backup_codes_left: number } | null;
}

/** Everything that the server gets to know about a new account. */
export interface NewAccount extends KdfSettings {
  auth_key: string;
  recovery_auth_key: string;
  vault_id: string;
  vault_keys: VaultKeyCopy[];
}

export interface Vault {
  id: string;
  key: VaultKeyCopy;
}

export interface Invite {
  email: string;
  link: string;
  expires_at: string;
}

export async function getInvitedEmail(invite: string): Promise<string> {
  const answer = (await request("POST", "auth/invite/", { invite })) as { email: string };
  return answer.email;
}

/** Returns null if the account is ready, otherwise the ID that belongs to the emailed code. */
export async function register(invite: string, account: NewAccount): Promise<string | null> {
  const answer = (await request("POST", "auth/register/", { invite, ...account })) as {
    verification: string | null;
  };
  return answer.verification;
}

export async function verifyEmail(verification: string, code: string): Promise<void> {
  await request("POST", "auth/verify-email/", { verification, code });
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

export async function createInvite(email: string): Promise<Invite> {
  return (await request("POST", "admin/invites/", { email })) as Invite;
}
