export type CryptoErrorCode =
  /** The KDF settings from the server are not accepted. */
  | "kdf_settings"
  /** Argon2id could not run: out of memory, or a server update has removed the Worker file. */
  | "kdf_failed"
  /** The data has a version this interface does not know. Reloading the page brings the new one. */
  | "version"
  /** The data does not follow the format in docs/crypto.md. */
  | "format"
  /** The password is wrong or the data was modified; GCM cannot tell the two apart. */
  | "decrypt"
  /** The item is over the 64 KB limit. */
  | "item_too_large"
  | "recovery_key_length"
  | "recovery_key_character"
  | "recovery_key_typo";

/**
 * The interface picks the text by the code. The original error is not attached as `cause`:
 * JSON.parse and Zod errors can contain a part of the decrypted item.
 */
export class CryptoError extends Error {
  readonly code: CryptoErrorCode;

  constructor(code: CryptoErrorCode) {
    super(code);
    this.name = "CryptoError";
    this.code = code;
  }
}
