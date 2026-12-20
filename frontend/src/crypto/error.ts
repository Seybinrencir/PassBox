export type CryptoErrorCode =
  /** Sunucunun verdiği KDF ayarı ya da salt kabul edilmiyor. */
  | "kdf_settings"
  /** Argon2id çalışamadı: bellek yetmedi ya da sunucu güncellendi ve Worker dosyası artık yok. */
  | "kdf_failed"
  /** Veri bu arayüzün tanımadığı bir sürümde. Sayfayı yenilemek yeni arayüzü getirir. */
  | "version"
  /** Veri docs/crypto.md'deki biçime uymuyor. */
  | "format"
  /** Parola yanlış ya da veri değişmiş; GCM ikisini ayırt edemez. */
  | "decrypt"
  /** Kayıt 64 KB sınırını aşıyor. */
  | "item_too_large"
  | "recovery_key_length"
  | "recovery_key_character"
  | "recovery_key_typo";

/**
 * Arayüz metni koda göre seçer. Asıl hata `cause` olarak eklenmez: JSON.parse ve Zod hataları
 * çözülmüş kaydın bir parçasını içerebilir.
 */
export class CryptoError extends Error {
  readonly code: CryptoErrorCode;

  constructor(code: CryptoErrorCode) {
    super(code);
    this.name = "CryptoError";
    this.code = code;
  }
}
