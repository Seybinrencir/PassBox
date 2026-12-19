# Aşamalar

Şu anki aşama ve aşama geçiş kuralı [AGENTS.md](../AGENTS.md) dosyasında yazar.

Sonraki aşamalarda açılacak klasör ve dosyalar: `frontend/src/crypto/` (Aşama 2), `frontend/e2e/` (Aşama 3), `backend/apps/` altında `security`, `vault` ve `audit`, `scripts/backup.sh` ve `restore.sh` (Aşama 7), `docs/crypto.md` ve `docs/installation.md`.

## 1. Altyapı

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

## 2. Şifreleme motoru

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

## 3. Hesap ve oturum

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

## 4. Kasa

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

## 5. Hesap güvenliği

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

## 6. Yönetim paneli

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

## 7. Yayın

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
