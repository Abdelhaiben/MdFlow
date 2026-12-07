import base64
from hashlib import sha256
from io import BytesIO
import json
from pathlib import Path
import stat
import sys
import unittest
from zipfile import BadZipFile, ZipFile, ZipInfo

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "app"))

from project_archive import LIMIT, asset_path, pack_project, unpack_project
from template_profiles import BASE

sys.path.pop(0)


PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j2ioAAAAASUVORK5CYII="
IMAGE = base64.b64decode(PNG)
HASH = sha256(IMAGE).hexdigest()
URI = "data:image/png;base64," + PNG


def project():
    rows = [
        {"id": "markdown", "kind": "markdown", "name": "Report", "content": "# Report\n![Chart](chart.png)",
         "settings": {"template": "custom-project"}, "details": {}, "references": [["chart.png", HASH]], "assetIds": [HASH]},
        {"id": "word", "kind": "word", "name": "Appendix", "content": '<img src="mdflow-asset:' + HASH + '">',
         "settings": {}, "details": {}, "references": [["chart.png", HASH]], "assetIds": [HASH]},
    ]
    return {"version": 1, "project": {"id": "project", "name": "Research", "defaultPreset": "print"},
            "documents": rows, "presets": [{"id": "print", "template": "custom-project", "name": "Print"}],
            "templates": {"custom-project": {**BASE, "name": "Project", "logo": URI}},
            "assets": {HASH: URI}}


def rewrite(entries):
    target = BytesIO()
    with ZipFile(target, "w") as archive:
        for path, data in entries:
            archive.writestr(path, data)
    return target.getvalue()


class ProjectArchiveTests(unittest.TestCase):
    def test_round_trip_shares_one_png_between_both_documents_and_logo(self):
        payload = project()
        packed = pack_project(payload)
        with ZipFile(BytesIO(packed)) as archive:
            self.assertEqual(archive.namelist(), ["manifest.json", asset_path(HASH)])
        restored = unpack_project(packed)
        self.assertEqual(restored["documents"], payload["documents"])
        self.assertEqual(restored["project"], payload["project"])
        self.assertEqual(restored["presets"], payload["presets"])
        self.assertEqual(restored["assets"], payload["assets"])
        self.assertEqual(restored["templates"]["custom-project"]["logo"], URI)

    def test_rejects_path_traversal_absolute_duplicate_unexpected_and_symlink_entries(self):
        with ZipFile(BytesIO(pack_project(project()))) as archive:
            entries = [(path, archive.read(path)) for path in archive.namelist()]
        link = ZipInfo(asset_path(HASH))
        link.create_system = 3
        link.external_attr = (stat.S_IFLNK | 0o777) << 16
        for name in ("../escape", "/manifest.json", "C:/manifest.json", "extra.txt"):
            with self.subTest(name=name), self.assertRaises(ValueError):
                unpack_project(rewrite([*entries, (name, b"x")]))
        with self.assertRaises(ValueError):
            unpack_project(rewrite([entries[0], (link, IMAGE)]))

    def test_rejects_invalid_manifest_missing_image_and_changed_hash(self):
        with ZipFile(BytesIO(pack_project(project()))) as archive:
            raw = archive.read("manifest.json")
        manifest = json.loads(raw)
        for replacement in ({**manifest, "version": 2}, {**manifest, "presets": []},
                            {**manifest, "documents": [{"kind": "word"}]}, {**manifest, "templates": {}}):
            with self.assertRaises(ValueError):
                unpack_project(rewrite([("manifest.json", json.dumps(replacement)), (asset_path(HASH), IMAGE)]))
        with self.assertRaises(ValueError):
            unpack_project(rewrite([("manifest.json", raw)]))
        with self.assertRaisesRegex(ValueError, "checksum"):
            unpack_project(rewrite([("manifest.json", raw), (asset_path(HASH), b"tampered")]))
        with self.assertRaises(BadZipFile):
            unpack_project(b"not a ZIP")

    def test_checks_uncompressed_size_before_reading(self):
        target = BytesIO()
        with ZipFile(target, "w", 8) as archive:
            with archive.open("manifest.json", "w") as stream:
                chunk = b"0" * (1024 * 1024)
                for _ in range(LIMIT // len(chunk) + 1):
                    stream.write(chunk)
        with self.assertRaisesRegex(ValueError, "expanded size"):
            unpack_project(target.getvalue())
