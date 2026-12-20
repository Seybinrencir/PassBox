# PassBox geliştirme planı ve çalışma kuralları

Bu dosya projenin tek planıdır; depoda çalışan herkes ve her kod ajanı için geçerlidir. Bir karar değişirse önce bu dosya güncellenir, sonra kod yazılır.

## Durum

**Aşama 2 (Şifreleme motoru) 2026-12-20'de başladı.** Proje sahibi veri biçimini ([docs/crypto.md](docs/crypto.md)) aynı gün onayladı. Modül yazıldı, bitiş testleri yerelde geçiyor. Kalanlar: Argon2id süresinin gerçek bir telefonda ölçümü ve GitHub Actions.

Aşama 1 (Altyapı) 2026-12-19'da kapandı. Bitiş testleri yerelde ve GitHub Actions'ta `scripts/smoke_test.py` ile, gerçek sunucuda elle denetlendi. Proje sahibi 2026-12-20'de sunucudaki servislerin hepsinin `healthy` olduğunu bildirdi.

Bir aşama, bitiş testlerinin hepsi geçince biter. Proje sahibi onaylamadan sonraki aşamaya geçilmez.

| Aşama | Sonuç | Durum |
| --- | --- | --- |
| 1. Altyapı | Boş uygulama sunucuda HTTPS ile açılır | Bitti (2026-12-19) |
| 2. Şifreleme motoru | Anahtar türetme, kayıt şifreleme ve kurtarma testlerden geçer | Sürüyor |
| 3. Hesap ve oturum | Kullanıcı davetle kaydolur, giriş yapar, kasasını açar | Başlamadı |
| 4. Kasa | Beş kayıt türü eklenir, düzenlenir, aranır | Başlamadı |
| 5. Hesap güvenliği | 2FA, parola değiştirme, kurtarma ve oturum yönetimi çalışır | Başlamadı |
| 6. Yönetim paneli | Yönetici kullanıcıları, davetleri ve sistem durumunu yönetir | Başlamadı |
| 7. Yayın | Yedekleme, sertleştirme, belgeler ve güvenlik testleri tamamlanır | Başlamadı |

Şifreleme motoru hesap sisteminden önce gelir, çünkü kayıt ve giriş de Master Password'den türetilen anahtarları kullanır.

## Özet

PassBox, herkesin kendi sunucusuna Docker Compose ile kurduğu, çok kullanıcılı bir parola yöneticisidir. Kayıtlar tarayıcıda şifrelenir, sunucu yalnızca şifreli veriyi saklar.

| Konu | Karar | Ne anlama geliyor |
| --- | --- | --- |
| Dağıtım | Yalnızca self-hosted | Her kurulumun veritabanı, kullanıcıları ve yöneticisi ayrıdır |
| Adres | Alan adı şart değil | PassBox sunucunun IP adresiyle de kurulur |
| Parola | Tek Master Password, Bitwarden'daki gibi | Sunucuya parola yerine ondan türetilen bir giriş anahtarı gider. Unutulan parola e-postayla sıfırlanamaz, yalnızca Recovery Key kurtarır |
| Oturum | Django oturumu ve HttpOnly cookie | JavaScript oturum bilgisini okuyamaz, sunucu istediği oturumu hemen kapatabilir |
| Kayıt türleri | Giriş bilgisi, API anahtarı, SSH, veritabanı, güvenli not | Beşi de ilk sürümde herkese açıktır |
| Lisans | AGPL-3.0 | PassBox'u değiştirip başkalarına sunan kişi de kodunu açar |
| E-posta | İsteğe bağlı | Ayarlanmazsa davet linkini yönetici iletir, adres doğrulanmaz, kurtarma yalnızca Recovery Key ile yapılır ve uyarılar yalnızca uygulamada görünür. Herkese açık kayıt e-posta olmadan açılamaz |
| Arayüz dili | Türkçe ve İngilizce | Metinler Aşama 1'den itibaren çeviri dosyalarındadır |

## Değişmez güvenlik kuralları

Bunlardan birini bozan değişiklik, bütün testleri geçse bile kabul edilmez.

