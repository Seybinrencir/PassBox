import { fromBase64, toBase64, utf8, type Bytes } from "./encoding";
import { CryptoError } from "./error";
import { randomBytes, type DerivedKeys } from "./primitives";
import { kdfParamsSchema, type KdfParams } from "./schema";

/** Kullanıcının salt'ı ve KDF ayarı, API'deki adlarıyla. */
export interface KdfSettings {
  kdf_salt: string;
  kdf_params: KdfParams;
}

export interface KdfRequest {
  password: Bytes;
  salt: Bytes;
  params: KdfParams;
}

/** Türetme başarısızsa null. */
export type KdfResponse = DerivedKeys | null;

const saltLength = 16;

/** Yeni bir Master Password seçilince kullanılacak ayar. */
export function newKdfSettings(): KdfSettings {
  return {
    kdf_salt: toBase64(randomBytes(saltLength)),
    kdf_params: { algorithm: "argon2id", memory_kib: 64 * 1024, iterations: 3, parallelism: 4 },
  };
}

/** Master Password'den giriş anahtarını ve KEK'i türetir. */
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
 * Argon2id saniyeler sürebilir, ayrı bir Worker'da sayfayı dondurmaz. Worker her türetmeden sonra
 * kapatılır; Argon2id'nin belleği ve oradaki parola kalıntıları da onunla birlikte bırakılır.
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
