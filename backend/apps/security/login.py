"""The second step of a login with 2FA, between the right login key and an open session."""

from datetime import timedelta

from django.contrib import auth
from django.http import HttpRequest
from django.utils import timezone
from django.utils.crypto import constant_time_compare

from apps.accounts.models import User

PENDING = "two_factor_login"
PENDING_FOR = timedelta(minutes=5)
MAX_FAILURES = 5


def replace_session(request: HttpRequest) -> None:
    """Before a step that leads to a login: whoever was logged in here is logged out, and the
    session gets a new key either way."""
    if request.user.is_authenticated:
        auth.logout(request)
    else:
        request.session.cycle_key()


def start_pending_login(request: HttpRequest, user: User) -> None:
    """The session waits for the code. Until then it is not logged in, so no endpoint that needs
    a session answers it, and the encrypted VEK is not given out."""
    replace_session(request)
    request.session[PENDING] = {
        "user": str(user.pk),
        # If the password changes meanwhile, the old one does not lead to a session.
        "hash": user.get_session_auth_hash(),
        "until": (timezone.now() + PENDING_FOR).timestamp(),
        "failures": 0,
    }


def end_pending_login(request: HttpRequest) -> None:
    request.session.pop(PENDING, None)


def pending_login(request: HttpRequest) -> tuple[User, dict] | None:
    """The user whose code the session waits for, or None if the login has to start over."""
    pending = request.session.get(PENDING)
    if not pending or pending["until"] < timezone.now().timestamp():
        end_pending_login(request)
        return None
    user = User.objects.filter(pk=pending["user"], is_active=True).first()
    if user is None or not constant_time_compare(user.get_session_auth_hash(), pending["hash"]):
        end_pending_login(request)
        return None
    return user, pending
