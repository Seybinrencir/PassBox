from datetime import timedelta

import pytest
from django.contrib.sessions.models import Session
from django.utils import timezone

from apps.accounts.models import EmailCode, Invite, PendingRegistration
from apps.instance.tasks import cleanup
from config.celery import app as celery_app

pytestmark = pytest.mark.django_db


def test_deletes_only_what_has_expired():
    invite, _link = Invite.issue("ayse@example.com")
    now = timezone.now()
    for name, expires_at in (("old", now), ("new", now + timedelta(minutes=1))):
        Session.objects.create(session_key=name, session_data="", expire_date=expires_at)
        invite.registrations.create(data={"name": name}, expires_at=expires_at)
        EmailCode.objects.create(email=f"{name}@example.com", expires_at=expires_at)
    cleanup()
    assert Session.objects.get().session_key == "new"
    assert PendingRegistration.objects.get().data == {"name": "new"}
    assert EmailCode.objects.get().email == "new@example.com"


def test_every_scheduled_task_exists():
    """Beat would send a misspelled name every day, and only the log of the worker would tell."""
    celery_app.loader.import_default_modules()
    scheduled = {entry["task"] for entry in celery_app.conf.beat_schedule.values()}
    assert "apps.instance.tasks.cleanup" in scheduled
    assert scheduled <= set(celery_app.tasks)
