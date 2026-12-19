import os
from pathlib import Path

from celery import Celery
from celery.signals import after_task_publish, beat_init

os.environ.setdefault("DJANGO_SETTINGS_MODULE", "config.settings.dev")

app = Celery("passbox")
app.config_from_object("django.conf:settings", namespace="CELERY")
app.autodiscover_tasks()

# Beat'in hazır bir sağlık denetimi yok. Kuyruğa her görev yazışında bu dosyanın tarihi
# yenilenir; docker-compose.yml içindeki healthcheck dosya eskiyince beat'i hasta sayar.
BEAT_ALIVE_FILE = Path("/tmp/beat-alive")  # noqa: S108


def _mark_beat_alive(**_kwargs) -> None:
    BEAT_ALIVE_FILE.touch()


@beat_init.connect
def _watch_beat(**_kwargs) -> None:
    _mark_beat_alive()
    after_task_publish.connect(_mark_beat_alive, weak=False)
