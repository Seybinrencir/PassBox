# Güvenlik modeli

Master Password ve kasa anahtarının açık hali tarayıcıdan çıkmaz. Aynı paroladan iki ayrı anahtar türetilir: biri giriş için sunucuya gider, diğeri kasayı açar ve tarayıcıda kalır.

Bayt düzeyindeki biçim ve test vektörleri Aşama 2'de `docs/crypto.md` dosyasına yazılacak.

## Anahtarlar

| Anahtar | Nasıl oluşur | Nerede durur |
| --- | --- | --- |
| Master Password | Kullanıcı seçer, en az 12 karakter; türetmeden önce NFKC'ye çevrilir | Yalnızca kullanıcıda |
| Ana anahtar | Argon2id: 64 MiB, 3 tur, paralellik 4, 16 bayt rastgele salt | Kilit açılırken tarayıcı belleğinde, iş bitince silinir |
| Giriş anahtarı | Ana anahtardan HKDF-SHA256, etiket `passbox/master/auth/v1` | Sunucuya gider, veritabanında yalnızca Argon2id hash'i kalır |
| KEK | Ana anahtardan HKDF-SHA256, etiket `passbox/master/kek/v1` | Kilit açılırken tarayıcı belleğinde, iş bitince silinir |
| VEK (kasa anahtarı) | 32 rastgele bayt | Açık hali kilit açıkken tarayıcı belleğinde, iki şifreli kopyası sunucuda |
| Recovery Key | 32 rastgele bayt, kayıtta bir kez gösterilir | Yalnızca kullanıcıda |
| Kurtarma doğrulama anahtarı | Recovery Key'den HKDF-SHA256, etiket `passbox/recovery/auth/v1` | Sunucuya gider, veritabanında yalnızca hash'i kalır |
| Kurtarma KEK'i | Recovery Key'den HKDF-SHA256, etiket `passbox/recovery/kek/v1` | Kurtarma sırasında tarayıcı belleğinde |

- NFKC gereklidir: aynı "ş" harfi bir cihazda tek, başka birinde iki kod noktasıyla girilebilir. Normalleştirme olmazsa doğru parola kasayı açmaz.
- VEK kopyaları kasa kimliğine, türe (`master` veya `recovery`) ve `version` değerine bağlanır. Kasa kimliğini bu yüzden kayıt sırasında tarayıcı üretir.
- Kayıtlar kasa kimliğine, kayıt kimliğine, `version` ve `revision` değerlerine bağlanır.

## Akışlar

### Kayıt

1. Kullanıcı davet linkini açar. Token adresin `#` kısmındadır, bu yüzden sunucu ve proxy günlüklerine düşmez.
2. Kullanıcı Master Password'ünü seçer. Tarayıcı kasa kimliğini, salt'ı, VEK'i ve Recovery Key'i üretir, öteki anahtarları türetir.
3. Recovery Key ekranda bir kez gösterilir. Kullanıcı kaydettiğini onaylamadan ilerleyemez.
4. Sunucuya giriş anahtarı, kurtarma doğrulama anahtarı, salt, KDF ayarları ve VEK'in iki şifreli kopyası gider.

Açık kayıt modunda, zaten kayıtlı bir e-postayla yapılan deneme aynı yanıtı alır. Durum yalnızca o adrese giden e-postada yazar.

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

1. Kullanıcı e-postasına gelen kodu ve Recovery Key'ini girer. 2FA açıksa o kod da istenir.
2. Sunucu doğrulama anahtarını onaylar ve VEK'in kurtarma kopyasını verir.
3. Kullanıcı yeni Master Password seçer ve yeni bir Recovery Key alır. Eski ikisi geçersiz olur, bütün oturumlar kapanır.

### 2FA'yı kaybetme

2FA cihazını ve yedek kodlarını birlikte kaybeden kullanıcının 2FA'sını yönetici sıfırlayabilir. İşlem günlüğe yazılır ve kullanıcıya e-posta gider. Yönetici bununla kasayı açamaz; giriş için yine Master Password gerekir.

## Deneme sınırları

- Giriş: e-posta ve IP başına 5 hatada 15 dakika kilit, ayrıca Nginx'te istek sınırı.
- TOTP: 5 hatada giriş baştan başlar; hatalar giriş kilidine de sayılır.
- E-posta kodları: deneme sayısı kodla birlikte saklanır, sınır aşılınca kod geçersiz olur.

## Modelin sınırları

- Sunucuyu yöneten kişi arayüz kodunu değiştirip yeni girilen parolaları çalabilir. README bunu açıkça yazar, sürümler imzalanır.
- HTTPS'i PassBox yerine başka biri sonlandırıyorsa (aynı sunucudaki bir proxy ya da Cloudflare gibi bir servis), o da aynı konumdadır.
- Tarayıcılar HSTS'i IP adreslerine uygulamaz. PassBox IP ile kurulduysa adresi `http://` ile açan kişiyi yalnızca tarayıcısının önce HTTPS'i denemesi korur. Tarayıcı bunu yapmıyorsa ilk istek şifresiz gider ve ağdaki bir saldırgan kişiyi sahte bir sayfaya yönlendirebilir. Adres `https://` ile kaydedilip hep oradan açılmalıdır.
- Cookie'ler porta göre ayrılmaz. Aynı adresin başka bir portundaki HTTPS uygulaması, PassBox'un oturum cookie'sini alabilir.
- Sunucu e-postaları, kayıt sayısını, yaklaşık kayıt boyutlarını ve işlem saatlerini görür.
- Sunucu bir kaydı silebilir ya da eski içeriği eski `revision` değeriyle birlikte geri getirebilir; tarayıcı bunu fark etmez. Eski içeriği yeni `revision` ile sunarsa ya da başka bir kaydın yerine koyarsa tarayıcı açmayı reddeder.
- Master Password ve Recovery Key birlikte kaybolursa kasa bir daha açılamaz.
- JavaScript belleği kesin olarak temizlenemez. Anahtar baytları iş bitince sıfırlanır, ama parola metninin kopyaları çöp toplayıcı çalışana kadar bellekte kalabilir.
