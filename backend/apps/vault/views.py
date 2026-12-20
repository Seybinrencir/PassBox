from rest_framework.decorators import api_view
from rest_framework.request import Request
from rest_framework.response import Response

from .models import Vault, VaultKey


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
