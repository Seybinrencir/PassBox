import logging

from django.core.cache import cache
from django.db import Error as DatabaseError
from django.db import connection
from redis.exceptions import RedisError
from rest_framework.decorators import api_view, authentication_classes, permission_classes
from rest_framework.permissions import AllowAny
from rest_framework.response import Response

logger = logging.getLogger(__name__)


@api_view(["GET"])
@authentication_classes([])
@permission_classes([AllowAny])
def health(_request) -> Response:
    """Docker healthcheck'i ve dış izleme için. Herkese açıktır, neyin bozuk olduğunu söylemez."""
    try:
        with connection.cursor() as cursor:
            cursor.execute("SELECT 1")
        cache.get("health")
    except DatabaseError, RedisError:
        logger.exception("Sağlık denetimi başarısız")
        return Response({"status": "error"}, status=503)
    return Response({"status": "ok"})
