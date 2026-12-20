from django.contrib.auth.hashers import Argon2PasswordHasher


class LoginKeyHasher(Argon2PasswordHasher):
    """Argon2id with the minimum settings of OWASP: 19 MiB, 2 passes, parallelism 1.

    Django's default takes 100 MiB for every login, which a small server cannot spare. The password
    was already stretched with 64 MiB in the browser; the server hashes the key derived from it.
    """

    time_cost = 2
    memory_cost = 19 * 1024
    parallelism = 1
