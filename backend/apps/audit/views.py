from django.db.models import Q
from rest_framework import serializers
from rest_framework.decorators import api_view
from rest_framework.exceptions import NotFound
from rest_framework.request import Request
from rest_framework.response import Response

from apps.accounts.models import User
from apps.security.devices import describe
from config.api import UuidField, validated

from .history import RECEIVED, Event
from .models import AuditLog

PAGE_SIZE = 50
# Their target is an account, whose address the admin sees next to the event.
ABOUT_ACCOUNTS = {*RECEIVED, Event.USER_DELETED}


class PageSerializer(serializers.Serializer):
    """The last event of the previous page."""

    before = UuidField(required=False)


@api_view(["GET"])
def history(request: Request) -> Response:
    """The security history of the user, the newest first. `next` is where the next page starts."""
    before = validated(PageSerializer, request, query=True).get("before")
    events = AuditLog.objects.filter(user=request.user).order_by("-created_at", "-id")
    if before:
        anchor = events.filter(id=before).values("created_at", "id").first()
        if anchor is None:
            raise NotFound
        events = events.filter(
            Q(created_at__lt=anchor["created_at"])
            | Q(created_at=anchor["created_at"], id__lt=anchor["id"])
        )
    page = list(events[: PAGE_SIZE + 1])
    more = len(page) > PAGE_SIZE
    page = page[:PAGE_SIZE]
    addresses = {}
    if request.user.is_staff:
        accounts = [entry.target_id for entry in page if entry.event in ABOUT_ACCOUNTS]
        addresses = dict(User.objects.filter(pk__in=accounts).values_list("pk", "email"))
    return Response(
        {
            "events": [
                {
                    "id": entry.id,
                    "event": entry.event,
                    "target": addresses.get(entry.target_id),
                    "created_at": entry.created_at,
                    "ip": entry.ip,
                    **describe(entry.user_agent),
                }
                for entry in page
            ],
            "next": page[-1].id if more else None,
        }
    )
