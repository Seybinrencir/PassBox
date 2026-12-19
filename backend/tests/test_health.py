import pytest
from django.core.cache import cache
from django.db import OperationalError, connection
from redis.exceptions import ConnectionError as RedisConnectionError

URL = "/api/v1/health/"


@pytest.mark.django_db
def test_healthy(api):
    response = api.get(URL)

    assert response.status_code == 200
    assert response.json() == {"status": "ok"}


@pytest.mark.django_db
def test_redis_down(api, monkeypatch):
    def fail(*_args, **_kwargs):
        raise RedisConnectionError("redis:6379 reddetti")

    monkeypatch.setattr(cache, "get", fail)
    response = api.get(URL)

    assert response.status_code == 503
    assert response.json() == {"status": "unavailable"}


@pytest.mark.django_db
def test_database_down(api, monkeypatch):
    def fail(*_args, **_kwargs):
        raise OperationalError("db:5432 reddetti")

    monkeypatch.setattr(connection, "cursor", fail)
    response = api.get(URL)

    assert response.status_code == 503
    assert response.json() == {"status": "unavailable"}


@pytest.mark.parametrize("method", ["post", "put", "patch", "delete"])
def test_read_only(api, method):
    assert getattr(api, method)(URL).status_code == 405
