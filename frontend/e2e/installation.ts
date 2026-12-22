/** The parts of a PassBox installation that a test cannot reach through the browser. */
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { expect } from "@playwright/test";

const manageCommand = JSON.parse(
  process.env.PASSBOX_MANAGE ?? '["uv", "run", "python", "manage.py"]',
) as [string, ...string[]];
const dumpCommand = JSON.parse(
  process.env.PASSBOX_PG_DUMP ??
    '["docker", "exec", "passbox-dev-db-1", "pg_dump", "-U", "passbox", "passbox"]',
) as [string, ...string[]];
// Empty if the installation that is tested does not send email.
const mailpit = process.env.PASSBOX_MAILPIT ?? "http://127.0.0.1:8025";

export const sendsEmail = mailpit !== "";
export const overHttps = process.env.PASSBOX_URL?.startsWith("https:") ?? false;

/** Another address each time, so that the tests can be repeated on the same database. */
export function newEmail(name: string): string {
  return `${name}-${randomUUID().slice(0, 8)}@example.com`;
}

function manage(...args: string[]): string {
  return manageWithInput("", ...args);
}

function manageWithInput(input: string, ...args: string[]): string {
  const [command, ...rest] = manageCommand;
  return execFileSync(command, [...rest, ...args], {
    cwd: fileURLToPath(new URL("../../backend", import.meta.url)),
    encoding: "utf-8",
    input,
    maxBuffer: 64 * 1024 ** 2,
  });
}

function linkIn(output: string): string {
  const link = /^https?:\/\/\S+\/register#\w+$/m.exec(output)?.[0];
  if (!link) throw new Error(`There is no link in the output:\n${output}`);
  return link;
}

/** Everything in the database, as pg_dump writes it. */
export function dumpDatabase(): Buffer {
  const [command, ...rest] = dumpCommand;
  return execFileSync(command, rest, { maxBuffer: 1024 ** 3 });
}

export function createAdminInvite(email: string): string {
  return linkIn(manage("create_admin_invite", email));
}

/** The app does not create an invite for a registered address, so this goes around it. */
export function forceInvite(email: string): string {
  const code = `from apps.accounts.models import Invite; print(Invite.issue("${email}").link)`;
  return linkIn(manage("shell", "-c", code));
}

export interface EncryptedItem {
  id: string;
  version: number;
  revision: number;
  nonce: string;
  ciphertext: string;
}

/** Writes encrypted items straight into the database: thousands of requests would take minutes. */
export function insertItems(vaultId: string, items: EncryptedItem[]): void {
  const code = [
    "import json, sys",
    "from apps.vault.models import VaultItem",
    "data = json.load(sys.stdin)",
    "rows = [VaultItem(vault_id=data['vault'], **item) for item in data['items']]",
    "VaultItem.objects.bulk_create(rows, batch_size=500)",
  ].join("\n");
  manageWithInput(JSON.stringify({ vault: vaultId, items }), "shell", "-c", code);
}

export function expireInvite(email: string): void {
  const now = "__import__('django.utils.timezone', fromlist=['now']).now()";
  const code = `from apps.accounts.models import Invite; Invite.objects.filter(email="${email}").update(expires_at=${now})`;
  manage("shell", "-c", code);
}

let formerAdmins: string[] = [];

/** Every other admin becomes a user until `restoreInstallation`, which gives the rights back. */
export function makeOnlyAdmin(email: string): void {
  const code = [
    "from apps.accounts.models import User",
    `others = User.objects.filter(is_staff=True).exclude(email="${email}")`,
    "print(*others.values_list('pk', flat=True))",
    "others.update(is_staff=False)",
  ].join("\n");
  formerAdmins = manage("shell", "-c", code).match(/[0-9a-f]{8}(-[0-9a-f]{4}){3}-\w{12}/g) ?? [];
}

/**
 * Undoes what the tests of the admin change for everyone: the settings go back to those of a new
 * installation. The tests share one, which can also be the one that someone develops with.
 */
export function restoreInstallation(): void {
  const code = [
    "from apps.accounts.models import User",
    "from apps.instance.models import InstanceSettings",
    "InstanceSettings.objects.all().delete()",
    `User.objects.filter(pk__in=${JSON.stringify(formerAdmins)}).update(is_staff=True)`,
  ].join("\n");
  manage("shell", "-c", code);
  formerAdmins = [];
}

interface Mail {
  ID: string;
  Text: string;
}

/** The emails to the address, the newest first. */
async function emailsTo(email: string): Promise<Mail[]> {
  const query = encodeURIComponent(`to:${email}`);
  const { messages } = (await (await fetch(`${mailpit}/api/v1/search?query=${query}`)).json()) as {
    messages: { ID: string }[];
  };
  return Promise.all(
    messages.map(async ({ ID }) => {
      const mail = (await (await fetch(`${mailpit}/api/v1/message/${ID}`)).json()) as Mail;
      return { ID, Text: mail.Text };
    }),
  );
}

/** Waits for an email to the address that contains `about`, and returns the text of the newest. */
export async function readEmail(email: string, about = ""): Promise<string> {
  let text = "";
  await expect(async () => {
    const found = (await emailsTo(email)).find((mail) => mail.Text.includes(about));
    if (!found) throw new Error(`No email about "${about}" to ${email} yet.`);
    text = found.Text;
  }).toPass({ timeout: 20_000 });
  return text;
}

/**
 * Waits for an email with a code to the address and returns the code. The email is deleted, so the
 * next call waits for the next code, even if it comes after other emails.
 */
export async function readCode(email: string): Promise<string> {
  let code = "";
  await expect(async () => {
    for (const mail of await emailsTo(email)) {
      const found = /^\d{4} \d{4}$/m.exec(mail.Text)?.[0];
      if (!found) continue;
      code = found;
      await fetch(`${mailpit}/api/v1/messages`, {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ IDs: [mail.ID] }),
      });
      return;
    }
    throw new Error(`No email with a code to ${email} yet.`);
  }).toPass({ timeout: 20_000 });
  return code;
}
