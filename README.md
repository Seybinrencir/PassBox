# PassBox

> **Deneysel.** PassBox geliştirme aşamasında ve henüz bağımsız bir güvenlik incelemesinden geçmedi. Gerçek parolalarını şimdilik burada saklama.

PassBox, kendi sunucuna Docker Compose ile kurduğun, çok kullanıcılı bir parola yöneticisidir. Kayıtlar tarayıcıda şifrelenir, sunucu yalnızca şifreli veriyi saklar.

Şu an yalnızca altyapı hazır: uygulama açılır ve kurulumun durumunu gösterir, hesap ve kasa henüz yok.

## Kurulum

Gerekenler: Docker Engine 25 ve Docker Compose 2.24.4 ya da daha yenisi, sunucuya yönlendirilmiş bir alan adı, dışarıya açık 80 ve 443 portları.

```bash
git clone https://github.com/Seybinrencir/PassBox.git && cd PassBox
cp .env.example .env            # PASSBOX_DOMAIN ve e-posta ayarlarını doldur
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

### 80 ve 443 doluysa

Aynı sunucuda bu portları kullanan başka bir proxy varsa HTTPS'i o sağlar, PassBox arkasında durur. `.env` içinde durumuna uyan `COMPOSE_FILE` satırını aç.

**Proxy doğrudan sunucuda çalışıyorsa** PassBox yalnızca `127.0.0.1:8080`'i dinler. Nginx için örnek:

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

**Proxy de bir container'sa** sunucunun `127.0.0.1` adresine ulaşamaz. İki proxy bunun yerine ayrı bir Docker ağında buluşur. Önce bu ağı öteki proxy'nin Compose dosyasına ekle:

```yaml
services:
  nginx:                            # öteki projedeki proxy servisinin adı
    networks: [default, passbox]

networks:
  passbox:
    name: passbox-proxy
    internal: true
```

Bu ağa başka container ekleme: iki proxy arasındaki trafik şifresizdir ve aynı ağdaki bir container onu ele geçirebilir. Öteki proxy'nin `location` bölümü şöyle olur:

```nginx
    location / {
        # Adres değişkenle verilir. Doğrudan yazılsaydı PassBox kapalıyken bu Nginx hiç
        # açılmaz, arkasındaki öteki siteler de kapanırdı.
        resolver 127.0.0.11 valid=10s;
        set $passbox http://passbox:8080;
        proxy_pass $passbox;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $remote_addr;
    }
```

Önce öteki proxy'yi yeniden başlat, sonra PassBox'u kur.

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

Bütün yığını gerçek alan adı olmadan sınamak için `python scripts/smoke_test.py` yeterlidir. Kurduğu her şeyi sonunda siler.

Windows'ta Smart App Control açıksa yeni kurulan bir paketin DLL dosyasını ilk çalıştırmada engelleyebilir. Komutu yeniden çalıştırmak genelde yeter.

Kurallar ve aşamalar [AGENTS.md](AGENTS.md), tasarım [docs/architecture.md](docs/architecture.md) ve [docs/security.md](docs/security.md) dosyalarında.

## Lisans

[AGPL-3.0](LICENSE)
