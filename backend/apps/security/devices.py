"""What the server knows about the device of a request: its address and its User-Agent header."""

from ipaddress import ip_address

from django.http import HttpRequest

USER_AGENT_LENGTH = 512

# The first match wins: Edge and Opera also call themselves Chrome, and Chrome calls itself Safari.
BROWSERS = (
    ("Edge", ("Edg/", "EdgA/", "EdgiOS/", "Edge/")),
    ("Opera", ("OPR/", "OPT/", "OPiOS/")),
    ("Samsung Internet", ("SamsungBrowser/",)),
    ("Firefox", ("Firefox/", "FxiOS/")),
    ("Chrome", ("Chrome/", "CriOS/")),
    ("Safari", ("Safari/",)),
)
# Android also says Linux, and iOS says that it is "like Mac OS X".
SYSTEMS = (
    ("Windows", ("Windows",)),
    ("Android", ("Android",)),
    ("iOS", ("iPhone", "iPad", "iPod")),
    ("ChromeOS", ("CrOS",)),
    ("macOS", ("Macintosh", "Mac OS X")),
    ("Linux", ("Linux", "X11")),
)


def _first(names: tuple, user_agent: str) -> str | None:
    return next((name for name, marks in names if any(mark in user_agent for mark in marks)), None)


def describe(user_agent: str) -> dict[str, str | None]:
    """The browser and the operating system, without their versions. None if not known."""
    return {"browser": _first(BROWSERS, user_agent), "os": _first(SYSTEMS, user_agent)}


def client_of(request: HttpRequest) -> dict:
    """The address and the User-Agent, as the session list and the history keep them."""
    try:
        address = str(ip_address(request.META.get("REMOTE_ADDR", "")))
    except ValueError:
        address = None
    user_agent = request.META.get("HTTP_USER_AGENT", "")[:USER_AGENT_LENGTH]
    return {"ip": address, "user_agent": user_agent}
