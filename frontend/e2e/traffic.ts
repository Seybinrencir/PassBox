/** Records what the browser sends and looks for secrets in it. */
import { argon2Sync, createDecipheriv, hkdfSync } from "node:crypto";
import { setTimeout as after } from "node:timers/promises";
import type { BrowserContext, Request } from "@playwright/test";

export interface SentRequest {
  url: string;
  /** The address, the headers and the body. */
  bytes: Buffer;
  body: string;
}

export function recordRequests(context: BrowserContext): () => Promise<SentRequest[]> {
  const requests: Promise<SentRequest>[] = [];
  context.on("request", (request) => {
    requests.push(record(request));
  });
  return () => Promise.all(requests);
}

async function record(request: Request): Promise<SentRequest> {
  const body = request.postDataBuffer() ?? Buffer.alloc(0);
  const headers = Object.entries(await headersOf(request));
  const lines = headers.map(([name, value]) => `${name}: ${value}`);
  const head = [`${request.method()} ${request.url()}`, ...lines, "", ""].join("\n");
  return { url: request.url(), bytes: Buffer.concat([Buffer.from(head), body]), body: body.toString() };
}

/**
 * All headers, the cookies included. Only the basic ones, which the page set itself, if the page
 * was closed too early or the browser never reports the rest. Chromium does not for the script of
 * the password strength worker, whose answer goes to the worker. WebKit reports a page twice if its
 * address has a # part and the server sends a Cross-Origin-Opener-Policy; the first report never
 * gets all headers, the second one does.
 */
async function headersOf(request: Request): Promise<Record<string, string>> {
  const complete = request.allHeaders().catch(() => request.headers());
  return Promise.race([complete, after(5000, request.headers(), { ref: false })]);
}

/** Finds the secret as it is and as hex, base64, percent-encoded or JSON-escaped text. */
export function contains(sent: Buffer, secret: Buffer): boolean {
  const text = sent.toString("latin1");
  const readings = [text, withoutPercentSigns(text), withoutJsonEscapes(text)];
  return readings.some(
    (reading) =>
      reading.includes(secret.toString("latin1")) ||
      reading.toLowerCase().includes(secret.toString("hex")) ||
      base64Forms(secret).some((form) =>
        reading.replaceAll("-", "+").replaceAll("_", "/").includes(form),
      ),
  );
}

function withoutPercentSigns(text: string): string {
  return text.replace(/%([0-9a-f]{2})/gi, (_match, hex: string) =>
    String.fromCharCode(parseInt(hex, 16)),
  );
}

function withoutJsonEscapes(text: string): string {
  return text.replace(/(\\u[0-9a-f]{4})+/gi, (escapes) =>
    Buffer.from(JSON.parse(`"${escapes}"`) as string).toString("latin1"),
  );
}

/** Other bytes may come before the secret, so it can start at three places of a base64 group. */
function base64Forms(secret: Buffer): string[] {
  return [0, 1, 2].map((before) => {
    const form = Buffer.concat([Buffer.alloc(before), secret]).toString("base64").replace(/=+$/, "");
    // The first and last characters also carry bits of the bytes around the secret.
    const start = Math.ceil((before * 8) / 6);
    const complete = ((before + secret.length) * 8) % 6 === 0;
    return form.slice(start, complete ? undefined : -1);
  });
}

interface Registration {
  auth_key: string;
  recovery_auth_key: string;
  kdf_salt: string;
  kdf_params: { memory_kib: number; iterations: number; parallelism: number };
  vault_id: string;
  vault_keys: { kind: string; nonce: string; wrapped_key: string }[];
}

/**
 * Computes every key of a new account again, independently of the interface and with what an
 * attacker who sees the registration does not have: the password and the Recovery Key.
 */
export function deriveKeys(request: string, password: string, recoveryKey: string) {
  const registration = JSON.parse(request) as Registration;
  const { memory_kib, iterations, parallelism } = registration.kdf_params;
  const masterKey = argon2Sync("argon2id", {
    message: Buffer.from(password.normalize("NFKC")),
    nonce: Buffer.from(registration.kdf_salt, "base64"),
    memory: memory_kib,
    passes: iterations,
    parallelism,
    tagLength: 32,
  });
  const recoverySecret = readBase32(recoveryKey).subarray(0, 32);
  const kek = hkdf(masterKey, "passbox/master/kek/v1");
  const recoveryKek = hkdf(recoverySecret, "passbox/recovery/kek/v1");
  const open = (kind: string, key: Buffer) => {
    const copy = registration.vault_keys.find((candidate) => candidate.kind === kind);
    const aad = `passbox/vault-key/v1/${registration.vault_id}/${kind}`;
    return copy ? decrypt(copy, key, aad) : null;
  };
  /** What each copy of the VEK in the request holds, null for a copy that is not there. */
  const vaultKeys = { master: open("master", kek), recovery: open("recovery", recoveryKek) };
  const vek = vaultKeys.master ?? vaultKeys.recovery;
  if (!vek) throw new Error("The request has no copy of the vault key.");
  return {
    vaultKeys,
    sentToServer: {
      "login key": Buffer.from(registration.auth_key, "base64"),
      "recovery verification key": Buffer.from(registration.recovery_auth_key, "base64"),
    },
    derived: {
      "login key": hkdf(masterKey, "passbox/master/auth/v1"),
      "recovery verification key": hkdf(recoverySecret, "passbox/recovery/auth/v1"),
    },
    secrets: {
      "Master Password": Buffer.from(password),
      "Master Password, decomposed": Buffer.from(password.normalize("NFD")),
      "Master Password, UTF-16": Buffer.from(password, "utf16le"),
      "master key": masterKey,
      KEK: kek,
      VEK: vek,
      "Recovery Key": Buffer.from(recoveryKey),
      "Recovery Key, without dashes": Buffer.from(recoveryKey.replaceAll("-", "")),
      "Recovery Key, bytes": recoverySecret,
      "recovery KEK": recoveryKek,
    },
  };
}

function hkdf(source: Buffer, label: string): Buffer {
  return Buffer.from(hkdfSync("sha256", source, Buffer.alloc(0), label, 32));
}

function readBase32(text: string): Buffer {
  const alphabet = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
  let number = 0n;
  for (const character of text.replaceAll("-", "")) {
    number = number * 32n + BigInt(alphabet.indexOf(character));
  }
  return Buffer.from(number.toString(16).padStart(70, "0"), "hex");
}

function decrypt(copy: { nonce: string; wrapped_key: string }, key: Buffer, aad: string): Buffer {
  const wrapped = Buffer.from(copy.wrapped_key, "base64");
  const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(copy.nonce, "base64"));
  decipher.setAAD(Buffer.from(aad));
  decipher.setAuthTag(wrapped.subarray(-16));
  return Buffer.concat([decipher.update(wrapped.subarray(0, -16)), decipher.final()]);
}
