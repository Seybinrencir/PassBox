bind = "0.0.0.0:8000"
workers = 2
threads = 4
# Canlılık dosyası belleğe yazılır; yavaş bir diskte worker'lar boşuna öldürülmez.
worker_tmp_dir = "/dev/shm"  # noqa: S108
# Container'ı Docker yönetir, Gunicorn'un kendi yönetim soketi gerekmez.
control_socket_disable = True
