from django.db import transaction
from django.shortcuts import get_object_or_404
from django.utils import timezone
from rest_framework.decorators import api_view
from rest_framework.exceptions import NotFound
from rest_framework.request import Request
from rest_framework.response import Response
from rest_framework.views import APIView

from config.api import ApiError, validated

from .models import Vault, VaultItem, VaultKey
from .serializers import ItemSerializer, NewItemSerializer, PageSerializer, RevisionSerializer

PAGE_SIZE = 200
ITEM_FIELDS = ("id", "version", "revision", "nonce", "ciphertext")


@api_view(["GET"])
def vaults(request: Request) -> Response:
    """The recovery copy of the key is not given out here, only recovery needs it."""
    keys = VaultKey.objects.filter(
        vault__in=Vault.objects.filter(owner=request.user), kind=VaultKey.Kind.MASTER
    )
    return Response(
        [
            {
                "id": key.vault_id,
                "key": {
                    "kind": key.kind,
                    "version": key.version,
                    "nonce": key.nonce,
                    "wrapped_key": key.wrapped_key,
                },
            }
            for key in keys
        ]
    )


class VaultView(APIView):
    """An endpoint under vaults/{vault_id}/. Every query goes through the vault of the user."""

    vault: Vault

    def initial(self, request: Request, *args, **kwargs) -> None:
        super().initial(request, *args, **kwargs)
        # Before the method is looked at, so that someone else's vault gives 404 even for a method
        # that the endpoint does not have, exactly like a vault that does not exist.
        self.vault = get_object_or_404(Vault, id=kwargs["vault_id"], owner=request.user)

    def conflict(self, item_id) -> Response:
        """The item has another revision now. The browser gets it to show both versions."""
        current = self.vault.items.filter(id=item_id).values(*ITEM_FIELDS).first()
        if current is None:
            raise NotFound
        return Response({"code": "conflict", "item": current}, status=409)


class ItemsView(VaultView):
    def get(self, request: Request, vault_id) -> Response:
        """A page of items in the order of their IDs. `next` is where the next page starts."""
        after = validated(PageSerializer, request, query=True).get("after")
        items = self.vault.items.order_by("id")
        if after:
            items = items.filter(id__gt=after)
        page = list(items.values(*ITEM_FIELDS)[: PAGE_SIZE + 1])
        more = len(page) > PAGE_SIZE
        page = page[:PAGE_SIZE]
        return Response({"items": page, "next": page[-1]["id"] if more else None})

    def post(self, request: Request, vault_id) -> Response:
        data = validated(NewItemSerializer, request)
        with transaction.atomic():
            # Locked, so that requests sent at the same time cannot pass the limit together.
            Vault.objects.select_for_update().get(pk=self.vault.pk)
            if self.vault.items.filter(id=data["id"]).exists():
                # Sent twice, for example after the answer to the first request was lost.
                return self.conflict(data["id"])
            if self.vault.items.count() >= VaultItem.MAX_PER_VAULT:
                raise ApiError("vault_full")
            self.vault.items.create(**data)
        return Response(status=201)


class ItemView(VaultView):
    def initial(self, request: Request, *args, **kwargs) -> None:
        super().initial(request, *args, **kwargs)
        # Likewise, an item of another vault gives 404 for every method, like one that is unknown.
        if not self.vault.items.filter(id=kwargs["item_id"]).exists():
            raise NotFound

    def put(self, request: Request, vault_id, item_id) -> Response:
        data = validated(ItemSerializer, request)
        changed = self.vault.items.filter(id=item_id, revision=data["revision"] - 1).update(
            **data, updated_at=timezone.now()
        )
        return Response(status=204) if changed else self.conflict(item_id)

    def delete(self, request: Request, vault_id, item_id) -> Response:
        """Deletes only the revision that the user saw, a newer one may hold changes."""
        revision = validated(RevisionSerializer, request, query=True)["revision"]
        deleted, _ = self.vault.items.filter(id=item_id, revision=revision).delete()
        return Response(status=204) if deleted else self.conflict(item_id)
