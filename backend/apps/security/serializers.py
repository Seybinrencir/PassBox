from rest_framework import serializers

from apps.accounts.serializers import KdfSettingsSerializer, VaultKeySerializer
from apps.vault.models import VaultKey
from config.api import Base64Field


def of_kind(key: dict, kind: str) -> dict:
    if key["kind"] != kind:
        raise serializers.ValidationError(f"Only a {kind} copy is accepted here.")
    return key


class CodeSerializer(serializers.Serializer):
    """A code of the authenticator app or a backup code, as the user typed it."""

    code = serializers.CharField(max_length=64)


class ConfirmationSerializer(serializers.Serializer):
    """The login key, derived from the Master Password that the user typed again."""

    auth_key = Base64Field(32)


class PasswordChangeSerializer(ConfirmationSerializer, KdfSettingsSerializer):
    """`auth_key` is derived from the old password, the rest belongs to the new one."""

    new_auth_key = Base64Field(32)
    vault_key = VaultKeySerializer()

    def validate_vault_key(self, key: dict) -> dict:
        return of_kind(key, VaultKey.Kind.MASTER)


class RecoveryKeySerializer(ConfirmationSerializer):
    recovery_auth_key = Base64Field(32)
    vault_key = VaultKeySerializer()

    def validate_vault_key(self, key: dict) -> dict:
        return of_kind(key, VaultKey.Kind.RECOVERY)
