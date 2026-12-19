# Mimari

Sunucuda altı container çalışır ve dışarıya yalnızca Nginx açılır. Şifreleme tarayıcıda yapılır; anahtarların nasıl türetildiği [security.md](security.md) dosyasındadır.

## Servisler ve ağlar

| Servis | Görevi | Ağlar | İnternete çıkar mı |
| --- | --- | --- | --- |
| `nginx` | Arayüz dosyaları, `/api/` yönlendirmesi, TLS sertifikası, güvenlik başlıkları | `public`, `app` | Evet, yalnızca ACME için |
| `web` | Django ve Gunicorn: oturum, yetki, API; açılışta migration | `app`, `data` | Hayır |
| `worker` | Celery: e-posta, yedek, temizlik | `public`, `data` | Evet, SMTP ve yedek deposu için |
| `beat` | Celery Beat: zamanlanmış görevler | `data` | Hayır |
| `db` | PostgreSQL: hesaplar ve şifreli kayıtlar | `data` | Hayır |
| `redis` | Görev kuyruğu ve cache | `data` | Hayır |

`app` ve `data` ağları `internal` tanımlıdır, bu yüzden oradaki servisler ne dışarıdan erişilebilir ne de dışarı çıkabilir.

Redis diske yazmaz. Kasa verisi yalnızca PostgreSQL'dedir; Redis silinirse en çok bekleyen e-postalar kaybolur.

## Adres ve sertifika

`PASSBOX_DOMAIN` bir alan adı ya da sunucunun herkese açık IPv4 adresidir. Let's Encrypt sertifikasını Nginx'in ACME modülü alır ve yeniler. ACME durumu `acme` volume'ünde durur; silinirse her başlatma yeni sertifika ister ve Let's Encrypt sınırına takılabilir.

IP adresiyle kurulumda iki şey değişir, ikisini de `nginx/entrypoint.d/18-passbox.envsh` ayarlar:

- Let's Encrypt, IP adresine yalnızca `shortlived` profiliyle ve 160 saatliğine sertifika verir. Modül onu Let's Encrypt'in önerdiği zamanda, öneri yoksa ömrünün yarısında yeniler. Doğrulama 80 portundan geldiği için bu port hep açık kalmalıdır.
- Tarayıcı bir IP'ye bağlanırken TLS'te ad bildirmez (SNI yoktur). Bu bağlantıyı PassBox karşılar. Alan adıyla kurulumda ise reddeder, böylece sunucunun IP'sini tarayan biri alan adını öğrenemez.

## Kurulum biçimleri

- **Doğrudan:** `docker-compose.yml`. Nginx 80 ve 443'ü dinler.
- **Kendi HTTPS portunda:** 80 ve 443'ü başka bir web sunucusu kullanıyorsa `PASSBOX_HTTPS_PORT` ile başka bir port seçilir ve HTTPS'i yine PassBox sağlar. Let's Encrypt yalnızca 80'e geldiği için öteki sunucu, PassBox'un adresine 80'den gelen istekleri PassBox'a iletir. Bu isteklerde gizli bir şey yoktur: ya sertifika doğrulaması ya da HTTPS'e yönlendirmedir.
- **Başka bir proxy'nin arkasında:** `docker-compose.proxy.yml` eklenir. Nginx yalnızca `127.0.0.1:8080`'i dinler, TLS'i dıştaki proxy sonlandırır. Dıştaki proxy `X-Forwarded-For` başlığına istemcinin adresini yazar; PassBox yalnızca bu başlıktaki son adrese güvenir.

Öteki web sunucusu bir container'sa son iki biçime `docker-compose.proxy-network.yml` eklenir. Nginx, `passbox-proxy` ağına `passbox` adıyla katılır. Ağı öteki projenin Compose dosyası oluşturur, böylece o proje PassBox olmadan da açılabilir. Ağda yalnızca iki web sunucusu bulunur: proxy arkasındaki kurulumda aralarındaki trafik şifresizdir ve aynı ağdaki bir container onu ele geçirebilir.

