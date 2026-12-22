#!/bin/sh
# PASSBOX_TLS=own: creates PassBox's own certificate authority (CA) and signs the server
# certificate with it. Someone who adds the CA to their device once sees no warning, and that does
# not change when the server certificate is renewed.
#
# This runs in the container "certificate", which ends before nginx starts.
set -eu
[ "$PASSBOX_TLS" = own ] || exit 0

# Everything belongs to root at first. The files for nginx follow at the end.
umask 077
# A new address needs a new CA, the old one stays in its folder.
own=/var/lib/passbox/own
dir="$own/$PASSBOX_HOST"
mkdir -p "$dir"
cd "$dir"

# The CA is valid only for this address. Even if its key is stolen, it cannot be used to imitate
# another site to someone who added it to their device. The name types other than the permitted one
# are closed separately, because a type that is not in the list counts as unrestricted.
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
    # The devices show this name. It can have 64 characters, and a domain name can be longer.
    ca_name=$(printf 'PassBox %.56s' "$PASSBOX_HOST")
    openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:P-256 -noenc -days 3650 \
        -keyout ca.key -out ca.crt.new -config /dev/stdin <<CONFIG
[req]
prompt = no
distinguished_name = name
x509_extensions = extensions
[name]
CN = $ca_name
[extensions]
basicConstraints = critical, CA:TRUE, pathlen:0
keyUsage = critical, keyCertSign
subjectKeyIdentifier = hash
nameConstraints = critical, $limits
CONFIG
    mv ca.crt.new ca.crt
    rm -f server.crt
    echo "The PassBox CA was created."
fi

# 825 days is the longest time that Apple devices accept. The certificate is renewed when less than
# a year is left. The subject (-subj /) is empty on purpose: in a certificate without a domain name,
# Windows takes the text there for one, and rejects even a valid IP certificate because that name
# breaks the constraint above.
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
    echo "The server certificate was created."
fi

# nginx runs in this group and only reads. The key of the CA stays with root: whoever breaks into
# nginx cannot sign certificates that the devices of the users would trust.
chgrp nginx "$own" "$dir" ca.crt server.crt server.key
chmod 750 "$own" "$dir"
chmod 640 ca.crt server.crt server.key

echo "Fingerprint of the PassBox CA: $(openssl x509 -in ca.crt -noout -fingerprint -sha256 | cut -d= -f2)"
