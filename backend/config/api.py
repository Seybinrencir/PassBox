"""What all endpoints share: error codes, the CSRF check and the validation of bytes."""

import base64
import logging
import uuid

from rest_framework import authentication, exceptions, serializers
from rest_framework.request import Request
from rest_framework.response import Response

logger = logging.getLogger(__name__)


class ApiError(exceptions.APIException):
    """An expected failure. The interface picks the text by the code."""

    def __init__(self, code: str, status: int = 400) -> None:
        super().__init__(code, code)
        self.status_code = status


def exception_handler(exc: Exception, context: dict) -> Response | None:
    """Answers with a code and never repeats a rejected value, because it can be a key."""
    # Not at the top of the file: DRF loads this module while it is still loading its views.
    from rest_framework.views import exception_handler as default_handler

    response = default_handler(exc, context)
    if response is None:
        return None
    if isinstance(exc, exceptions.ValidationError):
        response.data = {"code": "invalid", "fields": sorted(exc.detail)}
    else:
        response.data = {"code": response.data["detail"].code}
    return response


class SessionAuthentication(authentication.SessionAuthentication):
    """Checks the CSRF token on every request that changes data.

    DRF alone skips requests without a session, and login is exactly such a request.
    """

    def authenticate(self, request: Request) -> tuple | None:
        self.enforce_csrf(request)
        user = request._request.user
        return (user, None) if user.is_authenticated else None

    def enforce_csrf(self, request: Request) -> None:
        try:
            super().enforce_csrf(request)
        except exceptions.PermissionDenied as error:
            # Helps the person who runs the server, for example if the port in .env is wrong.
            logger.warning("%s (%s)", error.detail, request.path)
            raise ApiError("csrf_failed", 403) from None

    def authenticate_header(self, _request: Request) -> str:
        """With this header, a request without a session gets 401 instead of 403."""
        return "Session"


class Base64Field(serializers.CharField):
    """Bytes of a fixed length, kept as text. Only their standard spelling is accepted."""

    def __init__(self, length: int, **kwargs) -> None:
        super().__init__(trim_whitespace=False, **kwargs)
        self.length = length

    def accepts(self, size: int) -> bool:
        return size == self.length

    def to_internal_value(self, data) -> str:
        text = super().to_internal_value(data)
        try:
            value = base64.b64decode(text, validate=True)
        except ValueError:
            self.fail("invalid")
        if not self.accepts(len(value)) or base64.b64encode(value).decode() != text:
            self.fail("invalid")
        return text


class UuidField(serializers.UUIDField):
    """Only the spelling that goes into the AAD (docs/crypto.md): lowercase, with dashes."""

    def to_internal_value(self, data) -> uuid.UUID:
        value = super().to_internal_value(data)
        if str(value) != data:
            self.fail("invalid", value=data)
        return value


def validated(
    serializer_class: type[serializers.Serializer], request: Request, *, query: bool = False
) -> dict:
    """The data of the request body, or of the query string if `query` is set."""
    serializer = serializer_class(data=request.query_params if query else request.data)
    serializer.is_valid(raise_exception=True)
    return serializer.validated_data
