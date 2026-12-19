import pytest
from django.contrib.auth import authenticate, get_user_model
from django.db import IntegrityError, transaction

User = get_user_model()
AUTH_KEY = "tarayicida-turetilen-giris-anahtari"

pytestmark = pytest.mark.django_db


def test_email_is_stored_lowercase():
    user = User.objects.create_user("  Ahmet@Example.COM ", AUTH_KEY)

    assert user.email == "ahmet@example.com"


def test_same_email_in_different_case_is_one_account():
    User.objects.create_user("ahmet@example.com", AUTH_KEY)

    with pytest.raises(IntegrityError), transaction.atomic():
        User.objects.create_user("AHMET@example.com", AUTH_KEY)


def test_database_rejects_uppercase_email_even_without_the_manager():
    with pytest.raises(IntegrityError), transaction.atomic():
        User.objects.create(email="Ahmet@example.com", password="x")


def test_login_ignores_email_case():
    user = User.objects.create_user("ahmet@example.com", AUTH_KEY)

    assert authenticate(username="AHMET@Example.com", password=AUTH_KEY) == user
    assert authenticate(username="ahmet@example.com", password="yanlis") is None


def test_auth_key_is_hashed():
    user = User.objects.create_user("ahmet@example.com", AUTH_KEY)

    assert AUTH_KEY not in user.password


def test_new_user_is_not_an_admin():
    user = User.objects.create_user("ahmet@example.com", AUTH_KEY)

    assert user.is_active
    assert not user.is_staff


def test_identity_is_not_shown_as_text():
    user = User.objects.create_user("ahmet@example.com", AUTH_KEY)

    assert "ahmet" not in str(user)