1. Master Password, ana anahtar, KEK, Recovery Key ve VEK'in açık hali tarayıcıdan çıkmaz. Sunucuya yalnızca bunlardan türetilen giriş ve kurtarma doğrulama anahtarları gider.
2. Web Crypto'yu ve hash-wasm'ı yalnızca `frontend/src/crypto` çağırır.
3. Her şifreleme 12 baytlık yeni bir rastgele nonce kullanır.
4. Şifreli veri ait olduğu yere bağlanır (AAD). Kayıtlar kasa kimliği, kayıt kimliği, `version` ve `revision` ile; VEK kopyaları kasa kimliği, tür ve `version` ile bağlanır. Sunucu bir kaydı başkasının yerine koyarsa tarayıcı açmayı reddeder.
5. Master Password, Argon2id'den önce NFKC'ye çevrilir. Kırpılmaz, harf boyutu değiştirilmez.
6. Tarayıcı, 19 MiB ve 2 turun altındaki KDF ayarını reddeder. Bu değer OWASP'ın alt sınırlarından biridir.
7. Anahtarlar `localStorage`, `sessionStorage` veya IndexedDB'ye yazılmaz.
8. Üçüncü taraf script, analitik, CDN veya dış font kullanılmaz. CSP gevşetilmez.
9. Django'nun hazır admin paneli, `createsuperuser` ve `changepassword` kullanılmaz; üçü de parolayı düz haliyle sunucuya verir.
10. Başkasına ait bir kimlik her metotta 404 döner. Her yeni endpoint izolasyon testine eklenir.
11. Bir e-postanın kayıtlı olup olmadığı yanıttan, hata kodundan veya süreden anlaşılmaz.
12. Loglara, hata mesajlarına ve Celery görev argümanlarına parola, kod, token, anahtar veya istek gövdesi yazılmaz. Davet token'ı adresin `#` kısmında taşınır, böylece sunucu günlüklerine düşmez.
13. Gizli değerler yalnızca `secrets/` dosyalarından okunur. `.env` içine ve depoya yazılmaz.
14. E-posta ve anahtar metinlerinde yerele bağlı harf dönüşümü (`toLocaleLowerCase`, `toLocaleUpperCase`) kullanılmaz; Türkçe i/İ/ı/I sonucu bozar.

## Mimari

Sunucuda altı container çalışır ve dışarıya yalnızca Nginx açılır. PostgreSQL ve Redis internete kapalı bir ağdadır. İnternete çıkabilen tek arka plan servisi worker'dır, çünkü e-postayı ve yedeği o yollar.

```
Tarayıcı (React arayüzü ve şifreleme modülü; parola ile VEK'in açık hali burada kalır)
   │ HTTPS, kayıtlar şifreli gider
   ▼
 nginx ──/api/──► web ──► db (PostgreSQL)
                   │
                   └────► redis ◄── beat
                            │
                            ▼
                          worker ──► SMTP sunucusu, harici yedek deposu
```

| Servis | Görevi | Ağlar | İnternete çıkar mı |
| --- | --- | --- | --- |
| `nginx` | Arayüz dosyaları, `/api/` yönlendirmesi, sertifika, güvenlik başlıkları, istek sınırı | `public`, `app` | Evet, Let's Encrypt için |
| `web` | Django ve Gunicorn: oturum, yetki, API; açılışta migration | `app`, `data` | Hayır |
| `worker` | Celery: e-posta, yedek, temizlik | `public`, `data` | Evet, SMTP ve yedek deposu için |
| `beat` | Celery Beat: zamanlanmış görevler | `data` | Hayır |
| `db` | PostgreSQL: hesaplar ve şifreli kayıtlar | `data` | Hayır |
| `redis` | Görev kuyruğu ve cache; diske yazmaz | `data` | Hayır |

`app` ve `data` ağları `internal` tanımlıdır.

### Adres ve HTTPS

PassBox yalnızca HTTPS ile kullanılabilir, çünkü tarayıcılar Web Crypto'yu güvenli olmayan bağlantıda kapatır. `.env` içindeki `PASSBOX_TLS` sertifikanın nereden geleceğini seçer:

| Değer | Ne zaman | Koşul |
| --- | --- | --- |
| `own` | IP adresi, ev ağı, 80 ve 443'ü dolu sunucu | Yok. PassBox kendi sertifika otoritesini (CA) üretir. CA cihaza eklenene kadar tarayıcı uyarı gösterir |
| `letsencrypt` | Alan adı ya da herkese açık IP | 80 portundan gelen istekler PassBox'a ulaşmalı |
| `proxy` | HTTPS'i başka bir proxy sağlıyor | `docker-compose.proxy.yml` ile seçilir, PassBox yalnızca `127.0.0.1:8080`'i dinler |

- `own` kipindeki CA yalnızca PassBox'un adresi için geçerlidir (name constraints). Windows, Chromium ve Firefox, CA'nın anahtarı çalınsa bile onunla başka bir site için imzalanan sertifikayı reddeder; kısıtsız bir CA ile karşılaştırılarak denendi. Telefonlarda henüz denenmedi.
- Let's Encrypt IP adreslerine yalnızca `shortlived` profiliyle, altı günlük sertifika verir. Nginx'in ACME modülü onu kendisi yeniler.
- Sertifikalar ve ACME hesabı `certificates` volume'ünde durur. Silinirse Let's Encrypt sınırına takılınabilir, `own` kipinde de CA'nın cihazlara yeniden eklenmesi gerekir.

## Teknolojiler

