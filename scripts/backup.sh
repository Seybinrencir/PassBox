#!/bin/sh
# Backs up the database of PassBox. Once this is set up, PassBox does it by itself every day.
#
#   sh scripts/backup.sh setup    creates the keys and asks where the copies go
#   sh scripts/backup.sh          makes a backup now
set -eu
cd "$(dirname "$0")/.."

fail() {
    echo "$1" >&2
    exit 1
}

# In worker, without the input: that belongs to the questions below.
worker() {
    docker compose exec -T worker "$@" < /dev/null
}

ask() {
    printf '%s ' "$1"
    read -r answer || fail "There was no answer. Nothing was changed."
}

ask_secret() {
    if [ -t 0 ]; then
        # The terminal must show the input again, also after Ctrl+C.
        trap 'stty echo' EXIT
        trap 'exit 1' INT TERM
        stty -echo
    fi
    ask "$1 (is not shown while you type):"
    if [ -t 0 ]; then
        stty echo
        trap - EXIT INT TERM
    fi
    echo
}

value_of() {
    sed -n "s/^$1=//p" .env | tail -n 1
}

set_env() {
    # In the environment, because awk would change some characters of a value in its options.
    NAME=$1 VALUE=$2 awk '
        function line() { if (!done) print ENVIRON["NAME"] "=" ENVIRON["VALUE"]; done = 1 }
        index($0, ENVIRON["NAME"] "=") == 1 { line(); next }
        { print }
        END { line() }
    ' .env > .env.new
    # Not mv, so that the file keeps its owner and its permissions.
    cat .env.new > .env
    rm .env.new
}

create_keys() {
    keys=$(worker age-keygen 2> /dev/null)
    public_key=$(printf '%s\n' "$keys" | sed -n 's/^# public key: //p')
    cat <<TEXT

This is the private key of the backups. Without it, nobody can open them.

    $(printf '%s\n' "$keys" | grep '^AGE-SECRET-KEY-1')

PassBox does not store it and shows it only now. Keep it outside of this server, for example on
paper. A place in this PassBox is not enough: you need the key when this PassBox is lost.

TEXT
    ask "Type yes when you have stored it:"
    [ "$answer" = yes ] || fail "Nothing was changed."
}

# With an example of the endpoint and what the provider calls the two parts of the key.
ask_storage() {
    ask "Endpoint, for example $1:"
    endpoint=${answer#https://}
    ask "Name of the bucket:"
    storage=https://${endpoint%%/*}/$answer
    ask "$2:"
    key_id=$answer
    ask_secret "$3"
    key=$answer
    # Docker gives characters such as $ in .env a meaning of their own. Neither of the two has them.
    case "$storage$key_id" in
        *[!A-Za-z0-9.:/_=+-]*) fail "One of the answers has a character that cannot be right. Nothing was changed." ;;
    esac
}

setup() {
    public_key=$(value_of BACKUP_PUBLIC_KEY)
    if [ -n "$public_key" ]; then
        echo "PassBox already has a public key for the backups: $public_key"
        ask "Replace it? The backups until now still need the old private key. [y/N]"
        case "$answer" in
            [yY]*) public_key= ;;
        esac
    fi
    [ -n "$public_key" ] || create_keys

    cat <<TEXT

PassBox keeps the backups on this server. If the server is lost, they are lost as well, unless
there is a copy somewhere else. The copies are encrypted. Where should they go?

    1  Backblaze B2
    2  Cloudflare R2
    3  Nowhere

TEXT
    ask "1, 2 or 3:"
    storage='' key_id='' key=''
    case "$answer" in
        1)
            echo "You need a private bucket and an application key with Read and Write access to it."
            ask_storage s3.eu-central-003.backblazeb2.com keyID applicationKey
            ;;
        2)
            echo "You need a bucket and an R2 API token with Object Read & Write access to it."
            ask_storage "<account ID>.r2.cloudflarestorage.com" "Access Key ID" "Secret Access Key"
            ;;
        3) ;;
        *) fail "Nothing was changed." ;;
    esac

    set_env BACKUP_PUBLIC_KEY "$public_key"
    set_env BACKUP_STORAGE "$storage"
    set_env BACKUP_STORAGE_KEY_ID "$key_id"
    printf '%s' "$key" > secrets/backup_storage_key
    # As in setup.sh: the folder keeps other users out.
    chmod 644 secrets/backup_storage_key

    docker compose up -d --wait < /dev/null
    # It reads the key of the storage when it starts, and Docker does not notice a new one.
    docker compose restart worker < /dev/null
    echo
    if ! worker python manage.py make_backup; then
        fail "The settings are saved, but do not work yet. To change them, run this again."
    fi
    cat <<TEXT

PassBox now makes a backup every day. Two things are not in it, store them somewhere else as well:
the file .env and the folder secrets/.
TEXT
}

[ -f .env ] || fail "The file .env is missing, run scripts/setup.sh first."
worker true || fail "PassBox is not running. Start it first: docker compose up -d"
case "${1:-}" in
    setup) setup ;;
    "")
        [ -n "$(value_of BACKUP_PUBLIC_KEY)" ] || fail "The backups are not set up yet: sh scripts/backup.sh setup"
        worker python manage.py make_backup
        ;;
    *) fail "Usage: sh scripts/backup.sh [setup]" ;;
esac
