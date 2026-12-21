"""Creates accounts. Nothing else does, so there is no user without a vault."""

from datetime import datetime

from django.contrib.auth.hashers import make_password
from django.db import transaction
from django.http import HttpRequest
from django.utils import timezone

from apps.audit.history import Event, record
from apps.security.models import RecoveryKit, hash_recovery_key
from apps.vault.models import Vault, VaultKey
from config.api import ApiError

from .models import Invite, User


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


def create_account(
    invite: Invite,
    data: dict,
    *,
    email_verified_at: datetime | None = None,
    request: HttpRequest | None = None,
) -> None:
    """`request` is the one of the browser that registers, which its first login will not call a new
    device."""
    with transaction.atomic():
        # Locked, so that two requests at the same time cannot use the same invite.
        locked = Invite.objects.open().select_for_update().filter(pk=invite.pk).first()
        if locked is None or User.objects.filter(email=locked.email).exists():
            raise ApiError("invite_invalid")
        user = User.objects.create(
            email=locked.email,
            email_verified_at=email_verified_at,
            password=data["password"],
            kdf_salt=data["kdf_salt"],
            kdf_params=data["kdf_params"],
            is_staff=locked.is_admin,
        )
        RecoveryKit.objects.create(user=user, auth_key_hash=data["recovery_key_hash"])
        vault = Vault.objects.create(id=data["vault_id"], owner=user)
        VaultKey.objects.bulk_create(VaultKey(vault=vault, **key) for key in data["vault_keys"])

        locked.used_at = timezone.now()
        locked.save(update_fields=["used_at"])
        locked.registrations.all().delete()
        Invite.objects.filter(email=locked.email, used_at=None).delete()
        if request is not None:
            record(request, user, Event.REGISTERED)
