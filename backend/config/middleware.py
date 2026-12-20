class ClientAddressMiddleware:
    """Puts the address of the client into REMOTE_ADDR, where Gunicorn sees only that of Nginx.

    Nginx writes X-Real-IP itself on every request (nginx/snippets/app.conf), so a client cannot
    fake it. Used only in prod, because in development there is no Nginx in front.
    """

    def __init__(self, get_response) -> None:
        self.get_response = get_response

    def __call__(self, request):
        if address := request.META.get("HTTP_X_REAL_IP"):
            request.META["REMOTE_ADDR"] = address
        return self.get_response(request)
