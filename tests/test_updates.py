import unittest
from unittest.mock import patch
from urllib.error import URLError

from app.updates import UpdateChecker, release_result


def release(tag="v2.10.0", asset="QuillLatch-Setup-2.10.0-win-x64.exe"):
    return {"tag_name": tag, "draft": False, "prerelease": False,
            "assets": [{"name": asset, "state": "uploaded", "size": 10}]}


class ReleaseResultTests(unittest.TestCase):
    def test_compares_versions_numerically_and_uses_the_official_release_page(self):
        result = release_result(release(), "2.9.0", portable=False)
        self.assertEqual(result, {"status": "available", "version": "2.10.0",
                                  "url": "https://github.com/Abdelhaiben/QuillLatch/releases/tag/v2.10.0"})
        for installed in ("2.10.0", "3.0.0"):
            self.assertEqual(release_result(release(), installed, portable=False), {"status": "current"})

    def test_requires_a_completed_asset_for_the_right_edition(self):
        self.assertEqual(release_result(release(), "2.9.0", portable=True), {"status": "unavailable"})
        portable = release(asset="QuillLatch-Portable-2.10.0-win-x64.zip")
        self.assertEqual(release_result(portable, "2.9.0", portable=True)["status"], "available")
        portable["assets"][0]["state"] = "starter"
        self.assertEqual(release_result(portable, "2.9.0", portable=True), {"status": "unavailable"})

    def test_ignores_drafts_previews_and_malformed_tags(self):
        cases = [dict(release(), draft=True), dict(release(), prerelease=True), release(tag="v2.10.0-beta")]
        for candidate in cases:
            with self.subTest(candidate=candidate), self.assertRaises(ValueError):
                release_result(candidate, "2.9.0", portable=False)

    @patch("app.updates.fetch_release", side_effect=URLError("offline"))
    def test_offline_checks_fail_quietly_and_share_the_short_cache(self, fetch):
        checker = UpdateChecker("2.9.0", portable=False)
        self.assertEqual(checker.check(), {"status": "unavailable"})
        self.assertEqual(checker.check(), {"status": "unavailable"})
        fetch.assert_called_once()
