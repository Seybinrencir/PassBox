bind = "0.0.0.0:8000"
workers = 2
threads = 4
# A new connection for every request. nginx would keep them open for longer than Gunicorn does, and
# a request that reaches one while Gunicorn closes it is lost: nginx answers with 502.
keepalive = 0
# The heartbeat file is written to memory, so a slow disk does not get healthy workers killed.
worker_tmp_dir = "/dev/shm"  # noqa: S108
# Docker manages the container, Gunicorn's own control socket is not needed.
control_socket_disable = True
