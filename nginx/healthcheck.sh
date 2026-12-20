#!/bin/sh
# Connects to PassBox like a request from outside. If no certificate was obtained, the container
# looks unhealthy, so the problem can be seen in the output of docker compose ps.
if [ "$PASSBOX_TLS" = proxy ]; then
    set -- --connect-to "::127.0.0.1:8080" "http://$PASSBOX_HOST/"
else
    set -- --insecure --connect-to "::127.0.0.1:443" "https://$PASSBOX_HOST/"
fi
exec curl --fail --silent --show-error --max-time 4 --output /dev/null "$@"
