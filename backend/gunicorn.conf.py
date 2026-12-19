bind = "0.0.0.0:8000"
worker_class = "gthread"
workers = 2
threads = 4
timeout = 30
# Canlılık dosyası diske değil belleğe yazılır; yavaş bir diskte worker'lar boşuna öldürülmez.
worker_tmp_dir = "/dev/shm"  # noqa: S108
# İstekleri Nginx kaydeder.
accesslog = None
# Gunicorn'u çalışırken yönetmeye yarayan soket. Container'ı Docker yönetiyor.
control_socket_disable = True
