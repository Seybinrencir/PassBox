# PassBox çalışma kuralları

Bu depoda çalışan herkes ve her kod ajanı için geçerlidir. Bir karar değişirse önce bu dosya ve `docs/` güncellenir, sonra kod yazılır.

- Mimari, veri modeli ve API: [docs/architecture.md](docs/architecture.md)
- Anahtarlar, akışlar ve güvenlik modelinin sınırları: [docs/security.md](docs/security.md)

## Proje

PassBox, herkesin kendi sunucusuna Docker Compose ile kurduğu, çok kullanıcılı bir parola yöneticisidir. Kayıtlar tarayıcıda şifrelenir, sunucu yalnızca şifreli veriyi saklar. Alan adı şart değildir, PassBox sunucunun herkese açık IP adresiyle de kurulur. Lisans AGPL-3.0, arayüz Türkçe ve İngilizcedir.

## Durum

**Şu anki aşama: 1 (Altyapı).** Bitiş testleri yerelde `scripts/smoke_test.py` ile geçiyor. Gerçek bir sunucuda, gerçek Let's Encrypt sertifikası ve gerçek SMTP sunucusuyla henüz denenmedi; o deneme geçmeden aşama bitmiş sayılmaz.

Bir aşama, bitiş testlerinin hepsi geçince biter. Proje sahibi onaylamadan sonraki aşamaya geçilmez.

## Değişmez güvenlik kuralları

Bunlardan birini bozan değişiklik, bütün testleri geçse bile kabul edilmez.

1. Master Password, ana anahtar, KEK, Recovery Key ve VEK'in açık hali tarayıcıdan çıkmaz. Sunucuya yalnızca bunlardan türetilen giriş ve kurtarma doğrulama anahtarları gider.
2. Web Crypto ve hash-wasm yalnızca `frontend/src/crypto` içinden çağrılır.
3. Her şifreleme 12 baytlık yeni bir rastgele nonce kullanır.
4. Şifreli veri ait olduğu yere bağlanır (AAD). Kayıtlar kasa kimliği, kayıt kimliği, `version` ve `revision` ile; VEK kopyaları kasa kimliği, tür ve `version` ile bağlanır.
5. Master Password, Argon2id'den önce NFKC'ye çevrilir. Kırpılmaz, harf boyutu değiştirilmez.
6. Tarayıcı, 19 MiB ve 2 turun altındaki KDF ayarını reddeder.
7. Anahtarlar `localStorage`, `sessionStorage` veya IndexedDB'ye yazılmaz.
8. Üçüncü taraf script, analitik, CDN veya dış font kullanılmaz. CSP gevşetilmez.
9. Django'nun hazır admin paneli, `createsuperuser` ve `changepassword` kullanılmaz; üçü de parolayı düz haliyle sunucuya verir.
10. Başkasına ait bir kimlik her metotta 404 döner. Her yeni endpoint izolasyon testine eklenir.
11. Bir e-postanın kayıtlı olup olmadığı yanıttan, hata kodundan veya süreden anlaşılmaz.
12. Loglara, hata mesajlarına ve Celery görev argümanlarına parola, kod, token, anahtar veya istek gövdesi yazılmaz. Davet token'ı adresin `#` kısmında taşınır.
13. Gizli değerler yalnızca `secrets/` dosyalarından okunur. `.env` içine ve depoya yazılmaz.
14. E-posta ve anahtar metinlerinde yerele bağlı harf dönüşümü (`toLocaleLowerCase`, `toLocaleUpperCase`) kullanılmaz; Türkçe i/İ/ı/I sonucu bozar.

## Teknolojiler

