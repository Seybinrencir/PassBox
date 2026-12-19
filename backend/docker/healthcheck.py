"""web container'ının healthcheck'i: Django'nun kendi adıyla kendi sağlık adresini çağırır."""

import os
import urllib.request

request = urllib.request.Request(
    "http://127.0.0.1:8000/api/v1/health/", headers={"Host": os.environ["PASSBOX_DOMAIN"]}
)
urllib.request.urlopen(request, timeout=8)  # noqa: S310
