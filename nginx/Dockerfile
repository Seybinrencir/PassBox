# syntax=docker/dockerfile:1
FROM node:26-slim AS frontend
WORKDIR /src
COPY frontend/package.json frontend/package-lock.json frontend/.npmrc ./
RUN --mount=type=cache,target=/root/.npm npm ci --no-fund --no-audit
COPY frontend/ ./
RUN npm run build

FROM nginx:1.30-alpine
# ACME modülü worker süreçlerinde çalışır. Volume, sahipliğini ilk açılışta bu klasörden alır.
RUN rm /etc/nginx/conf.d/default.conf && install -d -o nginx -g nginx -m 0700 /var/lib/nginx-acme
COPY nginx/nginx.conf /etc/nginx/nginx.conf
COPY nginx/snippets/ /etc/nginx/snippets/
COPY nginx/templates/ /etc/nginx/templates/
COPY --chmod=755 nginx/entrypoint.d/ /docker-entrypoint.d/
COPY --from=frontend /src/dist/ /usr/share/nginx/html/
