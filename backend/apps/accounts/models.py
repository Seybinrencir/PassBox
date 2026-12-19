import unicodedata
import uuid

from django.contrib.auth.models import AbstractBaseUser, BaseUserManager
from django.db import models
from django.db.models.functions import Lower


class UserManager(BaseUserManager["User"]):
    @classmethod
    def normalize_email(cls, email: str) -> str:
        # Django yalnızca alan adını küçültür. Burada adresin tamamı küçültülür, çünkü
        # "Ahmet@..." ile "ahmet@..." iki ayrı hesap olmamalı.
        return unicodedata.normalize("NFKC", email).strip().lower()

    def create_user(self, email: str, auth_key: str, **fields) -> User:
        """`auth_key` tarayıcıda türetilen giriş anahtarıdır, Master Password değildir."""
        if not email:
            raise ValueError("E-posta boş olamaz.")
        user = self.model(email=self.normalize_email(email), **fields)
        user.set_password(auth_key)
        user.save(using=self._db)
        return user

    def get_by_natural_key(self, email: str) -> User:
        return self.get(email=self.normalize_email(email))


class User(AbstractBaseUser):
    """`password` alanı Master Password'ün değil, giriş anahtarının hash'idir."""

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    email = models.EmailField(unique=True)
    is_staff = models.BooleanField(default=False)
    is_active = models.BooleanField(default=True)
    created_at = models.DateTimeField(auto_now_add=True)

    USERNAME_FIELD = "email"
    EMAIL_FIELD = "email"
    REQUIRED_FIELDS = ()

    objects = UserManager()

    class Meta:
        constraints = (
            models.CheckConstraint(
                condition=models.Q(email=Lower("email")), name="accounts_user_email_lowercase"
            ),
        )

    def __str__(self) -> str:
        return str(self.id)
