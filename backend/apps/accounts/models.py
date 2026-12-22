import contextlib
import hashlib
import uuid
from datetime import timedelta

from django.conf import settings
from django.contrib.auth.base_user import AbstractBaseUser, BaseUserManager
from django.contrib.postgres.functions import RandomUUID
from django.db import models, transaction
from django.db.models.functions import Lower
from django.utils import timezone
from django.utils.crypto import salted_hmac
from django.utils.encoding import punycode


def derived_code(purpose: str, key: uuid.UUID) -> str:
    """Eight digits. Derived from the ID, so the code is neither stored nor given to a task."""
    digest = salted_hmac(f"passbox.{purpose}-code", str(key), algorithm="sha256").digest()
    return f"{int.from_bytes(digest) % 10**8:08}"


def normalize_email(email: str) -> str:
    """Keeps different spellings of the same address from becoming two accounts.

    A domain such as çiçek.com.tr also has an ASCII spelling, and Chrome sends that one whatever
    the user typed. Without it, login would work in one browser and fail in another.
    """
    local_part, at, domain = email.strip().lower().rpartition("@")
    with contextlib.suppress(UnicodeError):  # Not a domain name, the validator refuses it.
        domain = punycode(domain)
    return f"{local_part}{at}{domain}"


class UserManager(BaseUserManager):
    # No create_superuser on purpose: createsuperuser gives the server the plain password. Accounts
    # are created only in registration.py, together with their vault.

    def get_by_natural_key(self, email: str) -> User:
        return self.get(email=normalize_email(email))


class User(AbstractBaseUser):
    """A user who logs in with their email.

    The `password` field does not hold the Master Password but the hash of the login key that the
    browser derives from it.
    """

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    email = models.EmailField(unique=True)
    email_verified_at = models.DateTimeField(null=True, blank=True)
    # The browser needs these two to derive the keys from the Master Password (docs/crypto.md).
    kdf_salt = models.CharField(max_length=24)
    kdf_params = models.JSONField()
    is_staff = models.BooleanField(default=False)
    is_active = models.BooleanField(default=True)
    date_joined = models.DateTimeField(auto_now_add=True)

    objects = UserManager()

    USERNAME_FIELD = "email"

    class Meta:
        constraints = [
            # Keeps uniqueness independent of letter case, even in writes that bypass save().
            models.CheckConstraint(
                condition=models.Q(email=Lower("email")), name="user_email_is_lowercase"
            ),
        ]

    def __str__(self) -> str:
        return self.email

    def save(self, *args, **kwargs) -> None:
        self.email = normalize_email(self.email)
        super().save(*args, **kwargs)


class InviteQuerySet(models.QuerySet):
    def open(self) -> InviteQuerySet:
        return self.filter(used_at=None, expires_at__gt=timezone.now())

    def for_token(self, token: str) -> InviteQuerySet:
        return self.open().filter(token_hash=Invite.hash_token(token))


class Invite(models.Model):
    """A registration link for one address. Only the hash of its token is stored."""

    LIFETIME = timedelta(hours=72)

    # Names the invite in addresses and to the worker, and the token is derived from it. The
    # database makes it up, so that the invites from before this field got an ID each as well.
    public_id = models.UUIDField(db_default=RandomUUID(), unique=True, editable=False)
    email = models.EmailField()
    token_hash = models.CharField(max_length=64, unique=True)
    is_admin = models.BooleanField(default=False)
    # Empty if the invite was created with the create_admin_invite command.
    created_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL, related_name="+"
    )
    expires_at = models.DateTimeField()
    used_at = models.DateTimeField(null=True, blank=True)

    objects = InviteQuerySet.as_manager()

    def __str__(self) -> str:
        return f"Invite for {self.email}"

    @staticmethod
    def hash_token(token: str) -> str:
        return hashlib.sha256(token.encode()).hexdigest()

    @classmethod
    def issue(cls, email: str, *, is_admin: bool = False, created_by: User | None = None) -> Invite:
        """Replaces the open invite of the address."""
        invite = cls(
            # Not left to the database here, because the hash of the token has to be stored too.
            public_id=uuid.uuid4(),
            email=normalize_email(email),
            is_admin=is_admin,
            created_by=created_by,
            expires_at=timezone.now() + cls.LIFETIME,
        )
        invite.token_hash = cls.hash_token(invite.token)
        with transaction.atomic():
            cls.objects.filter(email=invite.email, used_at=None).delete()
            invite.save()
        return invite

    @property
    def token(self) -> str:
        """Derived from the ID, so that the worker can write the link into an email although the
        token is neither stored nor given to a task."""
        digest = salted_hmac("passbox.invite", str(self.public_id), algorithm="sha256").hexdigest()
        # Only letters and digits, so that chat apps do not cut the link or format parts of it.
        return digest[:32]

    @property
    def link(self) -> str:
        # The part after # is not sent to the server, so the token does not get into its logs.
        return f"{settings.PASSBOX_URL}/register#{self.token}"


class PendingRegistration(models.Model):
    """A registration that waits for the code sent to its address.

    It is a separate table and not an unverified User, because such a user would show through
    prelogin and login whether an address is registered.
    """

    LIFETIME = timedelta(hours=1)
    MAX_ATTEMPTS = 5
    MAX_PER_INVITE = 5
    # In public mode, for the addresses that anyone can type.
    MAX_PER_ADDRESS = 3

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    invite = models.ForeignKey(
        Invite, null=True, blank=True, on_delete=models.CASCADE, related_name="registrations"
    )
    # Only without an invite, in public mode.
    email = models.EmailField(max_length=254, blank=True, db_index=True)
    # What registration.create_account needs. The two authentication keys are already hashed.
    data = models.JSONField()
    attempts = models.PositiveSmallIntegerField(default=0)
    expires_at = models.DateTimeField()

    class Meta:
        constraints = [
            models.CheckConstraint(
                condition=models.Q(invite__isnull=False, email="")
                | models.Q(invite__isnull=True) & ~models.Q(email=""),
                name="pending_registration_invite_or_email",
            ),
        ]

    def __str__(self) -> str:
        return f"Pending registration {self.id}"

    @property
    def address(self) -> str:
        return self.invite.email if self.invite else self.email

    @property
    def code(self) -> str:
        return derived_code("registration", self.id)


class EmailCode(models.Model):
    """A code sent to an address for recovery, if email is set up.

    It holds the address and not the user, so the request that creates it does not look the address
    up. Only the worker does, and it sends the code only to an address that has an account.
    """

    LIFETIME = timedelta(minutes=15)
    MAX_ATTEMPTS = 5
    MAX_PER_ADDRESS = 3

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    email = models.EmailField(max_length=254, db_index=True)
    attempts = models.PositiveSmallIntegerField(default=0)
    expires_at = models.DateTimeField()

    def __str__(self) -> str:
        return f"Email code {self.id}"

    @property
    def code(self) -> str:
        return derived_code("recovery", self.id)
