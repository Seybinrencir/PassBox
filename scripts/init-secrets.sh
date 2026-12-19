#!/usr/bin/env bash
# Eksik gizli değerleri üretir. Var olanlara dokunmaz: postgres_password değişirse veritabanına
# girilemez, django_secret_key değişirse bütün oturumlar kapanır.
set -euo pipefail
cd "$(dirname "$0")/.."

mkdir -p secrets
# Klasöre yalnızca sahibi girebilir. Dosyaların okunabilir olması gerekir, çünkü Docker onları
# container'a aynı izinlerle bağlar ve uygulama orada root değildir.
chmod 700 secrets

create() {
    local file="secrets/$1" value="$2"
    if [ -s "$file" ]; then
        echo "var:       $file"
        return
    fi
    printf '%s' "$value" > "$file"
    chmod 644 "$file"
    echo "üretildi:  $file"
}

create django_secret_key "$(openssl rand -hex 48)"
create postgres_password "$(openssl rand -hex 24)"

if [ ! -s secrets/email_password ]; then
    : > secrets/email_password
    chmod 644 secrets/email_password
    echo "boş:       secrets/email_password (SMTP parolan varsa bu dosyaya yaz)"
fi
