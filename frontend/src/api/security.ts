import type { KdfSettings } from "../crypto/kdf";
import type { VaultKeyCopy } from "../crypto/keys";
import { request } from "./client";

/** Where the user is logged in. The browser and the system are null if the server does not know. */
export interface SessionInfo {
  id: string;
  /** The session of this browser. */
  current: boolean;
  created_at: string;
  last_seen_at: string;
  ip: string | null;
  browser: string | null;
  os: string | null;
}

/** An event of the security history. It never holds content. */
export interface HistoryEvent {
  id: string;
  event: string;
  /** The account that an admin changed. Null if it was deleted since, and for other events. */
  target: string | null;
  created_at: string;
  ip: string | null;
  browser: string | null;
  os: string | null;
}

export interface EventPage {
  events: HistoryEvent[];
  /** Where the next page starts, null after the last one. */
  next: string | null;
}

/** A new Master Password. `auth_key` is derived from the old one, the rest from the new one. */
export interface PasswordChange extends KdfSettings {
  auth_key: string;
  new_auth_key: string;
  vault_key: VaultKeyCopy;
}

export async function changePassword(change: PasswordChange): Promise<void> {
  await request("POST", "account/password/", change);
}

/** A new Recovery Key. `auth_key` comes from the Master Password, the rest from the new key. */
export interface RecoveryKeyRenewal {
  auth_key: string;
  recovery_auth_key: string;
  vault_key: VaultKeyCopy;
}

export async function renewRecoveryKey(renewal: RecoveryKeyRenewal): Promise<void> {
  await request("POST", "account/recovery-key/", renewal);
}

/** What the authenticator app needs: the secret as text and as an otpauth:// address. */
export interface TwoFactorSetup {
  secret: string;
  uri: string;
}

export async function startTwoFactor(authKey: string): Promise<TwoFactorSetup> {
  return (await request("POST", "account/2fa/", { auth_key: authKey })) as TwoFactorSetup;
}

/** Turns 2FA on with the first code of the app, and returns the backup codes. */
export async function confirmTwoFactor(code: string): Promise<string[]> {
  const answer = (await request("POST", "account/2fa/confirm/", { code })) as {
    backup_codes: string[];
  };
  return answer.backup_codes;
}

export async function disableTwoFactor(authKey: string): Promise<void> {
  await request("POST", "account/2fa/disable/", { auth_key: authKey });
}

export async function listSessions(): Promise<SessionInfo[]> {
  return (await request("GET", "account/sessions/")) as SessionInfo[];
}

export async function closeSession(id: string): Promise<void> {
  await request("DELETE", `account/sessions/${id}/`);
}

export async function closeOtherSessions(): Promise<void> {
  await request("DELETE", "account/sessions/");
}

export async function getHistory(before: string | null): Promise<EventPage> {
  const query = before ? `?before=${before}` : "";
  return (await request("GET", `account/audit/${query}`)) as EventPage;
}
