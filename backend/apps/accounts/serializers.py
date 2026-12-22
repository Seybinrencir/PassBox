from rest_framework import serializers

from apps.vault.models import VaultKey
from config.api import Base64Field

from .models import normalize_email


class NormalizedEmailField(serializers.EmailField):
    def to_internal_value(self, data) -> str:
        return normalize_email(super().to_internal_value(data))


class EmailSerializer(serializers.Serializer):
    email = NormalizedEmailField(max_length=254)


class LoginSerializer(EmailSerializer):
    auth_key = Base64Field(32)


class KdfParamsSerializer(serializers.Serializer):
    """The limits of docs/crypto.md. The browser would refuse other settings at the next login."""

    algorithm = serializers.ChoiceField(["argon2id"])
    memory_kib = serializers.IntegerField(min_value=19 * 1024, max_value=256 * 1024)
    iterations = serializers.IntegerField(min_value=2, max_value=10)
    parallelism = serializers.IntegerField(min_value=1, max_value=4)


class KdfSettingsSerializer(serializers.Serializer):
    """Also used for output: PostgreSQL changes the order of JSON keys, and a different order would
    tell the settings of a real user from the made-up ones."""

    kdf_salt = Base64Field(16)
    kdf_params = KdfParamsSerializer()


class VaultKeySerializer(serializers.Serializer):
    kind = serializers.ChoiceField(VaultKey.Kind.choices)
    version = serializers.IntegerField(min_value=1, max_value=1)
    nonce = Base64Field(12)
    wrapped_key = Base64Field(48)


class InviteTokenSerializer(serializers.Serializer):
    invite = serializers.CharField(max_length=64)


class NewKeysSerializer(KdfSettingsSerializer):
    """Everything that opens a vault: for a new account, or for one recovered with its Recovery
    Key."""

    auth_key = Base64Field(32)
    recovery_auth_key = Base64Field(32)
    vault_keys = VaultKeySerializer(many=True)

    def validate_vault_keys(self, keys: list[dict]) -> list[dict]:
        if sorted(key["kind"] for key in keys) != ["master", "recovery"]:
            raise serializers.ValidationError("Exactly one copy of each kind is needed.")
        return keys


class RegistrationSerializer(NewKeysSerializer):
    """With an invite, or with an address that the user typed in public mode."""

    invite = serializers.CharField(max_length=64, required=False)
    email = NormalizedEmailField(max_length=254, required=False)
    vault_id = serializers.UUIDField()

    def validate(self, data: dict) -> dict:
        if ("invite" in data) == ("email" in data):
            raise serializers.ValidationError({"invite": "Either an invite or an address."})
        return data


class VerificationSerializer(serializers.Serializer):
    verification = serializers.UUIDField()
    code = serializers.CharField(max_length=32)
