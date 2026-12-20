from datetime import timedelta

import pytest
from django.contrib.sessions.models import Session
from django.utils import timezone

from apps.accounts.models import Invite, PendingRegistration
from apps.instance.tasks import cleanup

pytestmark = pytest.mark.django_db


def test_deletes_only_what_has_expired():
    invite, _link = Invite.issue("ayse@example.com")
    now = timezone.now()
    for name, expires_at in (("old", now), ("new", now + timedelta(minutes=1))):
        Session.objects.create(session_key=name, session_data="", expire_date=expires_at)
        invite.registrations.create(data={"name": name}, expires_at=expires_at)
    cleanup()
    assert Session.objects.get().session_key == "new"
    assert PendingRegistration.objects.get().data == {"name": "new"}
