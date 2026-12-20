# PassBox

Kendi sunucuna kurduğun, çok kullanıcılı parola yöneticisi. Kayıtlar tarayıcında şifrelenir, sunucu yalnızca şifreli veriyi saklar.

> **Deneysel.** PassBox henüz geliştiriliyor ve bir güvenlik uzmanı tarafından incelenmedi. Gerçek parolalarını saklama.

## Durum

Şu an altyapı ve şifreleme modülü var: altı servis kurulur, uygulama HTTPS ile açılır ve şifrelemeyi cihazında dener. Hesap ve kasa ekranları sonraki aşamalarda gelecek. Planın tamamı [AGENTS.md](AGENTS.md), şifreli verinin biçimi [docs/crypto.md](docs/crypto.md) dosyasında.

## Kurulum

Docker Engine 25 ya da üstü ve Compose eklentisi gerekir. Alan adı gerekmez. Altı servis birlikte yaklaşık 450 MB bellek kullanır.

```bash
git clone https://github.com/Seybinrencir/PassBox.git
cd PassBox
sh scripts/setup.sh 203.0.113.10      # kendi sunucunun IP adresi ya da alan adın
docker compose up -d --build
```

443 portu doluysa sonuna başka bir port ekle, örneğin `sh scripts/setup.sh 203.0.113.10 8443`. Sunucunun güvenlik duvarında da o portu aç.

`docker compose ps` altı servisi de `healthy` gösterince PassBox'u `https://` ile aç. Port 443 değilse onu da yaz: `https://203.0.113.10:8443`.

### Tarayıcı uyarısı

IP adresiyle kurulumda PassBox kendi sertifikasını üretir. Tarayıcın onu tanımadığı için uyarı gösterir. Uyarıyı her seferinde geçmek yerine PassBox'un sertifika otoritesini (CA) cihazına bir kez ekle, çünkü uyarıyı geçmeye alışan kişi araya giren bir saldırganı fark edemez.

1. Sunucuda CA dosyasını al:
   ```bash
   docker compose exec -T nginx sh -c 'cat "/var/lib/passbox/own/$PASSBOX_HOST/ca.crt"' > passbox-ca.crt
   ```
2. Dosyayı cihazına SSH ile kopyala, örneğin `scp kullanici@203.0.113.10:PassBox/passbox-ca.crt .`
3. Cihazına ekle:
   - **Windows:** dosyayı aç, "Sertifika Yükle", "Güvenilen Kök Sertifika Yetkilileri".
   - **macOS:** Anahtar Zinciri Erişimi'ne ekle, "Her Zaman Güven" seç.
   - **Android:** Ayarlar'da "CA sertifikası" ara ve dosyayı yükle.
   - **iOS:** dosyayı aç, profili yükle, sonra Ayarlar > Genel > Hakkında > Sertifika Güven Ayarları'ndan aç.
   - **Firefox:** Ayarlar > Sertifikalar > Yetkililer > İçe aktar.

Bu CA yalnızca PassBox'un adresi için geçerlidir. Windows, Chromium ve Firefox'ta denendi: aynı CA'nın başka bir site için imzaladığı sertifikayı üçü de reddediyor. Telefonlarda henüz denenmedi.

### Let's Encrypt

Adresin internetten görünüyorsa ve 80 portuna gelen istekler PassBox'a ulaşıyorsa uyarısız bir sertifika alabilirsin. Alan adıyla kurulumda `setup.sh` bunu kendisi seçer. IP adresiyle de çalışır: `.env` içinde `PASSBOX_TLS=letsencrypt` yaz ve `docker compose up -d` çalıştır.

### Başka bir proxy'nin arkasında

HTTPS'i aynı sunucudaki bir Nginx ya da Caddy sağlıyorsa `.env` içindeki `COMPOSE_FILE` satırını aç. PassBox o zaman yalnızca `127.0.0.1:8080`'i dinler. Nginx için örnek:

```nginx
location / {
    proxy_pass http://127.0.0.1:8080;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
}
```

### E-posta

E-posta isteğe bağlıdır, PassBox onsuz da çalışır. Kullanmak istersen `.env` içindeki `EMAIL_` satırlarını doldur, SMTP parolasını `secrets/email_password` dosyasına yaz. Sonra:

```bash
docker compose up -d --force-recreate worker
docker compose exec web python manage.py send_test_email sen@example.com
```

Komut e-postanın yollandığını ya da neden yollanamadığını söyler.

### Güncelleme

```bash
git pull
docker compose up -d --build
```

`.env` dosyasını ve `secrets/` klasörünü ayrıca yedekle. `secrets/postgres_password` kaybolursa veritabanına bağlanılamaz.

## Güvenlik modelinin sınırı

Sunucuyu yöneten kişi parolalarını veritabanından okuyamaz, ama arayüz kodunu değiştirip yeni girilen parolaları çalabilir. PassBox'u yalnızca güvendiğin birinin sunucusunda kullan. Öteki sınırlar [AGENTS.md](AGENTS.md#modelin-sınırları) dosyasında.

## Geliştirme

Komutlar ve kurallar [AGENTS.md](AGENTS.md#komutlar) dosyasında.

## Lisans

[AGPL-3.0](LICENSE)
