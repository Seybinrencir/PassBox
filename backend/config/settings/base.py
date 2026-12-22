"""Settings shared by all environments."""

from datetime import timedelta
from pathlib import Path

from celery.schedules import crontab

from config.env import choice, env

INSTALLED_APPS = [
    # Before django.contrib.auth, so that its createsuperuser and changepassword are replaced.
    "apps.accounts",
    "apps.audit",
    "apps.instance",
    "apps.security",
    "apps.vault",
    "django.contrib.contenttypes",
    "django.contrib.auth",
    "django.contrib.sessions",
    "axes",
    "rest_framework",
]

MIDDLEWARE = [
    "django.middleware.security.SecurityMiddleware",
    "django.contrib.sessions.middleware.SessionMiddleware",
    "django.middleware.common.CommonMiddleware",
    "django.middleware.csrf.CsrfViewMiddleware",
    "django.contrib.auth.middleware.AuthenticationMiddleware",
    "apps.security.middleware.SessionListMiddleware",
    "django.middleware.clickjacking.XFrameOptionsMiddleware",
    "axes.middleware.AxesMiddleware",
]

ROOT_URLCONF = "config.urls"
WSGI_APPLICATION = "config.wsgi.application"

DATABASES = {
    "default": {
        "ENGINE": "django.db.backends.postgresql",
        "HOST": env("POSTGRES_HOST", "127.0.0.1"),
        "PORT": env("POSTGRES_PORT", "5432"),
        "NAME": "passbox",
        "USER": "passbox",
        "CONN_MAX_AGE": 60,
        "CONN_HEALTH_CHECKS": True,
        "OPTIONS": {"connect_timeout": 5},
    }
}
DEFAULT_AUTO_FIELD = "django.db.models.BigAutoField"

REDIS_URL = env("REDIS_URL", "redis://127.0.0.1:6379")
CACHES = {
    "default": {
        "BACKEND": "django.core.cache.backends.redis.RedisCache",
        "LOCATION": f"{REDIS_URL}/1",
        "OPTIONS": {"socket_connect_timeout": 3, "socket_timeout": 3},
    }
}

AUTH_USER_MODEL = "accounts.User"
# The server never sees the Master Password, so its strength can only be checked in the browser.
AUTH_PASSWORD_VALIDATORS = []
PASSWORD_HASHERS = ["apps.security.hashers.LoginKeyHasher"]
AUTHENTICATION_BACKENDS = [
    "axes.backends.AxesStandaloneBackend",
    "django.contrib.auth.backends.ModelBackend",
]
SESSION_COOKIE_AGE = 7 * 24 * 60 * 60

# Five failures of one address for one email lock that pair out for 15 minutes. Counting the email
# alone would let anyone lock out somebody else.
AXES_FAILURE_LIMIT = 5
AXES_COOLOFF_TIME = timedelta(minutes=15)
AXES_LOCKOUT_PARAMETERS = [["username", "ip_address"]]
AXES_CLIENT_IP_CALLABLE = "apps.security.lockout.client_address"
AXES_LOCKOUT_CALLABLE = "apps.security.lockout.lockout_response"
AXES_RESET_ON_SUCCESS = True
# Further attempts do not make the lockout longer.
AXES_RESET_COOL_OFF_ON_FAILURE_DURING_LOCKOUT = False
# Redis forgets the counters by itself; the database would keep the addresses of visitors.
AXES_HANDLER = "axes.handlers.cache.AxesCacheHandler"
AXES_VERBOSE = False

REST_FRAMEWORK = {
    "DEFAULT_AUTHENTICATION_CLASSES": ["config.api.SessionAuthentication"],
    # A new endpoint is closed unless it is explicitly declared public.
    "DEFAULT_PERMISSION_CLASSES": [
        "rest_framework.permissions.IsAuthenticated",
        "apps.security.permissions.HasMandatoryTwoFactor",
    ],
    "DEFAULT_PARSER_CLASSES": ["rest_framework.parsers.JSONParser"],
    "DEFAULT_RENDERER_CLASSES": ["rest_framework.renderers.JSONRenderer"],
    "DEFAULT_METADATA_CLASS": None,
    "EXCEPTION_HANDLER": "config.api.exception_handler",
}

TIME_ZONE = "UTC"
USE_TZ = True

EMAIL_HOST = env("EMAIL_HOST", "")
EMAIL_PORT = int(env("EMAIL_PORT", "587"))
EMAIL_HOST_USER = env("EMAIL_HOST_USER", "")
# Only these three are accepted, so that a misspelled value does not send email unencrypted.
EMAIL_SECURITY = choice("EMAIL_SECURITY", "starttls", ("starttls", "tls", "none"))
EMAIL_USE_TLS = EMAIL_SECURITY == "starttls"
EMAIL_USE_SSL = EMAIL_SECURITY == "tls"
EMAIL_TIMEOUT = 15
DEFAULT_FROM_EMAIL = env("EMAIL_FROM", "PassBox <passbox@localhost>")

CELERY_BROKER_URL = f"{REDIS_URL}/0"
CELERY_BROKER_CONNECTION_RETRY_ON_STARTUP = True
CELERY_RESULT_BACKEND = f"{REDIS_URL}/0"
# Development, which has no worker, runs the tasks inside the request instead.
CELERY_TASK_ALWAYS_EAGER = False
# A task whose result is awaited turns this off for itself.
CELERY_TASK_IGNORE_RESULT = True
CELERY_RESULT_EXPIRES = 300
CELERY_TASK_TIME_LIMIT = 120
CELERY_BEAT_SCHEDULE = {
    "heartbeat": {"task": "apps.instance.tasks.heartbeat", "schedule": 60},
    "cleanup": {"task": "apps.instance.tasks.cleanup", "schedule": crontab(hour=3, minute=0)},
    "backup": {"task": "apps.instance.tasks.daily_backup", "schedule": crontab(minute=5)},
}

# scripts/backup.sh fills these in. Without the public key there are no backups.
BACKUP_PUBLIC_KEY = env("BACKUP_PUBLIC_KEY", "")
# The address of a bucket at Backblaze B2 or Cloudflare R2, optional.
BACKUP_STORAGE = env("BACKUP_STORAGE", "")
BACKUP_STORAGE_KEY_ID = env("BACKUP_STORAGE_KEY_ID", "")
BACKUP_STORAGE_KEY = ""
BACKUP_FOLDER = Path("/backups")

LOGGING = {
    "version": 1,
    "disable_existing_loggers": False,
    "formatters": {"line": {"format": "{asctime} {levelname} {name} {message}", "style": "{"}},
    "handlers": {"console": {"class": "logging.StreamHandler", "formatter": "line"}},
    "root": {"handlers": ["console"], "level": "INFO"},
    # With DEBUG off, Django by default sends errors to an email address instead of the console.
    "loggers": {"django": {"handlers": ["console"], "level": "INFO", "propagate": False}},
}
