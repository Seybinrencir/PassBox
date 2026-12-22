"""What an admin sees of the users, and what the admin can do to their accounts."""

import uuid

from django.db import transaction
from django.db.models import Count, Exists, OuterRef, Q, QuerySet
from django.shortcuts import get_object_or_404
from rest_framework import serializers
from rest_framework.decorators import api_view, permission_classes
from rest_framework.exceptions import NotFound
from rest_framework.permissions import IsAdminUser
from rest_framework.request import Request
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.accounts.models import User
from apps.audit.history import Event, record_admin_action
from apps.security.models import TotpDevice
from apps.security.sessions import close_sessions
from apps.security.totp import turn_off
from apps.vault.serializers import PageSerializer
from config.api import ApiError, validated

PAGE_SIZE = 200


class ChangeSerializer(serializers.Serializer):
    is_active = serializers.BooleanField(required=False)
    is_admin = serializers.BooleanField(required=False)


def with_details() -> QuerySet[User]:
    confirmed = TotpDevice.objects.filter(user=OuterRef("pk"), confirmed_at__isnull=False)
    return User.objects.annotate(
        has_two_factor=Exists(confirmed), item_count=Count("vault__items__id")
    )


def user_data(user: User) -> dict:
    """Field by field, so that no key and no KDF setting can slip into an answer."""
    return {
        "id": user.pk,
        "email": user.email,
        "is_admin": user.is_staff,
        "is_active": user.is_active,
        "two_factor": user.has_two_factor,
        # Folders are counted too, because the server cannot tell them apart.
        "items": user.item_count,
        "created_at": user.date_joined,
        "last_login_at": user.last_login,
    }


@api_view(["GET"])
@permission_classes([IsAdminUser])
def users(request: Request) -> Response:
    """A page of users in the order of their IDs. `next` is where the next page starts."""
    after = validated(PageSerializer, request, query=True).get("after")
    found = with_details().order_by("pk")
    if after:
        found = found.filter(pk__gt=after)
    page = list(found[: PAGE_SIZE + 1])
    more = len(page) > PAGE_SIZE
    page = page[:PAGE_SIZE]
    return Response(
        {"users": [user_data(user) for user in page], "next": page[-1].pk if more else None}
    )


def lock(user_id: uuid.UUID) -> tuple[User, bool]:
    """The user, and whether they are the only active admin. Inside a transaction.

    All active admins are locked as well, always in the same order. Otherwise two admins who remove
    each other at the same moment would leave none.
    """
    is_active_admin = Q(is_staff=True, is_active=True)
    rows = User.objects.select_for_update().filter(is_active_admin | Q(pk=user_id)).order_by("pk")
    user = next((row for row in rows if row.pk == user_id), None)
    if user is None:
        raise NotFound  # Deleted by another admin a moment ago.
    return user, [row for row in rows if row.is_staff and row.is_active] == [user]


class AccountView(APIView):
    """An endpoint under admin/users/{user_id}/."""

    permission_classes = (IsAdminUser,)

    def initial(self, request: Request, *args, **kwargs) -> None:
        super().initial(request, *args, **kwargs)
        # Before the method is looked at, so that an unknown ID gives 404 for every method.
        get_object_or_404(User, pk=kwargs["user_id"])


class UserView(AccountView):
    def patch(self, request: Request, user_id: uuid.UUID) -> Response:
        changes = validated(ChangeSerializer, request)
        with transaction.atomic():
            user, last_admin = lock(user_id)
            is_active = changes.get("is_active", user.is_active)
            is_admin = changes.get("is_admin", user.is_staff)
            if last_admin and not (is_active and is_admin):
                raise ApiError("last_admin", 409)
            if is_active != user.is_active:
                event = Event.USER_ENABLED if is_active else Event.USER_DISABLED
                record_admin_action(request, event, user)
            if is_admin != user.is_staff:
                event = Event.USER_ADMIN_GRANTED if is_admin else Event.USER_ADMIN_REVOKED
                record_admin_action(request, event, user)
            user.is_active, user.is_staff = is_active, is_admin
            user.save(update_fields=["is_active", "is_staff"])
            if not is_active:
                # They are refused already, but would come back when the account is enabled again.
                close_sessions(user)
        return Response(user_data(with_details().get(pk=user_id)))

    def delete(self, request: Request, user_id: uuid.UUID) -> Response:
        """The vault goes together with the account, and nobody can bring it back."""
        with transaction.atomic():
            user, last_admin = lock(user_id)
            if last_admin:
                raise ApiError("last_admin", 409)
            record_admin_action(request, Event.USER_DELETED, user)
            # Django's own session rows do not know the user, so they would stay behind.
            close_sessions(user)
            user.delete()
        return Response(status=204)


class UserTwoFactorView(AccountView):
    def delete(self, request: Request, user_id: uuid.UUID) -> Response:
        """For a user who has lost the authenticator app and the backup codes."""
        if user_id == request.user.pk:
            # Turning it off needs the Master Password, and an open session does not have it.
            raise ApiError("own_account", 409)
        with transaction.atomic():
            user, _last_admin = lock(user_id)
            if turn_off(user):
                record_admin_action(request, Event.USER_TWO_FACTOR_RESET, user)
        return Response(status=204)
