"""Creates accounts. Nothing else does, so there is no user without a vault."""

from datetime import datetime

from django.contrib.auth.hashers import make_password
from django.core.cache import cache
from django.db import IntegrityError, transaction
from django.http import HttpRequest
from django.utils import timezone

from apps.audit.history import Event, record
from apps.instance.models import InstanceSettings
from apps.security.lockout import client_address
from apps.security.models import RecoveryKit, hash_recovery_key
from apps.vault.models import Vault, VaultKey
from config.api import ApiError

from .models import Invite, PendingRegistration, User

Mode = InstanceSettings.RegistrationMode
PUBLIC_PER_CLIENT_AND_HOUR = 30


def hash_keys(data: dict) -> dict:
    """Replaces the two authentication keys of the request with their hashes."""
    return {
        "password": make_password(data["auth_key"]),
        "recovery_key_hash": hash_recovery_key(data["recovery_auth_key"]),
        "kdf_salt": data["kdf_salt"],
        "kdf_params": data["kdf_params"],
        "vault_id": str(data["vault_id"]),
        "vault_keys": data["vault_keys"],
    }


def check_mode(invite: Invite | None) -> None:
    """Refuses what the registration mode does not allow. `invite` is None in public mode."""
    if invite and invite.is_admin:
        # Only the create_admin_invite command makes these. They work in every mode, so the person
        # who runs the server can always create an admin.
        return
    allowed = (Mode.INVITE, Mode.PUBLIC) if invite else (Mode.PUBLIC,)
    if InstanceSettings.current().effective_registration_mode not in allowed:
        raise ApiError("registration_closed", 403)


def limit_public_registrations(request: HttpRequest, email: str) -> None:
    """Each one sends an email to an address that anyone can type, so PassBox must not become a
    tool for flooding mailboxes. The answer does not depend on whether the address is registered."""
    hour = int(timezone.now().timestamp()) // 3600
    # In Redis, because the database would keep the addresses of visitors.
    key = f"public-registrations:{hour}:{client_address(request)}"
    cache.add(key, 0, timeout=2 * 3600)
    waiting = PendingRegistration.objects.filter(email=email, expires_at__gt=timezone.now())
    if (
        cache.incr(key) > PUBLIC_PER_CLIENT_AND_HOUR
        or waiting.count() >= PendingRegistration.MAX_PER_ADDRESS
    ):
        raise ApiError("too_many_requests", 429)


def create_account(
    invite: Invite | None,
    data: dict,
    *,
    email: str = "",
    email_verified_at: datetime | None = None,
    request: HttpRequest | None = None,
) -> None:
    """`email` is the address if there is no invite. `request` is the one of the browser that
    registers, which its first login will not call a new device."""
    with transaction.atomic():
        is_admin = False
        if invite:
            # Locked, so that two requests at the same time cannot use the same invite.
            invite = Invite.objects.open().select_for_update().filter(pk=invite.pk).first()
            if invite is None:
                raise ApiError("invite_invalid")
            email, is_admin = invite.email, invite.is_admin
        # Again, because the mode can change while a registration waits for its code.
        check_mode(invite)
        try:
            with transaction.atomic():
                user = User.objects.create(
                    email=email,
                    email_verified_at=email_verified_at,
                    password=data["password"],
                    kdf_salt=data["kdf_salt"],
                    kdf_params=data["kdf_params"],
                    is_staff=is_admin,
                )
        except IntegrityError:
            # The address has got an account meanwhile, perhaps at this very moment.
            raise ApiError("invite_invalid" if invite else "code_expired") from None
        RecoveryKit.objects.create(user=user, auth_key_hash=data["recovery_key_hash"])
        vault = Vault.objects.create(id=data["vault_id"], owner=user)
        VaultKey.objects.bulk_create(VaultKey(vault=vault, **key) for key in data["vault_keys"])

        if invite:
            invite.used_at = timezone.now()
            invite.save(update_fields=["used_at"])
            invite.registrations.all().delete()
        Invite.objects.filter(email=email, used_at=None).delete()
        if request is not None:
            record(request, user, Event.REGISTERED)
