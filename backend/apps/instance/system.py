"""What an admin sees of the server, and the test of its email settings."""

import shutil

from celery.exceptions import TimeoutError as ResultTimeoutError
from django.conf import settings
from rest_framework.decorators import api_view, permission_classes
from rest_framework.request import Request
from rest_framework.response import Response

from apps.security.permissions import ADMIN
from config.api import ApiError

from .status import database_answers, redis_answers, worker_answers
from .tasks import send_test_email

# In seconds. The interface gives up after 20.
ANSWER_WITHIN = 15


@api_view(["GET"])
@permission_classes(ADMIN)
def system_status(_request: Request) -> Response:
    redis = redis_answers()
    # The volumes are on the disk of the containers, unless Docker was told otherwise.
    disk = shutil.disk_usage("/")
    return Response(
        {
            "services": {
                "database": database_answers(),
                "redis": redis,
                # Without Redis, asking would only take as long once more.
                "worker": redis and worker_answers(),
            },
            "disk": {"free": disk.free, "total": disk.total},
            "email": bool(settings.EMAIL_HOST),
            # PassBox makes no backups before Phase 7.
            "last_backup": None,
        }
    )


@api_view(["POST"])
@permission_classes(ADMIN)
def try_email(request: Request) -> Response:
    """Sends an email to the admin's own address. If that fails, the answer says why."""
    if not settings.EMAIL_HOST:
        raise ApiError("email_not_set_up", 409)
    if not worker_answers():
        raise ApiError("worker_unavailable", 409)
    # A task that has waited for too long is dropped. Otherwise a busy worker would still send the
    # email after the admin was told that it did not work.
    result = send_test_email.apply_async([request.user.email], expires=ANSWER_WITHIN)
    try:
        problem = result.get(timeout=ANSWER_WITHIN)
    except ResultTimeoutError:
        raise ApiError("worker_unavailable", 409) from None
    return Response(status=204) if problem is None else Response(problem, status=409)
