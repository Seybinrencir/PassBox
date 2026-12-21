"""Replacing what opens the vault: a copy of the VEK and the verification of the Recovery Key."""

from django.utils import timezone

from apps.accounts.models import User
from apps.vault.models import VaultKey

from .models import RecoveryKit, hash_recovery_key


def replace_vault_key(user: User, copy: dict) -> None:
    """Writes the new copy of the VEK in place of the one of the same kind."""
    changed = VaultKey.objects.filter(vault__owner=user, kind=copy["kind"]).update(
        version=copy["version"], nonce=copy["nonce"], wrapped_key=copy["wrapped_key"]
    )
    if changed != 1:
        raise RuntimeError(f"The {copy['kind']} copy of the vault key is missing.")


def replace_recovery_key(user: User, auth_key: str) -> None:
    """From now on, only the Recovery Key that this verification key comes from is accepted."""
    changed = RecoveryKit.objects.filter(user=user).update(
        auth_key_hash=hash_recovery_key(auth_key), created_at=timezone.now()
    )
    if changed != 1:
        raise RuntimeError("The recovery kit is missing.")
