import uuid

import pytest
from django.core.management import CommandError, call_command
from django.db import IntegrityError

from apps.accounts.models import User

pytestmark = pytest.mark.django_db


def test_logs_in_with_email_and_has_no_username():
    user = User.objects.create_user("ayse@example.com", "login-key")
    assert User.USERNAME_FIELD == "email"
    assert not hasattr(user, "username")
    assert isinstance(user.pk, uuid.UUID)
    assert user.check_password("login-key")
    assert not user.is_staff


def test_same_email_in_another_case_is_the_same_account():
    user = User.objects.create_user("  Ayse@Example.COM ")
    assert user.email == "ayse@example.com"
    assert User.objects.get_by_natural_key("AYSE@example.com") == user
    with pytest.raises(IntegrityError):
        User.objects.create_user("ayse@EXAMPLE.com")


def test_database_rejects_uppercase_even_without_save():
    with pytest.raises(IntegrityError):
        User.objects.bulk_create([User(email="Ayse@example.com")])


def test_email_is_required():
    with pytest.raises(ValueError, match="email is required"):
        User.objects.create_user("")


def test_createsuperuser_cannot_create_an_account():
    # The command would give the server the plain Master Password.
    with pytest.raises((AttributeError, CommandError)):
        call_command("createsuperuser", email="admin@example.com", interactive=False)
    assert not User.objects.exists()
