"""Whether the services that web depends on answer."""

import logging

from celery import current_app
from django.conf import settings
from django.core.cache import cache
from django.db import Error as DatabaseError
from django.db import connection
from redis.exceptions import RedisError

logger = logging.getLogger(__name__)


def database_answers() -> bool:
    try:
        with connection.cursor() as cursor:
            cursor.execute("SELECT 1")
    except DatabaseError:
        logger.exception("PostgreSQL does not answer")
        return False
    return True


def redis_answers() -> bool:
    try:
        cache.get("health")
    except RedisError:
        logger.exception("Redis does not answer")
        return False
    return True


def worker_answers() -> bool:
    """Asks the main process of worker, which answers also while all its tasks are busy."""
    if settings.CELERY_TASK_ALWAYS_EAGER:
        return True  # Development has no worker. Tasks run inside the request.
    # The question goes through Redis. Without it, Celery would try for much longer.
    return redis_answers() and bool(current_app.control.ping(timeout=1, limit=1))
