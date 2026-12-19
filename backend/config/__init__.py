# shared_task'ların bu uygulamaya bağlanması için Celery, Django ile birlikte yüklenir.
from .celery import app as celery_app

__all__ = ["celery_app"]
