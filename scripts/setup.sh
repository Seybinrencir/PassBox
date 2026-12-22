#!/bin/sh
# Prepares the installation of PassBox: creates the .env file and the secret values.
# Keeps the content of existing files, so running it again is harmless.
#
#   sh scripts/setup.sh 203.0.113.10          with the IP address of the server
#   sh scripts/setup.sh 203.0.113.10 8443     on another port if 443 is taken
#   sh scripts/setup.sh passbox.example.com   with a domain name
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
        "") fail "Usage: sh scripts/setup.sh <IP address or domain name> [HTTPS port]" ;;
        *[!a-z0-9.-]*) fail "Write the address in lowercase, without https:// or a port. Example: 203.0.113.10" ;;
        *[!0-9.]*) tls=letsencrypt ;;
        *)
            echo "$host" | awk -F. '{ for (i = 1; i <= NF; i++) if ($i == "" || $i > 255) exit 1 } NF != 4 { exit 1 }' ||
                fail "$host is not a valid IPv4 address."
            tls=own
            ;;
    esac
    case "$port" in
        *[!0-9]*) fail "The port must be a number: $port" ;;
    esac

    http_port=80
    if [ "$port" != 443 ]; then
        # If 443 is taken, so is 80, and Let's Encrypt gives no certificate without it.
        tls=own http_port=127.0.0.1:0
    fi
    [ "$host" != localhost ] || tls=own

    sed -e "s/^PASSBOX_HOST=.*/PASSBOX_HOST=$host/" \
        -e "s/^PASSBOX_TLS=.*/PASSBOX_TLS=$tls/" \
        -e "s/^PASSBOX_HTTPS_PORT=.*/PASSBOX_HTTPS_PORT=$port/" \
        -e "s/^PASSBOX_HTTP_PORT=.*/PASSBOX_HTTP_PORT=$http_port/" \
        .env.example > .env
    echo "Created .env"
}

write_secret() {
    # A new postgres_password would lock PassBox out of the database, a new django_secret_key
    # would close all sessions, and a new totp_key would break every authenticator app. That is why
    # an existing value is kept, and running this again only adds the files that are missing.
    if [ ! -e "secrets/$1" ]; then
        printf '%s' "$2" > "secrets/$1"
        echo "Created secrets/$1"
    fi
    # Docker mounts the file into the container with the same permissions, and the app is not root
    # there. Other users are kept out by the permissions of the folder.
    chmod 644 "secrets/$1"
}

if [ -f .env ]; then
    echo ".env already exists, it was not changed."
else
    write_env "${1:-}" "${2:-443}"
fi

mkdir -p secrets
chmod 700 secrets
write_secret django_secret_key "$(random_hex 48)"
write_secret postgres_password "$(random_hex 24)"
write_secret email_password ""
write_secret totp_key "$(random_hex 32)"
write_secret backup_storage_key ""

echo
echo "Ready. To start PassBox: docker compose up -d"