| Katman | Seçim |
| --- | --- |
| Backend | Python 3.14, Django 5.2 LTS, DRF 3.18, Gunicorn 27 |
| Veri | PostgreSQL 17, psycopg 3.3, Redis 7.4 |
| Arka plan | Celery 5.7, Celery Beat |
| Backend güvenliği | argon2-cffi 25.1, django-axes 9.1, pyotp 2.12, cryptography 51 |
| Arayüz | React 19.3, TypeScript 6.0, Vite 8.4, Tailwind CSS 4.3, React Router 8.5 |
| Tarayıcıda şifreleme | Web Crypto, hash-wasm 4.13 |
| Tarayıcıda doğrulama | Zod 4.6, zxcvbn-ts 4.3 |
| Proxy | Nginx 1.30 ve resmi ACME modülü |
| Test | pytest, Vitest 5.1, Playwright 1.66 |
| Paket ve derleme | uv, npm, Docker Compose, GitHub Actions |

- TypeScript 7'ye geçilmez; typescript-eslint henüz yalnızca 6.1'in altını destekliyor.
- Bir paket ilk kullanıldığı aşamada eklenir, önceden eklenmez. Kilit dosyaları (`uv.lock`, `package-lock.json`) repoda durur.
- npm kurulum betikleri kapalıdır (`frontend/.npmrc`).

## Klasör yapısı

```
backend/
  config/settings/     base, dev, prod
  apps/                accounts, instance; sonra security, vault, audit
  tests/
frontend/
  src/crypto/          Aşama 2'de gelir, Web Crypto yalnızca burada çağrılır
  src/features/        ekranlar
  src/api/             sunucu istekleri
  src/i18n/            tr.json, en.json
  e2e/                 Aşama 3'te gelir, Playwright testleri
nginx/                 imaj, ortak ayarlar, kurulum biçimine göre şablonlar, açılış betiği
scripts/               init-secrets.sh, smoke_test.py; Aşama 7'de backup.sh, restore.sh
docs/                  architecture, security; sonra crypto, installation
secrets/               gizli değerler, repoya girmez
docker-compose.yml         altı servisle asıl kurulum
docker-compose.proxy.yml   HTTPS'i aynı sunucudaki başka bir proxy sağlıyorsa
docker-compose.proxy-network.yml   80/443'ü tutan öteki sunucu bir container'sa, ek olarak
docker-compose.dev.yml     geliştirme için PostgreSQL, Redis, Mailpit
docker-compose.test.yml    bütün yığını yerelde sınamak için
```

## Komutlar

Geliştirme:

```bash
docker compose -f docker-compose.dev.yml up -d
cd backend && uv sync && uv run python manage.py migrate && uv run python manage.py runserver 8010
cd frontend && npm ci && npm run dev
```

Kontroller, commit'ten önce hepsi geçmeli:

```bash
cd backend && uv run ruff check . && uv run ruff format --check . && uv run pytest
cd frontend && npm run typecheck && npm run lint && npm test && npm run build
python scripts/smoke_test.py
```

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
- Yedi aşama aynı sürümde geçene ve `crypto` modülü ile giriş akışını dışarıdan bir güvenlik uzmanı inceleyene kadar README'nin başındaki "deneysel" uyarısı kalır.

## Aşamalar

### 1. Altyapı

Sonuç: boş uygulama kendi alan adında ya da sunucunun IP adresinde HTTPS ile açılır.

- Repo iskeleti, kilit dosyaları, `base`/`dev`/`prod` ayarları
- İlk migration'dan önce e-postayla giriş yapan özel `User` modeli
- React, TypeScript, Vite, Tailwind iskeleti; metinler baştan çeviri dosyalarında
- Altı servis, üç ağ, healthcheck'ler, Docker secrets
- Nginx: arayüz, `/api/`, kalıcı volume'de saklanan ACME sertifikası, CSP ve diğer güvenlik başlıkları
- Alan adı olmadan, sunucunun IP adresiyle kurulum
- 80 ve 443 doluysa iki yol: HTTPS kendi portunda ya da başka bir proxy'nin arkasında
- GitHub Actions: ruff, pytest, tsc, ESLint, Vitest, imaj derleme, yığın testi

Bitiş testleri:

- `docker compose up -d` sonrasında altı servis de `healthy` görünür.
- Dışarıya yalnızca Nginx'in 80 ve 443'ü (ya da `.env` içinde onların yerine seçilen portlar) açıktır; 5432 ve 6379 kapalıdır.
- Worker test e-postası yollar; `web`, `db` ve `redis` internete çıkamaz.
- `/api/v1/health/` HTTPS üzerinden 200 döner.

