# syntax=docker/dockerfile:1
FROM ghcr.io/astral-sh/uv:0.13.14 AS uv

FROM python:3.14-slim-trixie AS build
COPY --from=uv /uv /usr/local/bin/uv
ENV UV_COMPILE_BYTECODE=1 UV_LINK_MODE=copy UV_PYTHON_DOWNLOADS=never UV_PROJECT_ENVIRONMENT=/opt/venv
WORKDIR /app
COPY pyproject.toml uv.lock ./
RUN --mount=type=cache,target=/root/.cache/uv uv sync --locked --no-dev

FROM python:3.14-slim-trixie
ENV PATH=/opt/venv/bin:$PATH PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1
# manage.py'nin varsayılanı dev'dir; imaj hiçbir koşulda geliştirme ayarlarıyla açılmamalı.
ENV DJANGO_SETTINGS_MODULE=config.settings.prod
RUN useradd --system --uid 10001 --no-create-home --shell /usr/sbin/nologin passbox
WORKDIR /app
COPY --from=build /opt/venv /opt/venv
COPY . .
USER passbox
CMD ["sh", "-c", "python manage.py migrate --noinput && exec gunicorn config.wsgi"]
