#!/bin/sh
# PassBox'u kuruluma hazırlar: .env dosyasını ve gizli değerleri oluşturur.
# Var olan dosyalara dokunmaz, yeniden çalıştırmak zararsızdır.
#
#   sh scripts/setup.sh 203.0.113.10          sunucunun IP adresiyle
#   sh scripts/setup.sh 203.0.113.10 8443     443 doluysa başka bir portta
#   sh scripts/setup.sh passbox.example.com   alan adıyla
set -eu
cd "$(dirname "$0")/.."

fail() {
    echo "$1" >&2
    exit 1
}

random_hex() {
    od -An -v -N "$1" -t x1 /dev/urandom | tr -d ' \n'
}

write_env() {
    host=$1 port=$2
    case "$host" in
        "") fail "Kullanım: sh scripts/setup.sh <IP adresi ya da alan adı> [HTTPS portu]" ;;
        *[!a-z0-9.-]*) fail "Adresi https:// ve port olmadan, küçük harfle yaz. Örnek: 203.0.113.10" ;;
        *[!0-9.]*) tls=letsencrypt ;;
        *)
            echo "$host" | awk -F. '{ for (i = 1; i <= NF; i++) if ($i == "" || $i > 255) exit 1 } NF != 4 { exit 1 }' ||
                fail "$host geçerli bir IPv4 adresi değil."
            tls=own
            ;;
    esac
    case "$port" in
        *[!0-9]*) fail "Port bir sayı olmalı: $port" ;;
    esac

    http_port=80
    if [ "$port" != 443 ]; then
        # 443 doluysa 80 de doludur ve onsuz Let's Encrypt sertifikası alınamaz.
        tls=own http_port=127.0.0.1:0
    fi
    [ "$host" != localhost ] || tls=own

    sed -e "s/^PASSBOX_HOST=.*/PASSBOX_HOST=$host/" \
        -e "s/^PASSBOX_TLS=.*/PASSBOX_TLS=$tls/" \
        -e "s/^PASSBOX_HTTPS_PORT=.*/PASSBOX_HTTPS_PORT=$port/" \
        -e "s/^PASSBOX_HTTP_PORT=.*/PASSBOX_HTTP_PORT=$http_port/" \
        .env.example > .env
    echo "Yazıldı: .env"
}

write_secret() {
    # postgres_password değişirse veritabanına girilemez, django_secret_key değişirse bütün
    # oturumlar kapanır. Bu yüzden var olan değer korunur.
    if [ ! -e "secrets/$1" ]; then
        printf '%s' "$2" > "secrets/$1"
        echo "Yazıldı: secrets/$1"
    fi
    # Docker dosyayı container'a aynı izinlerle bağlar ve uygulama orada root değildir. Başka
    # kullanıcıları dışarıda tutan, klasörün kendi iznidir.
    chmod 644 "secrets/$1"
}

if [ -f .env ]; then
    echo ".env zaten var, değiştirilmedi."
else
    write_env "${1:-}" "${2:-443}"
fi

mkdir -p secrets
chmod 700 secrets
write_secret django_secret_key "$(random_hex 48)"
write_secret postgres_password "$(random_hex 24)"
write_secret email_password ""

echo
echo "Hazır. Başlatmak için: docker compose up -d --build"
