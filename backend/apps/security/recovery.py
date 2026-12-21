"""Recovery with the Recovery Key: the checks, and what the session holds until the new password."""

import re
import uuid
from datetime import timedelta

from django.db.models import F
from django.http import HttpRequest
from django.utils import timezone
from django.utils.crypto import constant_time_compare

from apps.accounts.models import EmailCode, User
from config.api import ApiError

from .login import replace_session
from .models import RecoveryKit, hash_recovery_key

RECOVERY = "recovery"
RECOVERY_FOR = timedelta(minutes=15)


def check_email_code(verification: uuid.UUID | None, email: str, typed: str) -> EmailCode:
    """The code sent to the address. Counted before the comparison, so that requests sent at the
    same time do not get extra attempts."""
    counted = EmailCode.objects.filter(
        pk=verification,
        email=email,
        expires_at__gt=timezone.now(),
        attempts__lt=EmailCode.MAX_ATTEMPTS,
    ).update(attempts=F("attempts") + 1)
    found = EmailCode.objects.filter(pk=verification).first() if counted else None
    if found is None:
        raise ApiError("code_expired")
    if not constant_time_compare(re.sub(r"[\s-]", "", typed), found.code):
        raise ApiError("code_invalid")
    return found


def check_recovery_key(email: str, auth_key: str) -> RecoveryKit | None:
    """The kit of the account if the key is right. The same work whether the address has an
    account or not."""
    kit = (
        RecoveryKit.objects.select_related("user")
        .filter(user__email=email, user__is_active=True)
        .first()
    )
    expected = kit.auth_key_hash if kit else "0" * 64
    right = constant_time_compare(hash_recovery_key(auth_key), expected)
    return kit if right else None


def begin_recovery(request: HttpRequest, kit: RecoveryKit) -> None:
    """From now on, this session may choose the new Master Password for 15 minutes."""
    replace_session(request)
    request.session[RECOVERY] = {
        "user": str(kit.user_id),
        # A Recovery Key renewed meanwhile ends the recovery.
        "kit": kit.auth_key_hash,
        "until": (timezone.now() + RECOVERY_FOR).timestamp(),
    }


def end_recovery(request: HttpRequest) -> None:
    request.session.pop(RECOVERY, None)


def recovering_user(request: HttpRequest) -> User | None:
    """Locked, so that a password change at the same time waits. Inside a transaction."""
    state = request.session.get(RECOVERY)
    if not state or state["until"] < timezone.now().timestamp():
        end_recovery(request)
        return None
    user = User.objects.select_for_update().filter(pk=state["user"], is_active=True).first()
    kit = RecoveryKit.objects.filter(user=user).first() if user else None
    if kit is None or not constant_time_compare(kit.auth_key_hash, state["kit"]):
        end_recovery(request)
        return None
    return user
