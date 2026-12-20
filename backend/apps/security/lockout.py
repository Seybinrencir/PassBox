"""How django-axes counts failed logins and answers during a lockout."""

from ipaddress import ip_address, ip_network

from django.conf import settings
from django.http import HttpRequest, JsonResponse


def client_address(request: HttpRequest) -> str:
    """The address that failed logins are counted for."""
    address = ip_address(request.META["REMOTE_ADDR"])
    if address.version == 4:
        return str(address)
    if address.ipv4_mapped:
        return str(address.ipv4_mapped)
    # One customer usually gets a whole /64 and can change the rest of the address at will.
    return str(ip_network((address, 64), strict=False))


def lockout_response(_request: HttpRequest, _response, _credentials) -> JsonResponse:
    """Says nothing about the account: an address that is not registered is locked out as well."""
    seconds = int(settings.AXES_COOLOFF_TIME.total_seconds())
    return JsonResponse({"code": "locked_out"}, status=429, headers={"Retry-After": seconds})
