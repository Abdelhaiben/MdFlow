from io import BytesIO
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch
from urllib.error import URLError

from app.updates import UpdateChecker, UpdateRedirect, download_update, release_result


def release(tag="v2.10.0", portable=False, repository="MdFlow"):
    version = tag[1:]
    root = f"https://github.com/Abdelhaiben/{repository}"
    filename = f"MdFlow-Portable-{version}-win-x64.zip" if portable else f"MdFlow-Setup-Compact-{version}-win-x64.exe"
    return {"tag_name": tag, "draft": False, "prerelease": False,
            "html_url": f"{root}/releases/tag/{tag}",
            "assets": [{"name": filename, "state": "uploaded", "size": 3,
                        "browser_download_url": f"{root}/releases/download/{tag}/{filename}",
                        "digest": "sha256:ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"}]}


class ReleaseResultTests(unittest.TestCase):
    def test_compares_versions_numerically_and_uses_compact_installers(self):
        result = release_result(release(), "2.9.0", portable=False)
        self.assertEqual(result["status"], "available")
        self.assertEqual(result["version"], "2.10.0")
        self.assertEqual(result["filename"], "MdFlow-Setup-Compact-2.10.0-win-x64.exe")
        for installed in ("2.10.0", "3.0.0"):
            self.assertEqual(release_result(release(), installed, portable=False), {"status": "current"})

    def test_requires_a_complete_verified_asset_for_the_right_edition(self):
        self.assertEqual(release_result(release(), "2.9.0", portable=True), {"status": "unavailable"})
        portable = release(portable=True)
        self.assertEqual(release_result(portable, "2.9.0", portable=True)["status"], "available")
        for field, value in [("state", "starter"), ("size", 999_999_999),
                             ("digest", "malformed"), ("browser_download_url", "https://example.invalid/file")]:
            candidate = release(portable=True)
            candidate["assets"][0][field] = value
            self.assertEqual(release_result(candidate, "2.9.0", portable=True), {"status": "unavailable"})

    def test_ignores_drafts_previews_and_malformed_tags(self):
        cases = [dict(release(), draft=True), dict(release(), prerelease=True), release(tag="v2.10.0-beta")]
        for candidate in cases:
            with self.subTest(candidate=candidate), self.assertRaises(ValueError):
                release_result(candidate, "2.9.0", portable=False)

    def test_accepts_canonical_links_from_the_renamed_repository(self):
        for name in ("QuillLatch", "MdFlow"):
            source = release(repository=name)
            result = release_result(source, "2.9.0", portable=False)
            self.assertEqual(result["url"], source["assets"][0]["browser_download_url"])
        for wrong in ("https://github.com/another-owner/MdFlow/releases/tag/v2.10.0",
                      "https://github.com/Abdelhaiben/MdFlow/releases/tag/v2.11.0"):
            with self.subTest(wrong=wrong), self.assertRaises(ValueError):
                release_result(dict(release(), html_url=wrong), "2.9.0", portable=False)

    @patch("app.updates.fetch_release", side_effect=URLError("offline"))
    def test_offline_checks_fail_quietly_and_share_the_short_cache(self, fetch):
        checker = UpdateChecker("2.9.0", portable=False)
        self.assertEqual(checker.check(), {"status": "unavailable"})
        self.assertEqual(checker.check(), {"status": "unavailable"})
        fetch.assert_called_once()

    @patch("app.updates.fetch_release", return_value=release(portable=True))
    @patch("app.updates.build_opener")
    def test_download_checks_size_and_hash_before_returning_a_file(self, opener, _):
        for body, valid in [(b"abc", True), (b"xyz", False), (b"abcd", False), (b"ab", False)]:
            opener.return_value.open.return_value = BytesIO(body)
            with TemporaryDirectory() as directory:
                if valid:
                    path, digest = download_update(Path(directory), "2.9.0", "2.10.0", True)
                    self.assertEqual(path.read_bytes(), b"abc")
                    self.assertEqual(digest[:10], "ba7816bf8f")
                else:
                    with self.assertRaises(ValueError):
                        download_update(Path(directory), "2.9.0", "2.10.0", True)

    def test_blocks_non_github_release_redirects(self):
        for url in ("https://127.0.0.1/asset", "https://release-assets.githubusercontent.com@bad.example/",
                    "http://release-assets.githubusercontent.com/asset"):
            with self.subTest(url=url), self.assertRaises(ValueError):
                UpdateRedirect().redirect_request(None, None, 302, "", {}, url)