### 2. Şifreleme motoru

Sonuç: arayüzden bağımsız, testleri yazılmış bir `crypto` modülü.

- Önce `docs/crypto.md`: bayt düzeyinde veri biçimi, etiketler, AAD, test vektörleri
- Web Worker içinde Argon2id, KDF alt ve üst sınırları, NFKC
- HKDF ile giriş anahtarı ve KEK; VEK üretimi ve iki sarma
- Kayıt şifreleme ve çözme, AAD
- Recovery Key: okunur gruplar, denetim karakteri
- Beş kayıt türü ve klasör için Zod şemaları
- Argon2id süresinin masaüstünde ve gerçek bir telefonda ölçümü
- Web Crypto'nun modül dışından çağrılmasını engelleyen ESLint kuralı

Bitiş testleri:

- Argon2id sonucu argon2-cffi ile, HKDF sonucu RFC 5869 örnekleriyle aynıdır.
- Yanlış parola, değiştirilmiş veri, başka kayda taşınmış veri ve zayıflatılmış KDF ayarı reddedilir.
- Birleşik ve ayrık yazılmış aynı Türkçe parola aynı anahtarı verir.
- Master Password değişince eski kayıtlar açılır; Recovery Key de kasayı açar.

### 3. Hesap ve oturum

Sonuç: kullanıcı davetle kaydolur, giriş yapar ve boş kasasının kilidini açar.

- `create_admin_invite` komutu; `createsuperuser` ve `changepassword` kapatılır
- Davet, kayıt, e-posta doğrulama; kayıtta `Vault`, iki `VaultKey` ve `RecoveryKit` birlikte oluşur. Kasa kimliğini tarayıcı üretir.
- `prelogin`, `login` ve `register` yanıtları e-posta kayıtlı olsa da olmasa da aynıdır
- E-postalardaki linkler PassBox'un tam adresini taşır: alan adı ya da IP, 443 değilse portu da
- `__Host-` önekli Secure, HttpOnly, SameSite=Strict oturum cookie'si, 7 gün
- Giriş endpoint'lerinde `csrf_protect`
- django-axes: e-posta ve IP başına 5 hatada 15 dakika kilit; Nginx'te istek sınırı
- Gerçek istemci IP'si: proxy modunda yalnızca dıştaki proxy'nin eklediği son adres; IPv6 istemcileri de ayırt edilir
- Sunucudaki Argon2 belleği 19 MiB
- Master Password: en az 12 karakter, yeterli zxcvbn puanı, Türkçe sözlük dahil
- Kayıt, giriş ve kilit ekranları; 15 dakika işlem yoksa kilit

Bitiş testleri:

- Playwright bütün ağ isteklerini kaydeder; hiçbirinde Master Password, KEK veya açık VEK bulunmaz.
- CSRF token'ı olmayan giriş isteği 403 döner.
- Beş hatalı denemeden sonra doğru parola da 15 dakika boyunca reddedilir.
- Kullanılmış veya süresi dolmuş davet linki çalışmaz.
- Kayıtlı e-postayla yapılan kayıt denemesi, yeni bir e-postadan ayırt edilemez.

### 4. Kasa

Sonuç: kullanıcı beş türde kayıt ekler, bulur, düzenler ve kopyalar.

- `VaultItem` modeli ve API'si; her sorgu kasa sahibine göre süzülür, liste sayfalıdır
- Kayıt kimliği tarayıcıda üretilir; `revision` uyuşmazsa 409
- Kayıt başına 64 KB, kullanıcı başına 5.000 kayıt
- Beş tür için form, liste ve ayrıntı ekranları; klasörler ve favoriler
- Tarayıcıda arama, parola üretici, 30 saniye sonra panoyu temizleme

Bitiş testleri:

