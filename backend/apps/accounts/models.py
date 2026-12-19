import uuid

from django.contrib.auth.base_user import AbstractBaseUser, BaseUserManager
from django.db import models
from django.db.models.functions import Lower


def normalize_email(email: str) -> str:
    """Aynı adresin farklı yazılışlarıyla iki hesap açılmasın."""
    return email.strip().lower()


class UserManager(BaseUserManager):
    # create_superuser bilerek yok: createsuperuser komutu parolayı düz haliyle sunucuya verir.

    def create_user(self, email: str, password: str | None = None, **fields) -> User:
        if not email:
            raise ValueError("E-posta gerekli.")
        user = self.model(email=email, **fields)
        user.set_password(password)
        user.save(using=self._db)
        return user

    def get_by_natural_key(self, email: str) -> User:
        return self.get(email=normalize_email(email))


class User(AbstractBaseUser):
    """E-postayla giriş yapan kullanıcı.

    `password` alanında Master Password değil, tarayıcının ondan türettiği giriş anahtarının
    hash'i durur.
    """

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    email = models.EmailField(unique=True)
    is_staff = models.BooleanField(default=False)
    is_active = models.BooleanField(default=True)
    date_joined = models.DateTimeField(auto_now_add=True)

    objects = UserManager()

    USERNAME_FIELD = "email"

    class Meta:
        constraints = [
            # save() dışından gelen yazımlarda da benzersizlik harf boyutuna takılmasın.
            models.CheckConstraint(
                condition=models.Q(email=Lower("email")), name="user_email_is_lowercase"
            ),
        ]

    def __str__(self) -> str:
        return self.email

    def save(self, *args, **kwargs) -> None:
        self.email = normalize_email(self.email)
        super().save(*args, **kwargs)
