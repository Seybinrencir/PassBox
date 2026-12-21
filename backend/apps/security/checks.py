"""Checks that run before web starts: its start command runs migrate, which runs them."""

import re

from django.conf import settings
from django.core.checks import Error, register


@register
def totp_key_is_set(app_configs, **kwargs) -> list[Error]:
    if re.fullmatch(r"[0-9a-fA-F]{64}", getattr(settings, "TOTP_KEY", "")):
        return []
    return [
        Error(
            "The secret totp_key is missing or is not 64 hexadecimal characters.",
            hint="scripts/setup.sh creates it without changing the other secrets.",
            id="passbox.E001",
        )
    ]