| Katman | Seçim | Not |
| --- | --- | --- |
| Backend | Python 3.14, Django 5.2 LTS, DRF 3.18, Gunicorn 27 | Nisan 2028'e kadar güvenlik güncellemesi alır; 6.2 LTS çıkınca ona geçilir |
| Veri | PostgreSQL 17, psycopg 3.3, Redis 7.4 | Kasa verisi yalnızca PostgreSQL'de durur |
| Arka plan | Celery 5.7, Celery Beat | E-posta, günlük yedek, süresi dolan kayıtların temizliği |
| Backend güvenliği | argon2-cffi 25.1, django-axes 9.1, pyotp 2.12, cryptography 51 | Hash, giriş kilidi, TOTP, 2FA anahtarını şifreleme |
| Arayüz | React 19.3, TypeScript 6.0, Vite 8.4, Tailwind CSS 4.3, React Router 8.5 | TypeScript 7'ye geçilmez, typescript-eslint onu henüz desteklemiyor. Node 26 yalnızca derlemede kullanılır |
| Tarayıcıda şifreleme | Web Crypto, hash-wasm 4.13 | AES-GCM ve HKDF tarayıcıdan, Argon2id hash-wasm'dan gelir |
| Tarayıcıda doğrulama | Zod 4.6, zxcvbn-ts 4.3 | Kayıt şemaları ve parola gücü |
| Proxy | Nginx 1.30 ve resmi ACME modülü | Ayrı certbot gerekmez |
| Test | pytest, Vitest 5.1, Playwright 1.66 | Backend, şifreleme modülü, uçtan uca akışlar |
| Paket ve derleme | uv, npm, Docker Compose, GitHub Actions | Kilit dosyaları repoda durur |

Bir paket ilk kullanıldığı aşamada eklenir, önceden eklenmez. npm kurulum betikleri kapalıdır (`frontend/.npmrc`).

### Klasör yapısı

```
PassBox/
├── backend/
│   ├── config/settings/        base, dev, prod
│   ├── apps/                   accounts, security, vault, audit, instance
│   ├── tests/
│   └── pyproject.toml
├── frontend/
│   ├── src/crypto/             Web Crypto yalnızca burada çağrılır
│   ├── src/features/           auth, vault, security, admin
│   ├── src/i18n/               tr.json, en.json
│   ├── src/api/
│   └── e2e/
├── nginx/
├── scripts/                    setup.sh, smoke_test.py, backup.sh, restore.sh
├── docs/                       architecture, security, crypto, installation
├── docker-compose.yml
├── docker-compose.dev.yml
├── docker-compose.proxy.yml
└── docker-compose.test.yml
```

## Güvenlik modeli

Aynı paroladan iki ayrı anahtar türetilir: biri giriş için sunucuya gider, diğeri kasayı açar ve tarayıcıda kalır.

### Anahtarlar

| Anahtar | Nasıl oluşur | Nerede durur |
| --- | --- | --- |
| Master Password | Kullanıcı seçer, en az 12 karakter | Yalnızca kullanıcıda |
| Ana anahtar | Argon2id: 64 MiB, 3 tur, paralellik 4, 16 bayt rastgele salt | Kilit açılırken tarayıcı belleğinde, iş bitince silinir |
| Giriş anahtarı | Ana anahtardan HKDF-SHA256, etiket `passbox/master/auth/v1` | Sunucuya gider, veritabanında yalnızca Argon2id hash'i kalır |
| KEK | Ana anahtardan HKDF-SHA256, etiket `passbox/master/kek/v1` | Kilit açılırken tarayıcı belleğinde, iş bitince silinir |
| VEK (kasa anahtarı) | 32 rastgele bayt | Açık hali kilit açıkken tarayıcı belleğinde, iki şifreli kopyası sunucuda |
| Recovery Key | 32 rastgele bayt, kayıtta bir kez gösterilir | Yalnızca kullanıcıda |
| Kurtarma doğrulama anahtarı | Recovery Key'den HKDF-SHA256, etiket `passbox/recovery/auth/v1` | Sunucuya gider, veritabanında yalnızca hash'i kalır |
| Kurtarma KEK'i | Recovery Key'den HKDF-SHA256, etiket `passbox/recovery/kek/v1` | Kurtarma sırasında tarayıcı belleğinde |

Argon2id ayarı, RFC 9106'nın belleği sınırlı ortamlar için önerdiği seçenektir. Web Crypto'da Argon2id yoktur; hash-wasm ile bir Web Worker'da çalışır.

### Kayıt

1. Kullanıcı davet linkini açar, Master Password'ünü seçer.
2. Tarayıcı kasa kimliğini, salt'ı, VEK'i ve Recovery Key'i üretir, öteki anahtarları türetir. VEK kopyaları kasa kimliğine bağlandığı için kimliği tarayıcı üretir.
3. Recovery Key ekranda bir kez gösterilir. Kullanıcı kaydettiğini onaylamadan ilerleyemez.
4. Sunucuya giriş anahtarı, kurtarma doğrulama anahtarı, salt, KDF ayarları ve VEK'in iki şifreli kopyası gider.

Zaten kayıtlı bir e-postayla yapılan deneme aynı yanıtı alır. Durum yalnızca o adrese giden e-postada yazar. E-posta ayarlı değilse kayıt yalnızca davetle yapılır ve yönetici kayıtlı bir adrese davet oluşturamaz.

### Giriş ve kilit açma