Nginx, Django'ya `Host` başlığını portuyla birlikte iletir. Django, isteğin PassBox'un kendi sayfasından geldiğini bu değeri tarayıcının `Origin` başlığıyla karşılaştırarak anlar; port eksik olsaydı 443 dışındaki kurulumda veri değiştiren her istek reddedilirdi.

Nginx, API'ye `web` yerine `passbox-web` adıyla bağlanır. `web` yaygın bir addır; Nginx'in katıldığı ağda başka bir projenin `web` servisi varsa istekler ona gidebilirdi.

PassBox yalnızca HTTPS ile kullanılabilir. Tarayıcılar Web Crypto'yu güvenli olmayan bağlantıda kapatır.

## Veri modeli

On üç tablo beş Django uygulamasına dağılır. Kayıt adı, türü ve klasörü hiçbir sütunda açık durmaz; kasa içeriği yalnızca `VaultItem.ciphertext` alanındadır.

| Uygulama | Model | Başlıca alanlar | Not |
| --- | --- | --- | --- |
| accounts | `User` | id (UUID), email, password, kdf_salt, kdf_params, email_verified_at, is_staff, is_active | `password`, giriş anahtarının Argon2id hash'idir; `is_staff` yöneticiyi gösterir |
| accounts | `Invite` | email, token_hash, is_admin, created_by, expires_at, used_at | Tek kullanımlık, 72 saat geçerli |
| accounts | `EmailCode` | user, purpose, code_hash, attempts, expires_at | E-posta doğrulama ve kurtarma |
| security | `UserSession` | user, session_key, user_agent, ip, last_seen_at | Oturum ve cihaz listesi |
| security | `TotpDevice` | user, secret_encrypted, last_used_step, confirmed_at | Gizli anahtar, sunucunun kendi anahtarıyla şifreli |
| security | `BackupCode` | user, code_hash, used_at | 2FA için 10 yedek kod |
| security | `RecoveryKit` | user, auth_key_hash, created_at | Recovery Key doğrulaması |
| vault | `Vault` | id (UUID), owner, created_at | Kullanıcı başına bir kasa; kimliği tarayıcı üretir |
| vault | `VaultKey` | vault, kind, wrapped_key, nonce, version | Kasa başına iki satır: `master` ve `recovery` |
| vault | `VaultItem` | id (UUID), vault, ciphertext, nonce, version, revision, updated_at | Klasörler de burada şifreli kayıttır |
| audit | `AuditLog` | user, event, target_id, ip, user_agent, created_at | İçerik yazılmaz, 180 gün sonra silinir |
| instance | `InstanceSettings` | registration_mode, require_2fa | Tek satır |
| instance | `BackupRun` | started_at, finished_at, status, size_bytes | Panelde son yedeğin durumu |

- `revision` her değişiklikte bir artar ve iki cihazın birbirinin değişikliğini ezmesini önler.
- `version` şifreleme biçimini tutar; algoritma değişirse eski kayıtlar okunmaya devam eder.
- Aşama 1'de yalnızca `User` tablosu vardır ve `kdf_*` ile `email_verified_at` alanları kayıt akışıyla birlikte eklenir. Diğer tablolar kendi aşamalarında gelir.

## Kayıt türleri

Kaydın tamamı, türü ve adı dahil, tek bir JSON olarak tarayıcıda şifrelenir. Klasör ve favori bilgisi de bu JSON'un içindedir.

| Tür | Alanlar | Ek işlev |
| --- | --- | --- |
| Giriş bilgisi | Ad, site adresi, kullanıcı adı, parola, not | Parola üretici |
| API anahtarı | Ad, servis, anahtar, gizli anahtar, ortam (test veya canlı), bitiş tarihi, not | Süresi yaklaşan anahtarı listede işaretleme |
| SSH | Ad, sunucu, port, kullanıcı, parola veya özel anahtar, anahtar parolası, not | Hazır `ssh` komutunu kopyalama |
| Veritabanı | Ad, veritabanı türü, sunucu, port, veritabanı adı, kullanıcı, parola, not | Bağlantı adresini kopyalama |
| Güvenli not | Ad, metin | Diğer türlere uymayan gizli bilgiler |

