import * as z from "zod";
import { isUuid } from "./encoding";

// Zod uses new Function to speed up object schemas, and the CSP blocks that. This has to be set
// before the first schema is created.
z.config({ jitless: true });

/** The limits of the KDF settings that come from the server. */
export const kdfParamsSchema = z.strictObject({
  algorithm: z.literal("argon2id"),
  memory_kib: z
    .int()
    .min(19 * 1024)
    .max(256 * 1024),
  iterations: z.int().min(2).max(10),
  parallelism: z.int().min(1).max(4),
});
export type KdfParams = z.infer<typeof kdfParamsSchema>;

const text = z.string();
const name = text.refine((value) => value.trim() !== "");
const port = z.int().min(1).max(65535).nullable();
const common = { name, folderId: text.refine(isUuid).nullable(), favorite: z.boolean() };

/**
 * The content of an item that is encrypted. Adding or changing a field raises the version of the
 * format; the rules are in docs/crypto.md.
 */
export const itemSchema = z.discriminatedUnion("type", [
  z.strictObject({
    type: z.literal("login"),
    ...common,
    url: text,
    username: text,
    password: text,
    notes: text,
  }),
  z.strictObject({
    type: z.literal("apiKey"),
    ...common,
    service: text,
    key: text,
    secret: text,
    environment: z.enum(["test", "live"]),
    expiresOn: z.iso.date().nullable(),
    notes: text,
  }),
  z.strictObject({
    type: z.literal("ssh"),
    ...common,
    host: text,
    port,
    username: text,
    password: text,
    privateKey: text,
    passphrase: text,
    notes: text,
  }),
  z.strictObject({
    type: z.literal("database"),
    ...common,
    engine: text,
    host: text,
    port,
    database: text,
    username: text,
    password: text,
    notes: text,
  }),
  z.strictObject({ type: z.literal("note"), ...common, text }),
  z.strictObject({ type: z.literal("folder"), name }),
]);
export type Item = z.infer<typeof itemSchema>;
