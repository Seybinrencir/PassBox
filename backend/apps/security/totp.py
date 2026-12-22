"""Two-step verification: the code of an authenticator app (TOTP, RFC 6238) or a backup code."""

import hashlib
import hmac
import re
import secrets
import uuid
from datetime import datetime

import pyotp
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from django.conf import settings
from django.db import transaction
from django.db.models import Q
from django.utils import timezone

from apps.accounts.models import User

from .models import BackupCode, TotpDevice

ISSUER = "PassBox"
BACKUP_CODE_COUNT = 10
# Crockford Base32: without U, and without I, L and O, which look like digits.
ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ"
BACKUP_CODE_LENGTH = 16  # 80 bits
NONCE_LENGTH = 12
# What users type in place of a letter of the alphabet, as frontend/src/crypto/recovery.ts reads it.
LOOKALIKES = str.maketrans(
    "IL\u0131\u0130Oabcdefghijklmnopqrstvwxyz", "11110ABCDEFGH1JK1MN0PQRSTVWXYZ"
)


def _cipher() -> AESGCM:
    return AESGCM(bytes.fromhex(settings.TOTP_KEY))


def _aad(user_id: uuid.UUID) -> bytes:
    # The secret opens only for its own user, even if the database rows are swapped.
    return f"passbox/totp/v1/{user_id}".encode()


def encrypt_secret(user_id: uuid.UUID, secret: str) -> bytes:
    nonce = secrets.token_bytes(NONCE_LENGTH)
    return nonce + _cipher().encrypt(nonce, secret.encode(), _aad(user_id))


def decrypt_secret(user_id: uuid.UUID, blob: bytes) -> str:
    blob = bytes(blob)
    return _cipher().decrypt(blob[:NONCE_LENGTH], blob[NONCE_LENGTH:], _aad(user_id)).decode()


def start_setup(user: User) -> dict:
    """A new secret for the authenticator app, in place of a setup that was not finished."""
    secret = pyotp.random_base32(32)
    TotpDevice.objects.update_or_create(
        user=user,
        defaults={
            "secret_encrypted": encrypt_secret(user.pk, secret),
            "last_used_step": None,
            "confirmed_at": None,
        },
    )
    uri = pyotp.TOTP(secret).provisioning_uri(name=user.email, issuer_name=ISSUER)
    return {"secret": secret, "uri": uri}


def matching_step(secret: str, code: str, now: datetime) -> int | None:
    """The time step whose code this is. The step before and after are accepted too, because
    the clocks of phones drift."""
    # Not \d, which also matches the digits of other scripts.
    if not re.fullmatch(r"[0-9]{6}", code):
        return None
    totp = pyotp.TOTP(secret)
    current = totp.timecode(now)
    for step in (current - 1, current, current + 1):
        if hmac.compare_digest(totp.generate_otp(step), code):
            return step
    return None


def use_totp_code(device: TotpDevice, code: str) -> bool:
    """Accepts a code once: two requests with the same code cannot both pass."""
    secret = decrypt_secret(device.user_id, device.secret_encrypted)
    step = matching_step(secret, re.sub(r"\s", "", code), timezone.now())
    if step is None:
        return False
    newer = Q(last_used_step__isnull=True) | Q(last_used_step__lt=step)
    return TotpDevice.objects.filter(newer, pk=device.pk).update(last_used_step=step) == 1


def _hash_backup_code(user_id: uuid.UUID, code: str) -> str:
    # 80 random bits cannot be guessed, so a fast hash is enough. The user ID makes the hash of
    # the same code different for each user.
    return hashlib.sha256(f"{user_id}:{code}".encode()).hexdigest()


def read_backup_code(typed: str) -> str | None:
    """The backup code as it was issued, or None if the text cannot be one."""
    # Phone keyboards may put a long dash instead of "-".
    code = re.sub(r"[\s\-\u2010-\u2015\u2212]", "", typed).translate(LOOKALIKES)
    if len(code) != BACKUP_CODE_LENGTH or any(character not in ALPHABET for character in code):
        return None
    return code


def new_backup_codes(user: User) -> list[str]:
    """Ten new codes in place of the old ones. They are shown to the user once."""
    codes = []
    for _ in range(BACKUP_CODE_COUNT):
        code = "".join(secrets.choice(ALPHABET) for _ in range(BACKUP_CODE_LENGTH))
        codes.append(code)
    with transaction.atomic():
        BackupCode.objects.filter(user=user).delete()
        BackupCode.objects.bulk_create(
            BackupCode(user=user, code_hash=_hash_backup_code(user.pk, code)) for code in codes
        )
    return ["-".join(code[i : i + 4] for i in range(0, BACKUP_CODE_LENGTH, 4)) for code in codes]


def use_backup_code(user: User, typed: str) -> bool:
    """Accepts each code once."""
    code = read_backup_code(typed)
    if code is None:
        return False
    unused = BackupCode.objects.filter(
        user=user, code_hash=_hash_backup_code(user.pk, code), used_at__isnull=True
    )
    return unused.update(used_at=timezone.now()) == 1


def use_second_factor(device: TotpDevice, typed: str) -> str | None:
    """Accepts a code of the app or a backup code once: "app" or "backup", or None if wrong."""
    if use_totp_code(device, typed):
        return "app"
    if use_backup_code(device.user, typed):
        return "backup"
    return None


def confirmed_device(user: User) -> TotpDevice | None:
    return TotpDevice.objects.filter(user=user, confirmed_at__isnull=False).first()


def turn_off(user: User) -> bool:
    """Forgets the authenticator app and the backup codes. Returns whether 2FA was on."""
    was_on = confirmed_device(user) is not None
    TotpDevice.objects.filter(user=user).delete()
    BackupCode.objects.filter(user=user).delete()
    return was_on


def backup_codes_left(user: User) -> int:
    return BackupCode.objects.filter(user=user, used_at__isnull=True).count()
