/** What the screens need to know about each type of item. The format is in crypto/schema.ts. */
import { itemSchema, type Item } from "../../crypto/schema";
import { FormError } from "../../i18n/errors";
import type { MessageKey } from "../../i18n/messages";
import { fold } from "./search";

export type ItemType = Item["type"];
export type Folder = Extract<Item, { type: "folder" }>;
/** Every item that is not a folder. It can be in a folder and can be a favorite. */
export type Secret = Exclude<Item, Folder>;

/** The order of the "New item" menu. */
export const itemTypes: readonly ItemType[] = [
  "login",
  "apiKey",
  "ssh",
  "database",
  "note",
  "folder",
];

export type FieldKind =
  /** One line. */
  | "text"
  /** One line, opened as a link if it is a web address. */
  | "url"
  /** One line, hidden until the user shows it. */
  | "secret"
  /** Several lines, hidden until the user shows it, such as a private key. */
  | "secretBlock"
  /** Several lines. */
  | "notes"
  | "port"
  | "date"
  | "environment";

export interface FieldSpec {
  name: string;
  kind: FieldKind;
  label: MessageKey;
}

type OwnField<T extends ItemType> = Exclude<
  keyof Extract<Item, { type: T }>,
  "type" | "name" | "folderId" | "favorite"
>;

const fields = {
  login: [
    { name: "url", kind: "url", label: "field.url" },
    { name: "username", kind: "text", label: "field.username" },
    { name: "password", kind: "secret", label: "field.password" },
    { name: "notes", kind: "notes", label: "field.notes" },
  ],
  apiKey: [
    { name: "service", kind: "text", label: "field.service" },
    { name: "key", kind: "secret", label: "field.key" },
    { name: "secret", kind: "secret", label: "field.secret" },
    { name: "environment", kind: "environment", label: "field.environment" },
    { name: "expiresOn", kind: "date", label: "field.expiresOn" },
    { name: "notes", kind: "notes", label: "field.notes" },
  ],
  ssh: [
    { name: "host", kind: "text", label: "field.host" },
    { name: "port", kind: "port", label: "field.port" },
    { name: "username", kind: "text", label: "field.username" },
    { name: "password", kind: "secret", label: "field.password" },
    { name: "privateKey", kind: "secretBlock", label: "field.privateKey" },
    { name: "passphrase", kind: "secret", label: "field.passphrase" },
    { name: "notes", kind: "notes", label: "field.notes" },
  ],
  database: [
    { name: "engine", kind: "text", label: "field.engine" },
    { name: "host", kind: "text", label: "field.host" },
    { name: "port", kind: "port", label: "field.port" },
    { name: "database", kind: "text", label: "field.database" },
    { name: "username", kind: "text", label: "field.username" },
    { name: "password", kind: "secret", label: "field.password" },
    { name: "notes", kind: "notes", label: "field.notes" },
  ],
  note: [{ name: "text", kind: "notes", label: "field.text" }],
  folder: [],
} satisfies { [T in ItemType]: (FieldSpec & { name: OwnField<T> })[] };

/** The fields of the type, apart from the name, the folder and the favorite mark. */
export function fieldsOf(type: ItemType): readonly FieldSpec[] {
  return fields[type];
}

/** The fields in `fieldsOf` hold text, a port or a date, and a port or a date can be empty. */
export function fieldValue(item: Item, name: string): string | number | null {
  return (item as unknown as Record<string, string | number | null>)[name] ?? null;
}

/** The labels of the fields that differ between two versions of an item. */
export function changedFields(from: Item, to: Item): MessageKey[] {
  if (from.type !== to.type) return [];
  const changed: MessageKey[] = from.name === to.name ? [] : ["field.name"];
  for (const { name, label } of fieldsOf(from.type)) {
    if (fieldValue(from, name) !== fieldValue(to, name)) changed.push(label);
  }
  if (from.type !== "folder" && to.type !== "folder") {
    if (from.folderId !== to.folderId) changed.push("field.folder");
    if (from.favorite !== to.favorite) changed.push("field.favorite");
  }
  return changed;
}

/** The values of a new item. Its name is still empty, so the schema does not accept it yet. */
export function emptyItem(type: ItemType): Item {
  const item: Record<string, unknown> = { type, name: "" };
  if (type !== "folder") Object.assign(item, { folderId: null, favorite: false });
  for (const { name, kind } of fieldsOf(type)) {
    item[name] = kind === "port" || kind === "date" ? null : kind === "environment" ? "live" : "";
  }
  return item as Item;
}

