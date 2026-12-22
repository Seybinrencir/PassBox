from rest_framework.decorators import api_view, authentication_classes, permission_classes
from rest_framework.permissions import AllowAny
from rest_framework.response import Response

from .status import database_answers, redis_answers


@api_view(["GET"])
@authentication_classes([])
@permission_classes([AllowAny])
def health(_request) -> Response:
    """For Docker's health check and external monitoring. Public, so it does not say what broke."""
    if database_answers() and redis_answers():
        return Response({"status": "ok"})
    return Response({"status": "error"}, status=503)