- Bir kullanıcı başkasının kasasına her endpoint'te ve her metotta 404 alır. Yeni bir endpoint bu testte yoksa CI hata verir.
- Veritabanı dökümünde kayıt adı, kullanıcı adı veya parola düz metin olarak geçmez.
- Aynı kaydı iki sekmede değiştirmek veri kaybettirmez, ikinci sekme uyarı gösterir.
- 2.000 kayıtla kilit açma ve arama takılmadan çalışır.

### 5. Hesap güvenliği

Sonuç: kullanıcı 2FA açar, parolasını değiştirir, hesabını kurtarır ve oturumlarını yönetir.

- TOTP: QR kod, ilk kod onayı, 10 yedek kod; gizli anahtar şifreli saklanır, kullanılmış kod ikinci kez geçmez
- TOTP adımında 5 hatada giriş baştan başlar, hatalar giriş kilidine sayılır
- Master Password değişikliği tek transaction'da; diğer oturumlar kapanır
- Recovery Key ile kurtarma ve yeni Recovery Key
- Oturum listesi, tek tek ve toplu kapatma
- Güvenlik geçmişi ve e-posta bildirimleri: yeni cihaz, parola değişikliği, kurtarma, 2FA kapatma
- Zayıf ve tekrarlanan parola raporu yalnızca tarayıcıda

Bitiş testleri:

- 2FA açıkken kod doğrulanmadan şifreli VEK verilmez.
- Parola değişikliği yarıda kesilirse eski parola çalışmaya devam eder.
- Parola değişince diğer cihazların istekleri reddedilir.
- Kurtarmadan sonra eski parola ve eski Recovery Key çalışmaz; kurtarma 2FA'yı atlatmaz.

### 6. Yönetim paneli

Sonuç: yönetici kullanıcıları ve sunucuyu yönetir, kasa içeriğine ulaşamaz.

- Kullanıcı listesi: durum, son giriş, kayıt sayısı, kapatma, silme
- Davet oluşturma ve iptal; kayıt modu: yalnızca davet (varsayılan), herkese açık, kapalı
- Herkes için 2FA zorunluluğu
- 2FA cihazını ve yedek kodlarını kaybeden kullanıcının 2FA'sını sıfırlama: işlem günlüğe yazılır, kullanıcıya e-posta gider
- Sistem durumu: PostgreSQL, Redis, worker, disk, son yedek. Aşama 7'ye kadar "yedek yok" görünür.
- Test e-postası düğmesi; SMTP ayarları panele taşınmaz
- Yönetici işlemleri de güvenlik geçmişine yazılır

Bitiş testleri:

- Normal kullanıcı her yönetim endpoint'inde 403 alır.
- Yönetim yanıtlarında şifreli veri, sarılmış anahtar veya KDF alanı bulunmaz.
- Son yönetici kendi yetkisini kaldıramaz ve hesabını silemez.

### 7. Yayın

Sonuç: başka biri PassBox'u yalnızca README'yi izleyerek kurabilir.

- Container'lar salt okunur dosya sistemiyle ve ek yetkisiz çalışır
- CSP'ye Trusted Types; worker adresi için izin politikası, Zod için şemalardan önce `jitless`
- Her gün `pg_dump`, `age` ile şifreleme, sunucu dışına kopya; 7 günlük ve 4 haftalık yedek
- Yedeği açan özel anahtar sunucuda durmaz; `secrets/` ayrıca saklanır
- `restore.sh`, güncelleme adımları
- pip-audit, npm audit, Trivy; etiketli sürüm, cosign ile imzalı imaj
- README, kurulum, güvenlik ve mimari belgeleri

Bitiş testleri:

- Yedek boş bir sunucuya geri yüklenir ve kullanıcı eski parolasıyla kasasını açar.
- Container'lar yeniden başlatılınca veri kaybolmaz.
- OWASP ZAP taramasında yüksek önem dereceli bulgu çıkmaz.
- Projeyi bilmeyen biri kurulumu README ile tamamlar.

## İlk sürüme girmeyenler

Takım kasaları ve paylaşım, tarayıcı eklentisi, mobil uygulama, CLI, Bitwarden içe ve dışa aktarma, kasa anahtarını yenileme.
