import type { RegistrationMode } from "./account";
import { ApiError, request } from "./client";

/** What an admin sees of a user. The vault stays closed to them. */
export interface User {
  id: string;
  email: string;
  is_admin: boolean;
  is_active: boolean;
  two_factor: boolean;
  /** With the folders, which the server cannot tell apart. */
  items: number;
  created_at: string;
  /** Null until the first login. */
  last_login_at: string | null;
}

interface UserPage {
  users: User[];
  /** Where the next page starts, null after the last one. */
  next: string | null;
}

export async function listUsers(): Promise<User[]> {
  const users: User[] = [];
  let next: string | null = null;
  do {
    const query: string = next ? `?after=${next}` : "";
    const page = (await request("GET", `admin/users/${query}`)) as UserPage;
    users.push(...page.users);
    next = page.next;
  } while (next);
  return users;
}

/** Returns the user as they are now. */
export async function changeUser(
  id: string,
  changes: Partial<Pick<User, "is_active" | "is_admin">>,
): Promise<User> {
  return (await request("PATCH", `admin/users/${id}/`, changes)) as User;
}

/** Deletes the account and its vault for good. */
export async function deleteUser(id: string): Promise<void> {
  await request("DELETE", `admin/users/${id}/`);
}

/** For a user who has lost the authenticator app and the backup codes. */
export async function resetTwoFactor(id: string): Promise<void> {
  await request("DELETE", `admin/users/${id}/2fa/`);
}

/** A registration link that nobody has used yet. The server does not give out the link again. */
export interface Invite {
  id: string;
  email: string;
  is_admin: boolean;
  expires_at: string;
}

export interface NewInvite extends Invite {
  link: string;
  /** Whether PassBox sends the link to the address as well. */
  emailed: boolean;
}

export async function listInvites(): Promise<Invite[]> {
  return (await request("GET", "admin/invites/")) as Invite[];
}

/** Replaces the open invite of the address, if there is one. */
export async function createInvite(email: string): Promise<NewInvite> {
  return (await request("POST", "admin/invites/", { email })) as NewInvite;
}

export async function cancelInvite(id: string): Promise<void> {
  await request("DELETE", `admin/invites/${id}/`);
}

export interface InstanceSettings {
  registration_mode: RegistrationMode;
  require_2fa: boolean;
  /** Whether PassBox can send email. Public registration needs it. */
  email: boolean;
}

export async function getSettings(): Promise<InstanceSettings> {
  return (await request("GET", "admin/settings/")) as InstanceSettings;
}

/** Returns all settings as they are now. */
export async function changeSettings(
  changes: Partial<Omit<InstanceSettings, "email">>,
): Promise<InstanceSettings> {
  return (await request("PATCH", "admin/settings/", changes)) as InstanceSettings;
}

/** Why a backup failed. With one of the last five, the one on the server is complete. */
type BackupProblem =
  | "public_key"
  | "disk_full"
  | "dump_failed"
  | "interrupted"
  | "storage_settings"
  | "storage_unreachable"
  | "storage_refused"
  | "storage_bucket"
  | "storage_failed";

export interface SystemStatus {
  /** Whether each of them answers. */
  services: Record<"database" | "redis" | "worker", boolean>;
  /** In bytes. */
  disk: { free: number; total: number };
  /** Whether there are email settings. Only a test email shows whether they are right. */
  email: boolean;
  backup: {
    /** Backups are set up on the server, with scripts/backup.sh. */
    set_up: boolean;
    /** Null as long as there is none. `copied_to` is null if it is only on the server. */
    last: { made_at: string; size: number; copied_to: "b2" | "r2" | null } | null;
    /** Whether the last one is older than it should be. */
    late: boolean;
    /** What went wrong the last time, null if nothing did. `detail` comes from a program. */
    problem: { code: BackupProblem; detail: string; at: string } | null;
  };
}

export async function getSystemStatus(): Promise<SystemStatus> {
  return (await request("GET", "admin/health/")) as SystemStatus;
}

/** Sends an email to the admin's own address, and fails if the mail server does not take it. */
export async function sendTestEmail(): Promise<void> {
  await request("POST", "admin/test-email/");
}

/** What the mail server said to a test email that it did not take. */
export function mailServerAnswer(error: unknown): string | null {
  const answer = error instanceof ApiError ? error.answer : null;
  if (typeof answer !== "object" || !answer || !("detail" in answer)) return null;
  return typeof answer.detail === "string" ? answer.detail : null;
}
