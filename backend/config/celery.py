import os
from pathlib import Path

from celery import Celery
from celery.signals import after_task_publish, beat_init, heartbeat_sent

os.environ.setdefault("DJANGO_SETTINGS_MODULE", "config.settings.dev")

app = Celery("passbox")
app.config_from_object("django.conf:settings", namespace="CELERY")
app.autodiscover_tasks()


def report_alive_to(path: Path) -> None:
    """worker ve beat çalıştıkça dosyanın tarihini yeniler.

    İkisinin de sorgulanacak bir portu yok. docker-compose.yml içindeki healthcheck dosyanın
    yaşına bakar; her denetimde ayrı bir Python başlatmaktan çok daha ucuzdur.
    """

    def touch(**_kwargs) -> None:
        path.touch()

    # worker, Redis'e bağlı olduğu sürece bu sinyali birkaç saniyede bir yollar.
    heartbeat_sent.connect(touch, weak=False)

    @beat_init.connect(weak=False)
    def watch_beat(**_kwargs) -> None:
        after_task_publish.connect(touch, weak=False)
        # Zamanlanmış ilk görev bir dakika sonra; beat'in hazır olduğu hemen anlaşılsın.
        app.send_task("apps.instance.tasks.heartbeat")


if alive_file := os.environ.get("PASSBOX_ALIVE_FILE"):
    report_alive_to(Path(alive_file))
