from unittest.mock import patch

import pytest
from django.db import OperationalError
from redis.exceptions import ConnectionError as RedisConnectionError

URL = "/api/v1/health/"


@pytest.mark.django_db
def test_reports_ok_without_login(client):
    response = client.get(URL)
    assert response.status_code == 200
    assert response.json() == {"status": "ok"}


@pytest.mark.django_db
@pytest.mark.parametrize(
    ("target", "error"),
    [
        ("apps.instance.status.connection.cursor", OperationalError("host=db password=secret")),
        ("apps.instance.status.cache.get", RedisConnectionError("redis:6379")),
    ],
    ids=["postgresql", "redis"],
)
def test_reports_failure_without_saying_what_broke(client, target, error):
    with patch(target, side_effect=error):
        response = client.get(URL)
    assert response.status_code == 503
    assert response.json() == {"status": "error"}


def test_only_answers_get(client):
    assert client.post(URL).status_code == 405
