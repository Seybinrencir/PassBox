import pytest
from rest_framework.test import APIClient

from config.celery import app


@pytest.fixture(autouse=True)
def eager_celery():
    """Görevler testte kuyruğa girmez, çağrıldığı yerde çalışır."""
    app.conf.task_always_eager = True
    app.conf.task_eager_propagates = True
    yield
    app.conf.task_always_eager = False


@pytest.fixture
def api() -> APIClient:
    return APIClient()
