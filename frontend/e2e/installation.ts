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
  const code = `from apps.accounts.models import Invite; print(Invite.issue("${email}")[1])`;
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

interface Mail {
  ID: string;
  Text: string;
}

/** Waits for the first email to the address and returns its text. */
export async function readEmail(email: string): Promise<string> {
  let text = "";
  await expect(async () => {
    const found = await fetch(`${mailpit}/api/v1/search?query=${encodeURIComponent(`to:${email}`)}`);
    const { messages } = (await found.json()) as { messages: Mail[] };
    const [mail] = messages;
    if (!mail) throw new Error(`No email to ${email} yet.`);
    text = ((await (await fetch(`${mailpit}/api/v1/message/${mail.ID}`)).json()) as Mail).Text;
  }).toPass({ timeout: 20_000 });
  return text;
}

export async function readCode(email: string): Promise<string> {
  const code = /^\d{4} \d{4}$/m.exec(await readEmail(email))?.[0];
  if (!code) throw new Error(`There is no code in the email to ${email}.`);
  return code;
}
