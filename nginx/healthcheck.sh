#!/bin/sh
# PassBox'a dışarıdan gelen bir istek gibi bağlanır. Sertifika alınamadıysa container sağlıksız
# görünür; sorun docker compose ps çıktısından anlaşılır.
if [ "$PASSBOX_TLS" = proxy ]; then
    set -- --connect-to "::127.0.0.1:8080" "http://$PASSBOX_HOST/"
else
    set -- --insecure --connect-to "::127.0.0.1:443" "https://$PASSBOX_HOST/"
fi
exec curl --fail --silent --show-error --max-time 4 --output /dev/null "$@"