1. Tarayıcı e-postayı yollar, salt'ı ve KDF ayarlarını alır. Kayıtlı olmayan e-postaya da hep aynı sahte salt döner.
2. Tarayıcı giriş anahtarını türetip yollar. 2FA açıksa sunucu ardından kod ister.
3. Sunucu oturumu açar ve şifreli VEK'i ancak bundan sonra verir.
4. Tarayıcı VEK'i KEK ile açar, kayıtları bellekte çözer.
5. Sayfa yenilenince ya da 15 dakika işlem olmayınca VEK silinir. Oturum sürse de Master Password yeniden istenir.

### Master Password değiştirme

1. Tarayıcı eski parolayla VEK'i açar ve yeni paroladan türetilen KEK ile yeniden şifreler.
2. Sunucu eski giriş anahtarını doğrular, yeni değerleri tek veritabanı işleminde yazar.
3. Diğer bütün oturumlar kapanır. Kayıtlar yeniden şifrelenmez, Recovery Key geçerli kalır.

### Kurtarma

1. Kullanıcı Recovery Key'ini girer. E-posta ayarlıysa adresine gelen kod, 2FA açıksa onun kodu da istenir.
2. Sunucu doğrulama anahtarını onaylar ve VEK'in kurtarma kopyasını verir.
3. Kullanıcı yeni Master Password seçer ve yeni bir Recovery Key alır. Eski ikisi geçersiz olur, bütün oturumlar kapanır.

2FA cihazını ve yedek kodlarını birlikte kaybeden kullanıcının 2FA'sını yönetici sıfırlayabilir. İşlem kullanıcının güvenlik geçmişine yazılır, e-posta ayarlıysa ona haber de gider. Yönetici bununla kasayı açamaz; giriş için yine Master Password gerekir.

### Modelin sınırları

- Sunucuyu yöneten kişi arayüz kodunu değiştirip yeni girilen parolaları çalabilir. README bunu açıkça yazar, sürümler imzalanır.
- HTTPS'i PassBox yerine bir proxy sonlandırıyorsa, o proxy'yi yöneten kişi de aynı konumdadır.
- Sunucu e-postaları, kayıt sayısını, yaklaşık kayıt boyutlarını ve işlem saatlerini görür.
- Sunucu bir kaydı silebilir ya da eski içeriği eski `revision` değeriyle birlikte geri getirebilir; tarayıcı bunu fark etmez.
- Master Password ya da Recovery Key değişince VEK aynı kalır. Eskisini ve o günden kalma bir veritabanı kopyasını ele geçiren kişi, sonradan eklenenler dahil eline geçen her kaydı açar.
- Tarayıcılar HSTS'i IP adreslerine uygulamaz. IP ile kurulan PassBox hep `https://` ile açılmalıdır.
- Cookie'ler porta göre ayrılmaz. Aynı adresin başka bir portundaki HTTPS uygulaması PassBox'un oturum cookie'sini alabilir.
- JavaScript belleği kesin olarak temizlenemez. Anahtar baytları sıfırlanır, ama parola metninin kopyaları bir süre bellekte kalabilir.
- E-posta ayarlı değilse ve 2FA kapalıysa, Recovery Key'i ele geçiren kişi hesabı yalnızca onunla devralabilir ve kullanıcıya haber gitmez.
- Master Password ve Recovery Key birlikte kaybolursa kasa bir daha açılamaz.

## Kayıt türleri

Beş tür de her kullanıcıya açıktır; herkes "Yeni kayıt" menüsünden ihtiyacı olanı seçer. Kaydın tamamı, türü ve adı dahil, tek bir JSON olarak tarayıcıda şifrelenir. Klasör ve favori bilgisi de bu JSON'un içindedir, sunucu bunları görmez.

| Tür | Alanlar | Ek işlev |
| --- | --- | --- |
| Giriş bilgisi | Ad, site adresi, kullanıcı adı, parola, not | Parola üretici |
| API anahtarı | Ad, servis, anahtar, gizli anahtar, ortam (test veya canlı), bitiş tarihi, not | Süresi yaklaşan anahtarı listede işaretleme |
| SSH | Ad, sunucu, port, kullanıcı, parola veya özel anahtar, anahtar parolası, not | Hazır `ssh` komutunu kopyalama |
| Veritabanı | Ad, veritabanı türü, sunucu, port, veritabanı adı, kullanıcı, parola, not | Bağlantı adresini kopyalama |
| Güvenli not | Ad, metin | Diğer türlere uymayan gizli bilgiler |

## Veri modeli

On üç tablo beş Django uygulamasına dağılır. Kayıt adı, türü ve klasörü hiçbir sütunda açık durmaz; kasa içeriği yalnızca `VaultItem.ciphertext` alanındadır.