/** The item that a form describes. A FormError says which field is wrong. */
export function readItem(type: ItemType, field: (name: string) => string): Item {
  const item: Record<string, unknown> = { type, name: field("name") };
  if (type !== "folder") {
    item.folderId = field("folderId") || null;
    item.favorite = field("favorite") === "on";
  }
  for (const { name, kind } of fieldsOf(type)) {
    const text = field(name);
    if (kind === "port") item[name] = text.trim() === "" ? null : Number(text);
    else if (kind === "date") item[name] = text === "" ? null : text;
    else item[name] = text;
  }
  const checked = itemSchema.safeParse(item);
  if (checked.success) return checked.data;
  const problems: Record<string, MessageKey> = {
    name: "item.nameMissing",
    port: "item.portInvalid",
    expiresOn: "item.dateInvalid",
  };
  const wrong = String(checked.error.issues[0]?.path[0]);
  throw new FormError(problems[wrong] ?? "error.invalid");
}

/** The words that the search looks through: everything except passwords, keys and passphrases. */
export function searchText(item: Item): string {
  const visible = fieldsOf(item.type)
    .filter(({ kind }) => kind === "text" || kind === "url" || kind === "notes")
    .map(({ name }) => String(fieldValue(item, name)));
  return fold([item.name, ...visible].join("\n"));
}

/** The second line of the item in the list. It never shows a secret. */
export function subtitle(item: Item): string {
  switch (item.type) {
    case "login":
      return item.username || hostOf(item.url);
    case "apiKey":
      return item.service;
    case "ssh":
      return item.username && item.host ? `${item.username}@${item.host}` : item.host;
    case "database":
      return [item.engine, item.host].filter(Boolean).join(" · ");
    case "note":
    case "folder":
      return "";
  }
}

function hostOf(url: string): string {
  try {
    return new URL(url.includes("://") ? url : `https://${url}`).host;
  } catch {
    return url;
  }
}

/** A link only for web addresses: a javascript: address would run code in PassBox. */
export function webAddress(url: string): string | null {
  const trimmed = url.trim();
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  return /^[\w-]+(\.[\w-]+)+(:\d+)?([/?#]\S*)?$/.test(trimmed) ? `https://${trimmed}` : null;
}

export function sshCommand(item: Extract<Item, { type: "ssh" }>): string | null {
  const host = item.host.trim();
  if (!host) return null;
  const target = item.username ? `${item.username}@${host}` : host;
  const port = item.port !== null && item.port !== 22 ? `-p ${String(item.port)} ` : "";
  return `ssh ${port}${shellWord(target)}`;
}

/** Quotes the text if a shell would read it as more than one word or as a command. */
function shellWord(text: string): string {
  return /^[\w@%+=:,./-]+$/.test(text) ? text : `'${text.replaceAll("'", `'\\''`)}'`;
}

/** Such as postgresql://user:password@host:5432/name. The type of the database is the scheme. */
export function connectionAddress(item: Extract<Item, { type: "database" }>): string | null {
  const scheme = item.engine.trim().toLowerCase();
  const host = item.host.trim();
  if (!/^[a-z][a-z0-9+.-]*$/.test(scheme) || !host) return null;
  const password = item.password ? `:${encodeURIComponent(item.password)}` : "";
  const user = item.username ? `${encodeURIComponent(item.username)}${password}@` : "";
  // An IPv6 address needs brackets, or its colons would be read as the port.
  const address = host.includes(":") ? `[${host}]` : host;
  const port = item.port === null ? "" : `:${String(item.port)}`;
  const database = item.database ? `/${encodeURIComponent(item.database)}` : "";
  return `${scheme}://${user}${address}${port}${database}`;
}

/** Today on the computer of the user, as YYYY-MM-DD. */
export function localToday(now = new Date()): string {
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${String(now.getFullYear())}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

const soonDays = 30;

/** Whether an API key has expired or expires within 30 days. A key is valid on its last day. */
export function expiry(item: Item, today: string): "expired" | "soon" | null {
  if (item.type !== "apiKey" || !item.expiresOn) return null;
  if (item.expiresOn < today) return "expired";
  const limit = new Date(`${today}T00:00:00Z`);
  limit.setUTCDate(limit.getUTCDate() + soonDays);
  return item.expiresOn <= limit.toISOString().slice(0, 10) ? "soon" : null;
}
