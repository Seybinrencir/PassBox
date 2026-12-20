import uuid

import pytest
from django.db import IntegrityError

from apps.accounts.models import User

from .conftest import create_user

pytestmark = pytest.mark.django_db


def test_logs_in_with_email_and_has_no_username():
    user = create_user("ayse@example.com", auth_key="A" * 43 + "=")
    assert User.USERNAME_FIELD == "email"
    assert not hasattr(user, "username")
    assert isinstance(user.pk, uuid.UUID)
    assert user.check_password("A" * 43 + "=")
    assert not user.is_staff


def test_same_email_in_another_case_is_the_same_account():
    user = create_user("ayse@example.com")
    assert User.objects.get_by_natural_key(" AYSE@example.com") == user
    with pytest.raises(IntegrityError):
        User.objects.create(email="  Ayse@Example.COM ", kdf_params={})


def test_database_rejects_uppercase_even_without_save():
    with pytest.raises(IntegrityError):
        User.objects.bulk_create([User(email="Ayse@example.com", kdf_params={})])
