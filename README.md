# PassBox

> **Deneysel.** PassBox geliştirme aşamasında ve henüz bağımsız bir güvenlik incelemesinden geçmedi. Gerçek parolalarını şimdilik burada saklama.

PassBox, kendi sunucuna Docker Compose ile kurduğun, çok kullanıcılı bir parola yöneticisidir. Kayıtlar tarayıcıda şifrelenir, sunucu yalnızca şifreli veriyi saklar.

Şu an yalnızca altyapı hazır: uygulama açılır ve kurulumun durumunu gösterir, hesap ve kasa henüz yok.

## Kurulum

Gerekenler: Docker Engine 25 ve Docker Compose 2.24.4 ya da daha yenisi, herkese açık bir IPv4 adresi, dışarıya açık 80 ve 443 portları. Alan adı şart değil.

```bash
git clone https://github.com/Seybinrencir/PassBox.git && cd PassBox
cp .env.example .env            # PASSBOX_DOMAIN (alan adı ya da IP) ve e-posta ayarlarını doldur
./scripts/init-secrets.sh       # gizli değerleri üretir
docker compose up -d --build
docker compose ps               # altı servis de healthy olmalı
```

Sertifika ilk açılışta Let's Encrypt'ten alınır ve kendiliğinden yenilenir. Alınamıyorsa nedeni `docker compose logs nginx` çıktısında yazar. PassBox yalnızca HTTPS ile çalışır; tarayıcılar şifreleme için gereken arayüzü güvenli olmayan bağlantıda kapatır.

SMTP parolan varsa `secrets/email_password` dosyasına yaz, sonra e-postayı dene:

```bash
docker compose up -d --force-recreate worker
docker compose exec web python manage.py send_test_email sen@example.com
docker compose logs worker
```

`secrets/` klasörünü sunucunun dışında da sakla. `postgres_password` kaybolursa veritabanına erişemezsin.

### Alan adın yoksa

`PASSBOX_DOMAIN`'e sunucunun herkese açık IPv4 adresini yaz. PassBox `https://203.0.113.10` gibi bir adreste, tarayıcıların güvendiği bir sertifikayla açılır.

- Let's Encrypt, IP adresine yalnızca yaklaşık altı gün geçerli sertifika verir. PassBox onu kendisi yeniler; bunun için 80 portu hep açık kalmalı.
- Adresi `https://` ile birlikte kaydet ve hep oradan aç. Tarayıcılar, siteyi yalnızca HTTPS ile açma kuralını (HSTS) IP adreslerine uygulamaz.
- `192.168.1.10` gibi yerel ağ adreslerine sertifika verilmez. Böyle bir kurulumda HTTPS'i kendi sertifikanı kullanan bir proxy sağlamalı.

### 80 ve 443 doluysa

Aynı sunucuda bu portları başka bir web sunucusu kullanıyorsa iki yol var. Alan adın yoksa birincisini seç.

**1. HTTPS'i PassBox kendi portunda sağlar.** Adresi `https://203.0.113.10:8443` gibi olur; port yazılmazsa tarayıcı öteki sunucuyu açar. `.env` içinde `PASSBOX_HTTP_PORT` ve `PASSBOX_HTTPS_PORT` satırlarını aç. Let's Encrypt doğrulamayı yalnızca 80'e yollar, bu yüzden öteki sunucu PassBox'un adresine 80'den gelen istekleri iletmeli. Nginx için örnek:

```nginx
server {
    listen 80;
    server_name 203.0.113.10;       # PASSBOX_DOMAIN ile aynı

    location / {
        proxy_pass http://127.0.0.1:8080;
        proxy_set_header Host $host;
    }
}
```

**2. HTTPS'i öteki sunucu sağlar,** PassBox arkasında yalnızca `127.0.0.1:8080`'i dinler. `.env` içinde `docker-compose.proxy.yml` geçen `COMPOSE_FILE` satırını aç. Nginx için örnek:

```nginx
server {
    listen 443 ssl;
    server_name passbox.example.com;
    # ssl_certificate ve ssl_certificate_key satırların burada

    location / {
        proxy_pass http://127.0.0.1:8080;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $remote_addr;
    }
}
```

**Öteki sunucu bir container'sa** sunucunun `127.0.0.1` adresine ulaşamaz. İkisi bunun yerine ayrı bir Docker ağında buluşur: `.env` içinde, seçtiğin yolun `docker-compose.proxy-network.yml` geçen `COMPOSE_FILE` satırını aç ve ağı öteki projenin Compose dosyasına ekle:

```yaml
services:
  nginx:                            # öteki projedeki web sunucusunun servis adı
    networks: [default, passbox]

networks:
  passbox:
    name: passbox-proxy
    internal: true
```

Bu ağa başka container ekleme: ikinci yolda aradaki trafik şifresizdir ve aynı ağdaki bir container onu ele geçirebilir. Öteki Nginx'in ayarında `proxy_pass` satırının yerine şunları yaz:

```nginx
        # Adres değişkenle verilir. Doğrudan yazılsaydı PassBox kapalıyken bu Nginx hiç
        # açılmaz, arkasındaki öteki siteler de kapanırdı.
        resolver 127.0.0.11 valid=10s;
        set $passbox http://passbox;        # ikinci yolda http://passbox:8080
        proxy_pass $passbox;
```

Önce öteki sunucuyu yeniden başlat, sonra PassBox'u kur.

### Alan adın Cloudflare'deyse

PassBox'un DNS kaydını "DNS only" (gri bulut) yap. Turuncu bulut açıkken HTTPS'i Cloudflare sonlandırır: arayüz kodunu değiştirebilecek konuma gelir, PassBox da bütün kullanıcıları Cloudflare'in adreslerinden geliyor görür.

## Geliştirme

Gerekenler: Docker, [uv](https://docs.astral.sh/uv/), Node.js 26.

```bash
docker compose -f docker-compose.dev.yml up -d      # PostgreSQL, Redis, Mailpit

cd backend
uv sync
uv run python manage.py migrate
uv run python manage.py runserver 8010

cd frontend                                         # ayrı bir terminalde
npm ci
npm run dev                                         # http://localhost:5173
```

Yollanan e-postalar http://localhost:8025 adresinde görünür. Bunun için bir worker da çalışmalı: `uv run celery -A config worker --pool=solo`.

Bütün yığını yerelde sınamak için `python scripts/smoke_test.py` yeterlidir. Kurduğu her şeyi sonunda siler.

Windows'ta Smart App Control açıksa yeni kurulan bir paketin DLL dosyasını ilk çalıştırmada engelleyebilir. Komutu yeniden çalıştırmak genelde yeter.

Kurallar [AGENTS.md](AGENTS.md), aşamalar [docs/phases.md](docs/phases.md), tasarım [docs/architecture.md](docs/architecture.md) ve [docs/security.md](docs/security.md) dosyalarında.

## Lisans

[AGPL-3.0](LICENSE)
