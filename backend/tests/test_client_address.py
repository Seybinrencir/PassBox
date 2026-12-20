import pytest
from django.http import HttpResponse

from apps.security.lockout import client_address
from config.middleware import ClientAddressMiddleware


@pytest.mark.parametrize(
    ("address", "counted_as"),
    [
        ("203.0.113.7", "203.0.113.7"),
        ("::ffff:203.0.113.7", "203.0.113.7"),
        ("2001:db8:1:2:3:4:5:6", "2001:db8:1:2::/64"),
        ("2001:db8:1:2:ffff::1", "2001:db8:1:2::/64"),
        ("2001:db8:1:3::1", "2001:db8:1:3::/64"),
    ],
)
def test_failures_are_counted_per_customer(rf, address, counted_as):
    assert client_address(rf.post("/", REMOTE_ADDR=address)) == counted_as


@pytest.mark.parametrize(
    ("headers", "expected"),
    [
        ({"HTTP_X_REAL_IP": "203.0.113.7"}, "203.0.113.7"),
        # Nginx replaces both headers, so this one can only come from somewhere else.
        ({"HTTP_X_FORWARDED_FOR": "198.51.100.1"}, "172.18.0.5"),
        ({}, "172.18.0.5"),
    ],
)
def test_the_address_comes_from_nginx(rf, headers, expected):
    seen = []

    def view(request) -> HttpResponse:
        seen.append(request.META["REMOTE_ADDR"])
        return HttpResponse()

    ClientAddressMiddleware(view)(rf.get("/", REMOTE_ADDR="172.18.0.5", **headers))
    assert seen == [expected]
