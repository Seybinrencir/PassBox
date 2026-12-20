import { fromBase64, toBase64, utf8, type Bytes } from "./encoding";
import { CryptoError } from "./error";
import { randomBytes, type DerivedKeys } from "./primitives";
import { kdfParamsSchema, type KdfParams } from "./schema";

/** The salt and the KDF settings of a user, with the names from the API. */
export interface KdfSettings {
  kdf_salt: string;
  kdf_params: KdfParams;
}

export interface KdfRequest {
  password: Bytes;
  salt: Bytes;
  params: KdfParams;
}

/** null if the derivation failed. */
export type KdfResponse = DerivedKeys | null;

const saltLength = 16;

/** The settings for a newly chosen Master Password. */
export function newKdfSettings(): KdfSettings {
  return {
    kdf_salt: toBase64(randomBytes(saltLength)),
    kdf_params: { algorithm: "argon2id", memory_kib: 64 * 1024, iterations: 3, parallelism: 4 },
  };
}

/** Derives the login key and the KEK from the Master Password. */
export async function deriveMasterKeys(
  password: string,
  settings: KdfSettings,
): Promise<DerivedKeys> {
  const params = kdfParamsSchema.safeParse(settings.kdf_params);
  if (!params.success) throw new CryptoError("kdf_settings");
  const salt = fromBase64(settings.kdf_salt, saltLength);
  const keys = await runInWorker({
    password: utf8(password.normalize("NFKC")),
    salt,
    params: params.data,
  });
  if (!keys) throw new CryptoError("kdf_failed");
  return keys;
}

/**
 * Argon2id can take seconds, and in a separate Worker it does not freeze the page. The Worker is
 * closed after every derivation, which also releases Argon2id's memory and the traces of the
 * password in it.
 */
async function runInWorker(request: KdfRequest): Promise<KdfResponse> {
  const worker = new Worker(new URL("./kdf.worker.ts", import.meta.url), { type: "module" });
  try {
    return await new Promise((resolve) => {
      worker.onmessage = ({ data }: MessageEvent<KdfResponse>) => {
        resolve(data);
      };
      const fail = () => {
        resolve(null);
      };
      worker.onerror = fail;
      worker.onmessageerror = fail;
      worker.postMessage(request, [request.password.buffer]);
    });
  } finally {
    worker.terminate();
  }
}
