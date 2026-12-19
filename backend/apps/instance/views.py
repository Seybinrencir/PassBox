import logging

from django.core.cache import cache
from django.db import DatabaseError, connection
from redis.exceptions import RedisError
from rest_framework.permissions import AllowAny
from rest_framework.response import Response
from rest_framework.views import APIView

logger = logging.getLogger(__name__)


class HealthView(APIView):
    """Docker healthcheck ve dış izleme için. Hangi servisin düştüğünü yalnızca log söyler."""

    authentication_classes = ()
    permission_classes = (AllowAny,)

    def get(self, _request) -> Response:
        try:
            with connection.cursor() as cursor:
                cursor.execute("SELECT 1")
            cache.get("health")
        except DatabaseError, RedisError:
            logger.exception("Sağlık denetimi başarısız")
            return Response({"status": "unavailable"}, status=503)
        return Response({"status": "ok"})
