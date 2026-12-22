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
# manage.py defaults to dev; the image must never start with the development settings.
ENV DJANGO_SETTINGS_MODULE=config.settings.prod
# The upgrade brings the security fixes that are newer than the base image. The two packages are for
# the backups; pg_dump must not be older than the server in docker-compose.yml. Nothing is installed
# in a running container, so pip and the old packages that it contains are not needed.
RUN apt-get update \
    && apt-get upgrade --yes \
    && apt-get install --yes --no-install-recommends age postgresql-client-17 \
    && rm -r /var/lib/apt/lists/* \
    && pip uninstall --yes --root-user-action ignore pip
# On the first start, the volume of the backups takes the owner of the folder from here.
RUN useradd --system --uid 10001 --no-create-home --shell /usr/sbin/nologin passbox \
    && install -d -o passbox -g nogroup /backups
WORKDIR /app
COPY --from=build /opt/venv /opt/venv
COPY . .
USER passbox
CMD ["sh", "-c", "python manage.py migrate --noinput && exec gunicorn config.wsgi"]