| Uygulama | Model | Başlıca alanlar | Not |
| --- | --- | --- | --- |
| accounts | `User` | id (UUID), email, password, kdf_salt, kdf_params, email_verified_at, is_staff, is_active | `password`, giriş anahtarının Argon2id hash'idir; `is_staff` yöneticiyi gösterir |
| accounts | `Invite` | email, token_hash, is_admin, created_by, expires_at, used_at | Tek kullanımlık, 72 saat geçerli |
| accounts | `EmailCode` | user, purpose, code_hash, attempts, expires_at | E-posta doğrulama ve kurtarma; yalnızca e-posta ayarlıysa |
| security | `UserSession` | user, session_key, user_agent, ip, last_seen_at | Oturum ve cihaz listesi |
| security | `TotpDevice` | user, secret_encrypted, last_used_step, confirmed_at | Gizli anahtar, sunucunun kendi anahtarıyla şifreli |
| security | `BackupCode` | user, code_hash, used_at | 2FA için 10 yedek kod |
| security | `RecoveryKit` | user, auth_key_hash, created_at | Recovery Key doğrulaması |
| vault | `Vault` | id (UUID), owner, created_at | İlk sürümde kullanıcı başına bir kasa; kimliği tarayıcı üretir |
| vault | `VaultKey` | vault, kind, wrapped_key, nonce, version | Kasa başına iki satır: `master` ve `recovery` |
| vault | `VaultItem` | id (UUID), vault, ciphertext, nonce, version, revision, updated_at | Klasörler de burada şifreli kayıttır |
| audit | `AuditLog` | user, event, target_id, ip, user_agent, created_at | İçerik yazılmaz, 180 gün sonra silinir |
| instance | `InstanceSettings` | registration_mode, require_2fa | Tek satır |
| instance | `BackupRun` | started_at, finished_at, status, size_bytes | Panelde son yedeğin durumu |

- `revision` her değişiklikte bir artar ve iki cihazın birbirinin değişikliğini ezmesini önler.
- `version` şifreleme biçimini tutar; algoritma değişirse eski kayıtlar okunmaya devam eder.
- Bir tablo ya da alan, onu kullanan aşamada eklenir. Aşama 1'de yalnızca `User` vardır.

## API

Bütün endpoint'ler `/api/v1/` altındadır. `auth/` ile `health/` dışındakiler açık oturum ister. Başkasına ait bir kimlik her zaman 404 döner, böylece kaydın var olduğu da anlaşılmaz.

| Alan | Endpoint | Metot | Görevi |
| --- | --- | --- | --- |
| Giriş | `auth/csrf/` | GET | CSRF cookie'sini verir |
| Giriş | `auth/prelogin/` | POST | Salt ve KDF ayarlarını verir |
| Giriş | `auth/register/` | POST | Davetle ya da açık kayıtla hesap oluşturur |
| Giriş | `auth/verify-email/` | POST | E-posta ayarlıysa adresi kodla doğrular |
| Giriş | `auth/login/` | POST | Giriş anahtarını doğrular |
| Giriş | `auth/2fa/` | POST | TOTP kodunu ya da yedek kodu doğrular |
| Giriş | `auth/logout/` | POST | Oturumu kapatır |
| Giriş | `auth/recovery/start/` | POST | E-posta ayarlıysa kurtarma kodunu yollar |
| Giriş | `auth/recovery/verify/` | POST | Recovery Key'i, e-posta ayarlıysa kodu da doğrular; VEK'in kurtarma kopyasını verir |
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

Veri değiştiren her istek CSRF token'ı taşır. Yönetim yanıtlarında şifreli veri, sarılmış anahtar veya KDF alanı bulunmaz. İstek gövdesi en fazla 128 KB olabilir.

## Aşamalar

### Aşama 1: Altyapı

Sonuç: boş uygulama sunucunun IP adresinde ya da alan adında HTTPS ile açılır.

- [x] Repo iskeleti; Python paketleri uv, arayüz paketleri npm kilit dosyasıyla sabit
- [x] Django ayarları `base`, `dev` ve `prod` olarak ayrı
- [x] İlk migration'dan önce, e-postayla giriş yapan özel `User` modeli
- [x] React, TypeScript, Vite ve Tailwind iskeleti; metinler baştan çeviri dosyalarında
- [x] Altı servis healthcheck'leriyle `docker-compose.yml` içinde; `public`, `app` ve `data` ağları ayrı
- [x] Nginx: derlenmiş arayüz, `/api/` yönlendirmesi, sertifika, baştan açık CSP ve güvenlik başlıkları
- [x] Üç HTTPS kipi: `own`, `letsencrypt`, `proxy`; sertifikalar kalıcı volume'de
- [x] Gizli değerler Docker secrets dosyalarından; `.env.example` ve tek komutluk `scripts/setup.sh`
- [x] GitHub Actions: ruff, pytest, tsc, ESLint, Vitest, imaj derleme ve yığın testi

Dosyalar: `docker-compose*.yml`, `nginx/`, `backend/config/settings/`, `backend/apps/accounts/models.py`, `frontend/vite.config.ts`, `scripts/`, `.github/workflows/ci.yml`

Bitiş testleri:

- [x] `docker compose up -d` sonrasında altı servis de `healthy` görünür.
- [x] PassBox dışarıya yalnızca 80 ve 443'ü (ya da `.env` içinde onların yerine seçilen portları) açar; 5432 ve 6379 kapalıdır.
- [x] Worker test e-postası yollar; `web`, `db` ve `redis` internete çıkamaz.
- [x] `/api/v1/health/` HTTPS üzerinden 200 döner.
- [x] Yukarıdakiler gerçek sunucuda da geçer. E-posta isteğe bağlı olduğu için test e-postası orada yollanmadı.

### Aşama 2: Şifreleme motoru

Sonuç: arayüzden bağımsız, testleri yazılmış bir `crypto` modülü.

- [x] Önce `docs/crypto.md`: bayt düzeyinde veri biçimi, etiketler, AAD, test vektörleri
- [x] Argon2id Web Worker içinde; KDF alt ve üst sınırları, NFKC
- [x] HKDF ile giriş anahtarı ve KEK ayrımı
- [x] VEK üretimi; KEK ve kurtarma anahtarıyla ayrı ayrı şifreleme
- [x] Kayıt şifreleme ve çözme; kasa, kayıt, `version` ve `revision` AAD olarak
- [x] Recovery Key: kolay okunan gruplar, yazım hatasını yakalayan denetim karakteri
- [x] Beş kayıt türü ve klasör için Zod şemaları
- [ ] Argon2id süresinin masaüstünde ve gerçek bir telefonda ölçümü; süreyi durum sayfası gösterir
- [x] Web Crypto'nun modül dışından çağrılmasını engelleyen ESLint kuralı

Dosyalar: `frontend/src/crypto/` altında `kdf.worker.ts`, `kdf.ts`, `keys.ts`, `items.ts`, `recovery.ts`, `schema.ts`, ortak `primitives.ts`, `encoding.ts`, `error.ts` ve testleri; `backend/tests/test_crypto_vectors.py`; `docs/crypto.md`

Bitiş testleri:

- [x] Argon2id sonucu argon2-cffi ile, HKDF sonucu RFC 5869 örnekleriyle aynıdır.
- [x] Yanlış parola, değiştirilmiş veri, başka kayda taşınmış veri ve zayıflatılmış KDF ayarı reddedilir.
- [x] Birleşik ve ayrık yazılmış aynı Türkçe parola aynı anahtarı verir.
- [x] Master Password değişince eski kayıtlar açılır; Recovery Key de kasayı açar.

### Aşama 3: Hesap ve oturum

Sonuç: kullanıcı davetle kaydolur, giriş yapar ve boş kasasının kilidini açar.

- [ ] `create_admin_invite` komutu ilk yöneticiye tek kullanımlık kayıt linki üretir; `createsuperuser` ve `changepassword` kapatılır
- [ ] Davet ve kayıt; kayıtta `Vault`, iki `VaultKey` ve `RecoveryKit` birlikte oluşur. E-posta ayarlıysa adres kodla doğrulanır
- [ ] `prelogin`, `login` ve `register` yanıtları e-posta kayıtlı olsa da olmasa da aynıdır
- [ ] Davet linki ve e-postalardaki linkler PassBox'un tam adresini taşır: alan adı ya da IP, 443 değilse portu da
- [ ] Oturum cookie'si `__Host-` önekli, Secure, HttpOnly ve SameSite=Strict; oturum 7 gün geçerli
- [ ] Giriş endpoint'lerinde `csrf_protect`, çünkü DRF oturumsuz isteklerde CSRF denetlemez
- [ ] django-axes: e-posta ve IP başına 5 hatada 15 dakika kilit; giriş endpoint'lerine Nginx'te de istek sınırı
- [ ] Gerçek istemci IP'si Nginx'ten; `proxy` kipinde yalnızca dıştaki proxy'nin eklediği son adrese güvenilir
- [ ] Sunucudaki Argon2 belleği 19 MiB; Django varsayılanı her girişte 100 MiB kullanır
- [ ] Master Password: en az 12 karakter ve yeterli zxcvbn puanı, Türkçe sözlük dahil. Sunucu parolayı görmediği için denetim yalnızca tarayıcıda yapılabilir
- [ ] Kayıt, giriş ve kilit ekranları; 15 dakika işlem yoksa kilit

Dosyalar: `backend/apps/accounts/`, `backend/apps/security/`, `backend/apps/vault/models.py`, `backend/apps/accounts/management/commands/create_admin_invite.py`, `frontend/src/features/auth/`, `frontend/e2e/auth.spec.ts`

Bitiş testleri:

- [ ] Playwright bütün ağ isteklerini kaydeder; hiçbirinde Master Password, KEK veya açık VEK bulunmaz.
- [ ] CSRF token'ı olmayan giriş isteği 403 döner.
- [ ] Beş hatalı denemeden sonra doğru parola da 15 dakika boyunca reddedilir.
- [ ] Kullanılmış veya süresi dolmuş davet linki çalışmaz.
- [ ] Kayıtlı bir e-postayla yapılan kayıt denemesi, yeni bir e-postadan ayırt edilemez.
- [ ] E-posta ayarlanmamış bir kurulumda davetle kayıt ve giriş çalışır.

### Aşama 4: Kasa

