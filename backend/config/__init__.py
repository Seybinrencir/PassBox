# Celery is loaded together with Django so that the shared tasks are bound to this app.
from .celery import app as celery_app

__all__ = ["celery_app"]
