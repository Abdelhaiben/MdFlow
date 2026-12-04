"""Check QuillLatch releases without handling GitHub credentials in the app."""

import json
import re
from threading import Lock
from time import monotonic
from urllib.request import Request, urlopen


REPOSITORY = "Abdelhaiben/QuillLatch"
RELEASE_ENDPOINT = f"repos/{REPOSITORY}/releases/latest"
VERSION = re.compile(r"(0|[1-9][0-9]{0,5})\.(0|[1-9][0-9]{0,5})\.(0|[1-9][0-9]{0,5})")
MAX_RESPONSE = 1024 * 1024


def fetch_release():
    request = Request(f"https://api.github.com/{RELEASE_ENDPOINT}", headers={
        "Accept": "application/vnd.github+json",
        "User-Agent": "QuillLatch-update-check",
    })
    with urlopen(request, timeout=6) as response:
        payload = response.read(MAX_RESPONSE + 1)
    if len(payload) > MAX_RESPONSE:
        raise ValueError("Release metadata is too large.")
    return json.loads(payload)


def release_result(release, installed_version, portable):
    if not isinstance(release, dict) or release.get("draft") is not False or release.get("prerelease") is not False:
        raise ValueError("Expected a stable release.")
    tag = release.get("tag_name")
    match = VERSION.fullmatch(tag[1:]) if isinstance(tag, str) and tag.startswith("v") else None
    if not match:
        raise ValueError("Expected a version tag.")
    version = match.group()
    if tuple(map(int, version.split("."))) <= tuple(map(int, installed_version.split("."))):
        return {"status": "current"}

    filename = f"QuillLatch-Portable-{version}-win-x64.zip" if portable else f"QuillLatch-Setup-{version}-win-x64.exe"
    assets = release.get("assets")
    if not isinstance(assets, list) or not any(
        isinstance(asset, dict) and asset.get("name") == filename and asset.get("state") == "uploaded"
        and type(asset.get("size")) is int and asset["size"] > 0 for asset in assets
    ):
        return {"status": "unavailable"}
    return {"status": "available", "version": version, "url": f"https://github.com/{REPOSITORY}/releases/tag/{tag}"}


class UpdateChecker:
    def __init__(self, installed_version, portable):
        self.version = installed_version
        self.portable = portable
        self.lock = Lock()
        self.checked_at = -float("inf")
        self.result = None

    def check(self):
        with self.lock:
            if monotonic() - self.checked_at < 60:
                return self.result
            try:
                self.result = release_result(fetch_release(), self.version, self.portable)
            except (OSError, ValueError):
                self.result = {"status": "unavailable"}
            self.checked_at = monotonic()
            return self.result