Sonuç: kullanıcı beş türde kayıt ekler, bulur, düzenler ve kopyalar.

- [ ] `VaultItem` modeli ve API'si; her sorgu kasa sahibine göre süzülür, liste sayfalıdır
- [ ] Kayıt kimliği tarayıcıda üretilir; `revision` uyuşmazsa 409
- [ ] Sınırlar: kayıt başına 64 KB, kullanıcı başına 5.000 kayıt
- [ ] Beş tür için form, liste ve ayrıntı ekranları; klasörler ve favoriler
- [ ] Arama, kilit açıldıktan sonra çözülen kayıtlar üzerinde tarayıcıda yapılır
- [ ] Parola üretici: uzunluk, karakter türleri, eşit dağılımlı rastgelelik
- [ ] Kopyalanan gizli değer 30 saniye sonra panodan silinir

Dosyalar: `backend/apps/vault/`, `backend/tests/test_isolation.py`, `frontend/src/features/vault/`, `frontend/e2e/vault.spec.ts`

Bitiş testleri:

- [ ] Ahmet, Mehmet'in kasasına her endpoint'te ve her metotta 404 alır. Yeni eklenen bir endpoint bu testte yoksa CI hata verir.
- [ ] Veritabanı dökümünde kayıt adı, kullanıcı adı veya parola düz metin olarak geçmez.
- [ ] Aynı kaydı iki sekmede değiştirmek veri kaybettirmez, ikinci sekme uyarı gösterir.
- [ ] 2.000 kayıtla kilit açma ve arama takılmadan çalışır.

### Aşama 5: Hesap güvenliği

Sonuç: kullanıcı 2FA açar, parolasını değiştirir, hesabını kurtarır ve oturumlarını yönetir.

- [ ] TOTP 2FA: QR kod, ilk kod onayı, 10 yedek kod
- [ ] TOTP gizli anahtarı sunucu anahtarıyla şifreli; kullanılmış kod ikinci kez kabul edilmez
- [ ] TOTP adımında 5 hatada giriş baştan başlar; hatalar giriş kilidine de sayılır
- [ ] Master Password değişikliği tek transaction'da; diğer oturumlar kapanır
- [ ] Recovery Key ile kurtarma ve ardından yeni Recovery Key; e-posta ayarlıysa ek bir kodla
- [ ] Oturum listesi, tek tek ve toplu kapatma
- [ ] Güvenlik geçmişi: yeni cihaz, parola değişikliği, kurtarma, 2FA kapatma. E-posta ayarlıysa aynı olaylar ayrıca bildirilir
- [ ] Zayıf ve tekrarlanan parola raporu yalnızca tarayıcıda hesaplanır

Dosyalar: `backend/apps/security/`, `backend/apps/audit/`, `frontend/src/features/security/`, `frontend/e2e/recovery.spec.ts`

Bitiş testleri:

- [ ] 2FA açıkken kod doğrulanmadan şifreli VEK verilmez.
- [ ] Parola değişikliği yarıda kesilirse eski parola çalışmaya devam eder.
- [ ] Parola değişince diğer cihazların istekleri reddedilir.
- [ ] Kurtarmadan sonra eski parola ve eski Recovery Key çalışmaz; kurtarma, e-posta ayarlı olsa da olmasa da 2FA'yı atlatmaz.

### Aşama 6: Yönetim paneli

Sonuç: yönetici kullanıcıları ve sunucuyu yönetir, kasa içeriğine ulaşamaz.

- [ ] Kullanıcı listesi: durum, son giriş, kayıt sayısı, hesap kapatma ve silme
- [ ] Davet oluşturma ve iptal; link oluşturulunca bir kez gösterilir, e-posta ayarlıysa ayrıca yollanır
- [ ] Kayıt modu: yalnızca davet (varsayılan), herkese açık, kapalı. Herkese açık kayıt yalnızca e-posta ayarlıysa seçilebilir
- [ ] Bütün kullanıcılar için 2FA zorunluluğu seçeneği
- [ ] 2FA cihazını ve yedek kodlarını kaybeden kullanıcının 2FA'sını sıfırlama
- [ ] Sistem durumu: PostgreSQL, Redis, worker, disk, son yedek. Aşama 7'ye kadar "yedek yok" görünür
- [ ] Test e-postası düğmesi; SMTP ayarları panele taşınmaz, `.env` ve `secrets/` dosyalarında kalır
- [ ] Yönetici işlemleri de güvenlik geçmişine yazılır

Dosyalar: `backend/apps/instance/`, `frontend/src/features/admin/`, `frontend/e2e/admin.spec.ts`

Bitiş testleri:

- [ ] Normal kullanıcı her yönetim endpoint'inde 403 alır.
- [ ] Yönetim yanıtlarında şifreli veri, sarılmış anahtar veya KDF alanı bulunmaz.
- [ ] Son yönetici kendi yetkisini kaldıramaz ve hesabını silemez.

### Aşama 7: Yayın

Sonuç: başka biri PassBox'u yalnızca README'yi izleyerek kurabilir.

