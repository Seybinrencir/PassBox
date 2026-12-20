import { fromBase64, isUuid, toBase64 } from "./encoding";
import { CryptoError } from "./error";
import {
  aesGcm,
  formatVersion,
  nonceLength,
  randomBytes,
  type Kek,
  type KeyKind,
} from "./primitives";

/** VEK'in sunucuda duran şifreli kopyası, API'deki adlarıyla. */
export interface VaultKeyCopy {
  kind: KeyKind;
  version: number;
  nonce: string;
  wrapped_key: string;
}

/** Kilidi açık kasa. `key` dışa aktarılamaz: JavaScript onu kullanır ama baytlarını okuyamaz. */
export interface UnlockedVault {
  id: string;
  key: CryptoKey;
}

const wrappedKeyLength = 48;

/** Yeni bir kasa ve anahtarının iki şifreli kopyası. Kayıtta bir kez çağrılır. */
export async function createVault(
  master: Kek,
  recovery: Kek,
): Promise<{ vault: UnlockedVault; copies: [VaultKeyCopy, VaultKeyCopy] }> {
  const id = crypto.randomUUID();
  const key = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, true, [
    "encrypt",
    "decrypt",
  ]);
  const copies = await Promise.all([wrap(id, key, master), wrap(id, key, recovery)]);
  return { vault: await openVault(id, copies[0], master), copies };
}

/** Kasanın kilidini açar. Parola ya da Recovery Key yanlışsa `decrypt` hatası verir. */
export async function openVault(
  vaultId: string,
  copy: VaultKeyCopy,
  kek: Kek,
): Promise<UnlockedVault> {
  return { id: vaultId, key: await unwrap(vaultId, copy, kek, false) };
}

/** Parola ya da Recovery Key değişince VEK'in yeni anahtarla şifreli kopyasını verir. */
export async function rewrapVaultKey(
  vaultId: string,
  copy: VaultKeyCopy,
  from: Kek,
  to: Kek,
): Promise<VaultKeyCopy> {
  return wrap(vaultId, await unwrap(vaultId, copy, from, true), to);
}

function aad(vaultId: string, kind: KeyKind): string {
  return `passbox/vault-key/v1/${vaultId}/${kind}`;
}

async function wrap(vaultId: string, vaultKey: CryptoKey, kek: Kek): Promise<VaultKeyCopy> {
  const nonce = randomBytes(nonceLength);
  const algorithm = aesGcm(nonce, aad(vaultId, kek.kind));
  const wrapped = await crypto.subtle.wrapKey("raw", vaultKey, kek.key, algorithm);
  return {
    kind: kek.kind,
    version: formatVersion,
    nonce: toBase64(nonce),
    wrapped_key: toBase64(new Uint8Array(wrapped)),
  };
}

async function unwrap(
  vaultId: string,
  copy: VaultKeyCopy,
  kek: Kek,
  extractable: boolean,
): Promise<CryptoKey> {
  if (copy.version !== formatVersion) throw new CryptoError("version");
  if (!isUuid(vaultId)) throw new CryptoError("format");
  const wrapped = fromBase64(copy.wrapped_key, wrappedKeyLength);
  // Tür sunucunun dediğinden değil, eldeki anahtardan alınır.
  const algorithm = aesGcm(fromBase64(copy.nonce, nonceLength), aad(vaultId, kek.kind));
  const usages: KeyUsage[] = ["encrypt", "decrypt"];
  try {
    return await crypto.subtle.unwrapKey(
      "raw",
      wrapped,
      kek.key,
      algorithm,
      "AES-GCM",
      extractable,
      usages,
    );
  } catch {
    throw new CryptoError("decrypt");
  }
}
