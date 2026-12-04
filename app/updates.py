"""Discover and verify public MdFlow release assets."""

import argparse
from hashlib import sha256
import json
import re
from pathlib import Path
import shutil
import sys
from threading import Lock
from time import monotonic
from urllib.parse import urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener, urlopen

# GitHub's repository ID stays the same when the public address changes.
RELEASE_ENDPOINT = "repositories/1482961260/releases/latest"
RELEASE_URL = re.compile(r"(https://github\.com/Abdelhaiben/[A-Za-z0-9_.-]+)/releases/tag/(v[0-9.]+)")
VERSION = re.compile(r"(0|[1-9][0-9]{0,5})\.(0|[1-9][0-9]{0,5})\.(0|[1-9][0-9]{0,5})")
DIGEST = re.compile(r"sha256:([0-9a-f]{64})")
MAX_RESPONSE = 1024 * 1024
MAX_ASSET = 128 * 1024 * 1024
HEADERS = {"User-Agent": "MdFlow-updates"}


def fetch_release():
    request = Request(f"https://api.github.com/{RELEASE_ENDPOINT}", headers={
        **HEADERS, "Accept": "application/vnd.github+json",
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

    release_url = release.get("html_url")
    repository = RELEASE_URL.fullmatch(release_url) if isinstance(release_url, str) else None
    if not repository or repository[2] != tag:
        raise ValueError("The release page does not match the GitHub update feed.")
    filename = f"MdFlow-Portable-{version}-win-x64.zip" if portable else f"MdFlow-Setup-Compact-{version}-win-x64.exe"
    url = f"{repository[1]}/releases/download/{tag}/{filename}"
    assets = release.get("assets")
    if isinstance(assets, list):
        for asset in assets:
            if not isinstance(asset, dict) or asset.get("name") != filename or asset.get("state") != "uploaded":
                continue
            size, digest = asset.get("size"), asset.get("digest")
            if (type(size) is int and 0 < size <= MAX_ASSET and isinstance(digest, str)
                    and DIGEST.fullmatch(digest) and asset.get("browser_download_url") == url):
                return {"status": "available", "version": version, "filename": filename,
                        "url": url, "size": size, "digest": digest[7:]}
    return {"status": "unavailable"}


class UpdateRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        parsed = urlsplit(newurl)
        if (parsed.scheme != "https" or parsed.netloc not in {
                "release-assets.githubusercontent.com", "objects.githubusercontent.com"
        } or parsed.fragment):
            raise ValueError("The update download redirected outside GitHub releases.")
        return super().redirect_request(req, fp, code, msg, headers, newurl)


def download_update(directory, installed, version, portable, on_progress=lambda _: None):
    asset = release_result(fetch_release(), installed, portable)
    if asset["status"] != "available" or asset["version"] != version:
        raise ValueError("The update has changed. Check for updates and try again.")
    target = directory / asset["filename"]
    partial = target.with_suffix(".partial")
    checksum = sha256()
    received = 0
    progress = -1
    request = Request(asset["url"], headers=HEADERS)
    deadline = monotonic() + 600
    with build_opener(UpdateRedirect()).open(request, timeout=18) as response, partial.open("xb") as output:
        while block := response.read(256 * 1024):
            if monotonic() >= deadline:
                raise TimeoutError("The update download took too long.")
            received += len(block)
            if received > asset["size"]:
                raise ValueError("The update size did not match the release.")
            output.write(block)
            checksum.update(block)
            percent = received * 100 // asset["size"]
            if percent != progress:
                on_progress(percent)
                progress = percent
    if received != asset["size"] or checksum.hexdigest() != asset["digest"]:
        raise ValueError("The update download failed verification. Try downloading it again.")
    partial.replace(target)
    return target, asset["digest"]


class UpdateChecker:
    def __init__(self, installed_version, portable):
        self.version = installed_version
        self.portable = portable
        self.lock = Lock()
        self.checked_at = -float("inf")
        self.result = None

    def check(self, refresh=False):
        with self.lock:
            if not refresh and monotonic() - self.checked_at < 60:
                return self.result
            try:
                result = release_result(fetch_release(), self.version, self.portable)
                self.result = {key: value for key, value in result.items() if key in {"status", "version", "size"}}
            except (OSError, ValueError):
                self.result = {"status": "unavailable"}
            self.checked_at = monotonic()
            return self.result


def stage_installer(directory, installed, version):
    # The helper runs outside the installation directory so setup can replace all runtime files.
    def progress(percent):
        print(json.dumps({"percent": percent}), flush=True)

    target, digest = download_update(directory, installed, version, False, progress)
    target.with_name(target.name + ":Zone.Identifier").write_text(
        "[ZoneTransfer]\r\nZoneId=3\r\n", encoding="ascii", newline=""
    )
    shutil.copytree(Path(sys.executable).parent, directory / "python")
    shutil.copy2(Path(__file__).with_name("update_install.py"), directory / "update_install.py")
    print(json.dumps({"digest": digest}), flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("directory", type=Path)
    parser.add_argument("installed")
    parser.add_argument("version")
    args = parser.parse_args()
    try:
        stage_installer(args.directory, args.installed, args.version)
    except ValueError as error:
        print(json.dumps({"error": str(error)}), flush=True)
        sys.exit(1)
    except OSError:
        print(json.dumps({"error": "Couldn’t download the update. Check your connection and available disk space."}), flush=True)
        sys.exit(1)
