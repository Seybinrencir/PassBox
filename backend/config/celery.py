import os
from pathlib import Path

from celery import Celery
from celery.signals import after_task_publish, beat_init, heartbeat_sent

os.environ.setdefault("DJANGO_SETTINGS_MODULE", "config.settings.dev")

app = Celery("passbox")
app.config_from_object("django.conf:settings", namespace="CELERY")
app.autodiscover_tasks()


def report_alive_to(path: Path) -> None:
    """Updates the file's timestamp while worker and beat are running.

    Neither of them has a port to query. The health check in docker-compose.yml looks at the age
    of the file, which is much cheaper than starting another Python for every check.
    """

    def touch(**_kwargs) -> None:
        path.touch()

    # worker sends this signal every few seconds as long as it is connected to Redis.
    heartbeat_sent.connect(touch, weak=False)

    @beat_init.connect(weak=False)
    def watch_beat(**_kwargs) -> None:
        after_task_publish.connect(touch, weak=False)
        # The first scheduled task is a minute away; this shows at once that beat is ready.
        app.send_task("apps.instance.tasks.heartbeat")


if alive_file := os.environ.get("PASSBOX_ALIVE_FILE"):
    report_alive_to(Path(alive_file))