- [ ] Container'lar root olmayan kullanıcıyla, salt okunur dosya sistemiyle ve ek yetkisiz çalışır
- [ ] CSP'ye Trusted Types; worker adresi için bir izin politikası gerekir
- [ ] Her gün `pg_dump`, `age` ile şifreleme, sunucu dışına kopya; 7 günlük ve 4 haftalık yedek
- [ ] Yedeği açan özel anahtar sunucuda durmaz; `secrets/` dosyalarının ayrıca saklanması gerektiği belgelenir
- [ ] `restore.sh` ve güncelleme adımları
- [ ] pip-audit, npm audit ve Trivy taramaları CI'da
- [ ] Etiketli sürümler, cosign ile imzalı imajlar
- [ ] README, kurulum, güvenlik ve mimari belgeleri ekran görüntüleriyle
- [ ] Kendi kurulumunu izlemek için PulseWatch'a `/api/v1/health/` adresi

Dosyalar: `scripts/backup.sh`, `scripts/restore.sh`, `SECURITY.md`, `docs/`, `.github/workflows/release.yml`

Bitiş testleri:

- [ ] Yedek boş bir sunucuya geri yüklenir ve kullanıcı eski parolasıyla kasasını açar.
- [ ] Container'lar yeniden başlatılınca veri kaybolmaz.
- [ ] OWASP ZAP taramasında yüksek önem dereceli bulgu çıkmaz.
- [ ] Projeyi bilmeyen biri kurulumu README ile tamamlar.

## Başkalarının parolasını saklamadan önce

Bu iki koşul sağlanana kadar README'nin başında "deneysel" uyarısı durur:

1. Yedi aşamanın bütün bitiş testleri aynı sürümde geçer.
2. `crypto` modülünü ve giriş akışını, projede çalışmamış bir güvenlik uzmanı inceler.

## İlk sürüme girmeyenler

Takım kasaları ve paylaşım, tarayıcı eklentisi, mobil uygulama, CLI, Bitwarden içe ve dışa aktarma, kasa anahtarını yenileme.

## Komutlar

Geliştirme (Django 8010'da çalışır; 8000 başka projelerde sık kullanılır):

```bash
docker compose -f docker-compose.dev.yml up -d --wait
cd backend && uv sync && uv run python manage.py migrate && uv run python manage.py runserver 8010
cd frontend && npm ci && npm run dev
```

Kontroller, commit'ten önce hepsi geçmeli:

```bash
cd backend && uv run ruff check . ../scripts && uv run ruff format --check . ../scripts && uv run python manage.py makemigrations --check --dry-run && uv run pytest
cd frontend && npm run typecheck && npm run lint && npm test && npm run build
python scripts/smoke_test.py
```

`smoke_test.py` PassBox'u gerçek container'larla geçici olarak kurar, her HTTPS kipini dener ve kurduğu her şeyi siler.

## Kod kuralları

- Tanımlayıcılar İngilizce; yorumlar, belgeler ve commit mesajları Türkçedir.
- Kullanıcının gördüğü her arayüz metni `frontend/src/i18n/tr.json` ve `en.json` dosyalarındadır. API metin değil hata kodu döner, metni arayüz seçer.
- Satır sonları LF'dir; kabuk betikleri container'da çalışır.
- Yorum, kodun ne yaptığını değil neden öyle yapıldığını söyler.
- Güvenlik davranışı testle birlikte yazılır: önce reddedilmesi gereken durum, sonra çalışması gereken.

## Çalışma biçimi

- Her aşama kendi branch'inde küçük commit'lerle ilerler.
- Proje sahibi açıkça söylemeden GitHub'a gönderilmez, sürüm yayınlanmaz, sunucuya kurulmaz.
- Aşama sonunda bitiş testlerinin gerçek çıktısı gösterilir. Koşulamayan test açıkça yazılır ve aşama bitti sayılmaz.

## Özgün plana eklenenler

Aşağıdakiler ilk plan metninde yoktu; proje sahibi onayladıktan sonra yukarıdaki bölümlere işlendi.

- Master Password için NFKC, CSP'nin Aşama 1'den itibaren açık olması, VEK kopyalarının ve `revision`'ın AAD'ye girmesi
- Davet token'ının adresin `#` kısmında taşınması, TOTP deneme sınırı, kayıtta da e-postanın belli edilmemesi
- `proxy` kipinde yalnızca son proxy adresine güvenilmesi, sayfalı kayıt listesi, yedekleme yazılana kadar "yedek yok" gösterimi
- Yöneticinin 2FA sıfırlayabilmesi, AGPL-3.0, Türkçe ve İngilizce arayüz, alan adı olmadan IP ile kurulum
- E-postanın isteğe bağlı olması: alan adı olmadan e-posta yollamak çoğu kurulumda uğraştırır, şifreleme ve giriş ise e-postaya bağlı değildir
- `own` HTTPS kipi: alan adı olmayan ve 80 portu dolu bir sunucuda Let's Encrypt sertifikası, o portu kullanan siteye dokunmadan alınamaz
