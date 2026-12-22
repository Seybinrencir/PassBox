import json
import re
import tomllib
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]


def test_every_file_has_the_same_version():
    """docker-compose.yml decides which images people get, so it must not be forgotten."""
    project = tomllib.loads((ROOT / "backend/pyproject.toml").read_text(encoding="utf-8"))
    package = json.loads((ROOT / "frontend/package.json").read_text(encoding="utf-8"))
    lock = json.loads((ROOT / "frontend/package-lock.json").read_text(encoding="utf-8"))
    compose = (ROOT / "docker-compose.yml").read_text(encoding="utf-8")
    images = re.findall(r"image: ghcr\.io/seybinrencir/(passbox-\w+):(\S+)", compose)
    assert sorted(name for name, _ in images) == ["passbox-backend", "passbox-nginx"]
    versions = [version for _, version in images]
    versions += [project["project"]["version"], package["version"], lock["version"]]
    assert len(set(versions)) == 1, versions
