from django.contrib import auth
from rest_framework.request import Request

from config.api import ApiError


def confirm_password(request: Request, auth_key: str) -> None:
    """Refuses the request unless the login key is that of the user who is logged in.

    Checked like a login, so that wrong keys count toward the lockout: an open session is not
    enough to guess the password.
    """
    # The original request, because django-axes and the middleware do not see DRF's wrapper.
    user = auth.authenticate(request._request, email=request.user.email, password=auth_key)
    if user is None or user.pk != request.user.pk:
        raise ApiError("invalid_credentials")
