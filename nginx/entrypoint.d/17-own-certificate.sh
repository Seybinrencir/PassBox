#!/bin/sh
# PASSBOX_TLS=own: PassBox'un kendi sertifika otoritesini (CA) kurar ve sunucu sertifikasını
# onunla imzalar. CA'yı cihazına bir kez ekleyen kişi uyarı görmez; sunucu sertifikası
# yenilenince de ekleme geçerli kalır.
set -eu
[ "$PASSBOX_TLS" = own ] || exit 0

umask 077
# Adres değişirse yeni bir CA gerekir, eskisi klasöründe kalır.
dir="/var/lib/passbox/own/$PASSBOX_HOST"
mkdir -p "$dir"
cd "$dir"

# CA yalnızca bu adres için geçerlidir. Anahtarı çalınsa bile, onu cihazına eklemiş kişiye başka
# bir site taklit edilemez. İzin verilen tür dışındakiler de ayrıca kapatılır, çünkü listede
# geçmeyen bir tür serbest sayılır.
case "$PASSBOX_HOST" in
    *[!0-9.]*)
        name="DNS:$PASSBOX_HOST"
        limits="permitted;DNS:$PASSBOX_HOST, excluded;IP:0.0.0.0/0.0.0.0, excluded;IP:::/::"
        ;;
    *)
        name="IP:$PASSBOX_HOST"
        limits="permitted;IP:$PASSBOX_HOST/255.255.255.255, permitted;DNS:invalid"
        ;;
esac

if [ ! -s ca.crt ]; then
    openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:P-256 -noenc -days 3650 \
        -keyout ca.key -out ca.crt.new -config /dev/stdin <<CONFIG
[req]
prompt = no
distinguished_name = name
x509_extensions = extensions
[name]
CN = PassBox $PASSBOX_HOST
[extensions]
basicConstraints = critical, CA:TRUE, pathlen:0
keyUsage = critical, keyCertSign
subjectKeyIdentifier = hash
nameConstraints = critical, $limits
CONFIG
    mv ca.crt.new ca.crt
    rm -f server.crt
    echo "PassBox CA'sı üretildi."
fi

# 825 gün, Apple cihazlarının kabul ettiği en uzun süredir. Bir yıldan az kalınca yenilenir.
# Konu alanı (-subj /) bilerek boştur: Windows, alan adı taşımayan sertifikada oradaki metni alan
# adı sayar ve yukarıdaki kısıta uymadığı için geçerli IP sertifikasını da reddeder.
if ! openssl x509 -in server.crt -noout -checkend 31536000 >/dev/null 2>&1; then
    openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:P-256 -noenc -days 825 \
        -CA ca.crt -CAkey ca.key -subj / \
        -keyout server.key -out server.crt.new -config /dev/stdin <<CONFIG
[req]
distinguished_name = name
x509_extensions = extensions
[name]
[extensions]
basicConstraints = critical, CA:FALSE
keyUsage = critical, digitalSignature
extendedKeyUsage = serverAuth
subjectKeyIdentifier = hash
authorityKeyIdentifier = keyid
subjectAltName = critical, $name
CONFIG
    mv server.crt.new server.crt
    echo "Sunucu sertifikası üretildi."
fi

echo "PassBox CA'sının parmak izi: $(openssl x509 -in ca.crt -noout -fingerprint -sha256 | cut -d= -f2)"
