#!/bin/sh
# Replaces all data of PassBox with a backup. It also works on a new, empty server.
#
#   sh scripts/restore.sh           shows the backups on this server and in the storage
#   sh scripts/restore.sh <name>    restores one of them
#   sh scripts/restore.sh <file>    restores a file, for example one that you downloaded yourself
set -eu

fail() {
    echo "$1" >&2
    exit 1
}

name=${1:-}
file=
if [ -f "$name" ]; then
    file=$(cd "$(dirname "$name")" && pwd)/$(basename "$name")
    name=$(basename "$name")
    case "$name" in
        passbox-*.dump.age) ;;
        *) fail "Give the file the name that it had: passbox-<address>-<time>.dump.age" ;;
    esac
fi
cd "$(dirname "$0")/.."
[ -f .env ] || fail "The file .env is missing, run scripts/setup.sh first."

# A container of its own, because worker is stopped during the restore.
worker() {
    docker compose run --rm --no-deps -T worker "$@"
}

ask() {
    printf '%s ' "$1"
    read -r answer || fail "There was no answer. Nothing was changed."
}

docker compose up -d --wait db < /dev/null
if [ -z "$name" ]; then
    echo
    worker python manage.py list_backups < /dev/null
    echo
    echo "To restore one of them: sh scripts/restore.sh <name>"
    exit
fi

cat <<TEXT

This replaces all accounts and vaults with the ones in the backup
$name
Everything that was changed after it is lost, and everyone has to log in again. To be able to come
back to what is there now, run scripts/backup.sh first.

TEXT
ask "Type yes to go on:"
[ "$answer" = yes ] || fail "Nothing was changed."
if [ -t 0 ]; then
    # The terminal must show the input again, also after Ctrl+C.
    trap 'stty echo' EXIT
    trap 'exit 1' INT TERM
    stty -echo
fi
ask "Private key of the backups (is not shown while you type):"
if [ -t 0 ]; then
    stty echo
    trap - EXIT INT TERM
fi
echo

if [ -n "$file" ]; then
    worker sh -c 'cat > "/backups/$0"' "$name" < "$file"
fi
docker compose stop web worker beat < /dev/null
restored=yes
# printf belongs to the shell, so the key does not show up among the running programs.
printf '%s\n' "$answer" | worker python manage.py restore_backup "$name" || restored=no
# Also after a failed restore: the old data is still there.
docker compose up -d --wait < /dev/null
[ "$restored" = yes ] || exit 1
echo
echo "PassBox runs again, with the data of the backup."
