from io import BytesIO
from pathlib import Path
import sys
import unittest
from unittest.mock import patch
from zipfile import ZipFile
import base64
from copy import deepcopy
from xml.etree import ElementTree as ET

from fixtures.native_word import PNG, fixture


with patch.object(sys, "path", [str(Path(__file__).resolve().parents[1] / "app"), *sys.path]):
    from word_native import project_docx
    from word_page_edit import synchronize_word, update_word_run


class NativeWordTests(unittest.TestCase):
    def test_shared_word_batch_adds_a_row_to_a_simple_table_and_guards_merges(self):
        source = fixture()
        model = project_docx(source)
        table = model["sections"][0]["blocks"][2]
        row = {"index": None, "cells": [{"row": None, "column": None,
                                         "paragraphs": [{"id": None, "runs": [{"text": "New value"}]}]} for _ in range(2)]}
        def append_row(package, projected):
            rows = [{"index": i, "cells": [{"row": i, "column": j,
                     "paragraphs": [{"id": p["index"], "keep": True} for p in cell["blocks"]]}
                    for j, cell in enumerate(item["cells"])]} for i, item in enumerate(projected["rows"])]
            return synchronize_word(package, {"fingerprint": project_docx(package)["fingerprint"],
                                    "edits": [], "groups": [], "tables": [{"index": projected["index"], "rows": [*rows, row]}]})
        with self.assertRaisesRegex(ValueError, "complex grid|merged or protected"):
            append_row(source, table)
        namespace = "{http://schemas.openxmlformats.org/wordprocessingml/2006/main}"
        target = BytesIO()
        with ZipFile(BytesIO(source)) as original, ZipFile(target, "w") as copy:
            for name in original.namelist():
                value = original.read(name)
                if name == "word/document.xml":
                    root = ET.fromstring(value)
                    first = root.find(".//" + namespace + "tr")
                    cell = first.find(namespace + "tc")
                    props = cell.find(namespace + "tcPr")
                    props.remove(props.find(namespace + "gridSpan"))
                    first.append(deepcopy(cell))
                    value = ET.tostring(root)
                copy.writestr(name, value)
        source = target.getvalue()
        table = project_docx(source)["sections"][0]["blocks"][2]
        result = append_row(source, table)
        table = project_docx(result)["sections"][0]["blocks"][2]
        self.assertEqual(len(table["rows"]), 3)
        self.assertEqual(table["rows"][2]["cells"][1]["blocks"][0]["runs"][0]["text"], "New value")
        self.assertEqual(table["rows"][0]["cells"][0]["style"]["shade"], "#CCE6F7")

    def test_shared_word_batch_preserves_mixed_runs_and_package_parts(self):
        source = fixture()
        model = project_docx(source)
        title, body = model["sections"][0]["blocks"][:2]
        first, second = body["runs"]
        changes = {"fingerprint": model["fingerprint"], "groups": [], "edits": [{
            "id": body["index"], "properties": {"align": "center", "spacing": "150"},
            "runs": [{"origin": body["index"], "run": first["run"], "text": "Mixed ", "format": {}},
                     {"origin": body["index"], "run": first["run"], "text": "replacement", "format": {"bold": True}},
                     {"origin": body["index"], "run": second["run"], "text": " paragraph", "format": {}}],
        }]}
        edited = synchronize_word(source, changes)
        changed = project_docx(edited)["sections"][0]["blocks"][1]
        self.assertEqual(changed["style"]["align"], "center")
        self.assertEqual(changed["style"]["line"], 1.5)
        self.assertEqual([r["style"]["font"] for r in changed["runs"]], ["Calibri", "Calibri", "Georgia"])
        self.assertTrue(changed["runs"][1]["style"]["bold"])
        self.assertTrue(changed["runs"][2]["style"]["italic"])
        with ZipFile(BytesIO(source)) as original, ZipFile(BytesIO(edited)) as exported:
            self.assertEqual([name for name in original.namelist() if original.read(name) != exported.read(name)], ["word/document.xml"])
        self.assertEqual(synchronize_word(source, {"fingerprint": model["fingerprint"], "groups": [], "edits": []}), source)
        with self.assertRaisesRegex(ValueError, "source changed"):
            synchronize_word(edited, changes)
        picture = {"kind": "image", "image": "data:image/png;base64," + base64.b64encode(PNG).decode(),
                   "width": 80, "alt": "Shared editor image"}
        inserted = synchronize_word(source, {"fingerprint": model["fingerprint"], "edits": [], "groups": [
            {"ids": [title["index"], body["index"]], "paragraphs": [
                {"id": title["index"], "keep": True}, {"id": None, "runs": [picture]},
                {"id": body["index"], "keep": True}]}]})
        picture_paragraph = project_docx(inserted)["sections"][0]["blocks"][1]
        self.assertEqual(picture_paragraph["runs"][0]["alt"], "Shared editor image")
        self.assertEqual(picture_paragraph["runs"][0]["width"], 80)

    def test_word_projection_keeps_original_design(self):
        model = project_docx(fixture())
        portrait, landscape = model["sections"]
        self.assertLess(portrait["width"], portrait["height"])
        self.assertGreater(landscape["width"], landscape["height"])
        self.assertEqual(portrait["margins"]["left"], 63)
        self.assertEqual(portrait["header"][0]["runs"][0]["text"], "Survey register")
        self.assertEqual(portrait["footer"][0]["runs"][0]["label"], "1")
        title, prose, table, image, caption, floating, numbered, _ = portrait["blocks"]
        self.assertEqual(title["style"]["align"], "center")
        self.assertEqual(title["runs"][0]["style"], {"font": "Times New Roman", "size": 18, "bold": True})
        self.assertEqual(prose["style"], {"align": "justify", "left": 12, "first": 18, "before": 4,
                                          "after": 7, "line": 1.25, "keepNext": True})
        self.assertEqual([item["style"]["size"] for item in prose["runs"]], [12, 17])
        self.assertEqual([item["style"]["font"] for item in prose["runs"]], ["Calibri", "Georgia"])
        self.assertEqual(prose["runs"][1]["style"]["shade"], "#FFFF00")
        self.assertEqual(table["borders"]["top"]["style"], "double")
        self.assertEqual(table["rows"][0]["cells"][0]["span"], 2)
        self.assertEqual(table["rows"][0]["cells"][0]["style"]["shade"], "#CCE6F7")
        self.assertEqual(image["runs"][0]["width"], 100)
        self.assertEqual(caption["style"]["align"], "center")
        self.assertEqual(floating["runs"][0]["wrap"], "right")
        self.assertEqual(numbered["label"], "3.")
        self.assertEqual(len(model["assets"]), 1)
        self.assertTrue(landscape["blocks"][0]["runs"][1]["page"])

    def test_source_revision_text_and_formatting_remain_mapped(self):
        source = fixture()
        model = project_docx(source)
        title = model["sections"][0]["blocks"][0]
        request = {"fingerprint": model["fingerprint"], "paragraph": title["index"], "run": title["runs"][0]["run"],
                   "expected": "Field Notes", "text": "Survey Notes",
                   "format": {"align": "right", "italic": True, "size": 21, "color": "#332211", "font": "Georgia"}}
        saved = update_word_run(source, request)
        with ZipFile(BytesIO(source)) as original, ZipFile(BytesIO(saved)) as edited:
            self.assertEqual(original.namelist(), edited.namelist())
            self.assertEqual([name for name in original.namelist() if original.read(name) != edited.read(name)],
                             ["word/document.xml"])
        title = project_docx(saved)["sections"][0]["blocks"][0]
        self.assertEqual(title["style"]["align"], "right")
        self.assertEqual(title["runs"][0]["text"], "Survey Notes")
        self.assertEqual(title["runs"][0]["style"], {"font": "Georgia", "size": 21, "bold": True, "italic": True, "color": "#332211"})
        with self.assertRaisesRegex(ValueError, "source changed"):
            update_word_run(saved, request)
        with self.assertRaisesRegex(ValueError, "current editable mapping"):
            update_word_run(source, {**request, "expected": "another portion"})
        with self.assertRaisesRegex(ValueError, "Unsupported Word formatting"):
            update_word_run(source, {**request, "format": {"font": "url(bad://font)"}})

        signed = BytesIO(source)
        with ZipFile(signed, "a") as package:
            package.writestr("_xmlsignatures/sig1.xml", "<Signature/>")
        read_only = project_docx(signed.getvalue())
        self.assertIn("digitally signed", read_only["restriction"])
        self.assertIsNone(read_only["sections"][0]["blocks"][0]["runs"][0]["run"])
        with self.assertRaisesRegex(ValueError, "digitally signed"):
            update_word_run(signed.getvalue(), {**request, "fingerprint": read_only["fingerprint"]})
