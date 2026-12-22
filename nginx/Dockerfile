# syntax=docker/dockerfile:1
# The files are the same for every architecture, so this never needs an emulator.
FROM --platform=$BUILDPLATFORM node:26-slim AS frontend
WORKDIR /src
COPY frontend/package.json frontend/package-lock.json frontend/.npmrc ./
RUN --mount=type=cache,target=/root/.npm npm ci --no-fund --no-audit
COPY frontend/ ./
RUN npm run build

FROM nginx:1.30-alpine
# The upgrade brings the security fixes that are newer than the base image; nginx itself keeps its
# version. openssl creates PassBox's own certificate in "own" mode.
RUN apk upgrade --no-cache \
    && apk add --no-cache openssl \
    && rm /etc/nginx/conf.d/default.conf
# On the first start, the volume takes the folders and their owners from here. nginx writes only to
# the one of the ACME module; certificate.sh fills the other one as root.
RUN install -d /var/lib/passbox \
    && install -d -o nginx -g nginx -m 0700 /var/lib/passbox/acme \
    && install -d -g nginx -m 0750 /var/lib/passbox/own
COPY nginx/nginx.conf /etc/nginx/nginx.conf
COPY nginx/snippets/ /etc/nginx/snippets/
COPY nginx/templates/ /etc/nginx/templates/
COPY --chmod=755 nginx/entrypoint.d/ /docker-entrypoint.d/
COPY --chmod=755 nginx/certificate.sh /usr/local/bin/passbox-certificate
COPY --chmod=755 nginx/healthcheck.sh /usr/local/bin/passbox-healthcheck
COPY --from=frontend /src/dist/ /usr/share/nginx/html/
USER nginx