## API

Bütün endpoint'ler `/api/v1/` altındadır. `auth/` ile `health/` dışındakiler açık oturum ister. Başkasına ait bir kimlik her zaman 404 döner.

| Alan | Endpoint | Metot | Görevi |
| --- | --- | --- | --- |
| Giriş | `auth/csrf/` | GET | CSRF cookie'sini verir |
| Giriş | `auth/prelogin/` | POST | Salt ve KDF ayarlarını verir |
| Giriş | `auth/register/` | POST | Davetle ya da açık kayıtla hesap oluşturur |
| Giriş | `auth/verify-email/` | POST | E-posta kodunu doğrular |
| Giriş | `auth/login/` | POST | Giriş anahtarını doğrular |
| Giriş | `auth/2fa/` | POST | TOTP kodunu ya da yedek kodu doğrular |
| Giriş | `auth/logout/` | POST | Oturumu kapatır |
| Giriş | `auth/recovery/start/` | POST | Kurtarma kodunu e-postayla yollar |
| Giriş | `auth/recovery/verify/` | POST | Kodu ve Recovery Key'i doğrular, VEK'in kurtarma kopyasını verir |
| Giriş | `auth/recovery/complete/` | POST | Yeni parola değerlerini ve yeni Recovery Key'i yazar |
| Hesap | `account/` | GET | Profil ve KDF ayarları |
| Hesap | `account/password/` | POST | Master Password değiştirir |
| Hesap | `account/recovery-key/` | POST | Recovery Key'i yeniler |
| Hesap | `account/2fa/` | POST, DELETE | 2FA kurulumunu başlatır ya da kapatır |
| Hesap | `account/2fa/confirm/` | POST | İlk kodu doğrular, yedek kodları verir |
| Hesap | `account/sessions/` | GET, DELETE | Oturumları listeler ya da diğerlerini kapatır |
| Hesap | `account/sessions/{id}/` | DELETE | Tek bir oturumu kapatır |
| Hesap | `account/audit/` | GET | Kullanıcının güvenlik geçmişi |
| Kasa | `vaults/` | GET | Kasayı ve şifreli VEK'i verir |
| Kasa | `vaults/{id}/items/` | GET, POST | Şifreli kayıtları sayfalı listeler ya da ekler |
| Kasa | `vaults/{id}/items/{item_id}/` | PUT, DELETE | Kaydı değiştirir ya da siler; sürüm uyuşmazsa 409 |
| Yönetim | `admin/users/` | GET | Kullanıcıları listeler |
| Yönetim | `admin/users/{id}/` | PATCH, DELETE | Hesabı kapatır, yetki verir ya da siler |
| Yönetim | `admin/users/{id}/2fa/` | DELETE | Kullanıcının 2FA'sını sıfırlar |
| Yönetim | `admin/invites/` | GET, POST | Davetleri listeler ya da oluşturur |
| Yönetim | `admin/invites/{id}/` | DELETE | Daveti iptal eder |
| Yönetim | `admin/settings/` | GET, PATCH | Kayıt modu ve 2FA zorunluluğu |
| Yönetim | `admin/health/` | GET | Servislerin ve son yedeğin durumu |
| Yönetim | `admin/test-email/` | POST | Test e-postası yollar |
| Sistem | `health/` | GET | Docker healthcheck ve dış izleme |

- Veri değiştiren her istek CSRF token'ı taşır.
- Yönetim yanıtlarında şifreli veri, sarılmış anahtar veya KDF alanı bulunmaz.
- İstek gövdesi en fazla 128 KB olabilir; sınırı Nginx uygular.
- Bir kullanıcı en çok 5.000 kayıt ve kayıt başına 64 KB saklayabilir. Toplam yüzlerce megabayta çıkabildiği için liste sayfalıdır.
