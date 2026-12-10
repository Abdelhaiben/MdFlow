import base64
import importlib.util
from hashlib import sha256
from io import BytesIO
import json
from pathlib import Path
import shutil
import struct
import sys
from tempfile import TemporaryDirectory
from types import SimpleNamespace
import unittest
from xml.etree import ElementTree as ET
from zipfile import ZipFile
from unittest.mock import patch
from fixtures.native_word import fixture as word_fixture

APP_DIR = Path(__file__).resolve().parents[1] / "app"
with patch.object(sys, "path", [str(APP_DIR), *sys.path]):
    spec = importlib.util.spec_from_file_location("mdflow_bridge_test_app", APP_DIR / "app.py")
    application = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(application)
    from bridge_conversion import convert_bridge
    from latex_sources import export_source_zip
    from project_archive import pack_project, unpack_project
    from template_profiles import W
    from template_studio import CT, DOC_TYPE, DOT_TYPE, REL, analyze_latex, analyze_word, static_wmf, word_preview_package, word_reference
    from word_conversion import OFFICE_REL, self_contained_word
    from word_layout import format_word_document
    from word_page_edit import replace_word_text
    convert = application.convert

PANDOC = shutil.which("pandoc")
PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLttAAAAABJRU5ErkJggg=="
MARKDOWN = """---
title: Groundwater monitoring
author: Field Methods Group
---

# Sampling method

Each **station** was measured at the same time. The mean is $\\bar{x}$. [@wilson1927]

| Station | Reading |
|---------|---------|
| North   | 1.30    |
| South   | 1.25    |

- [x] Check calibration
- [ ] Repeat the eastern reading

![Observation chart](figures/observation.png)

Read the notes for weather conditions.[^weather]

[^weather]: The survey was recorded after rain.
"""
TEX = r"""\documentclass[11pt,a4paper]{report}
\usepackage[margin=1.1in]{geometry}
\usepackage{amsmath}
\usepackage{local-layout}
\title{Groundwater monitoring}
\author{Field Methods Group}
\begin{document}
\maketitle
\input{chapters/method}
\bibliography{sources}
\end{document}
"""
CHAPTER = r"""\chapter{Sampling method}

Each \textbf{station} was measured independently \cite{wilson1927}.
The arithmetic mean is $\bar{x}$.\footnote{The survey was recorded after rain.}

\begin{tabular}{lr}
Station & Reading \\
North & 1.30 \\
South & 1.25
\end{tabular}

\begin{figure}
\includegraphics{../figures/ignored.png}
\includegraphics{figures/observation.png}
\caption{Observation chart}
\end{figure}

\begin{customnote}
Keep the native block and accompanying definition.
\end{customnote}

\localmark{Survey metadata}
\input{sections/repeat}
"""


def thesis():
    files = [
        ("main", "main.tex", TEX), ("method", "chapters/method.tex", CHAPTER),
        ("nested", "chapters/sections/repeat.tex", "Repeat each eastern reading.\n"),
        ("style", "local-layout.sty", r"\newcommand{\localmark}[1]{\textit{#1}}"),
        ("bib", "sources.bib", "@article{wilson1927, title={Probable inference}, year={1927}}\n"),
        ("figure", "figures/observation.png", PNG),
    ]
    return {"version": 1, "imported": True, "main": "main",
            "files": [{"id": key, "path": path, "data": data} for key, path, data in files]}


def modified_package(original, changes):
    target = BytesIO()
    with ZipFile(BytesIO(original)) as source, ZipFile(target, "w") as output:
        for name in source.namelist():
            output.writestr(name, changes.get(name, source.read(name)))
        for name, data in changes.items():
            if name not in source.namelist():
                output.writestr(name, data)
    return target.getvalue()


@unittest.skipUnless(PANDOC, "Pandoc is required")
class BridgeConversionTests(unittest.TestCase):
    def test_word_page_edit_preserves_native_parts_and_rejects_unmapped_text(self):
        body = "# Groundwater monitoring\n\n" + MARKDOWN.partition("# Sampling method")[2] + "\nStation checks.\n"
        source = convert(body, "docx", PANDOC)
        edited = replace_word_text(source, "Groundwater monitoring", "Surface water & groundwater")
        with ZipFile(BytesIO(source)) as original, ZipFile(BytesIO(edited)) as updated:
            self.assertEqual(original.namelist(), updated.namelist())
            changed = [name for name in original.namelist() if original.read(name) != updated.read(name)]
            self.assertEqual(changed, ["word/document.xml"])
            main = ET.fromstring(updated.read("word/document.xml"))
            self.assertIn("Surface water & groundwater", [node.text for node in main.iter(W + "t")])
            self.assertEqual(main.find(".//" + W + "pStyle").get(W + "val"), "Heading1")
        with self.assertRaisesRegex(ValueError, "more than once"):
            replace_word_text(source, "Station", "Location")
        with self.assertRaisesRegex(ValueError, "formatting"):
            replace_word_text(source, "Each station was measured", "Each site was measured")
        with self.assertRaisesRegex(ValueError, "could not be found"):
            replace_word_text(source, "missing phrase", "text")

    def test_all_directions_with_editable_word_and_multifile_thesis(self):
        image = "data:image/png;base64," + PNG
        # The Word source goes through real DOCX generation and the released editor import path.
        word = convert(MARKDOWN, "docx", PANDOC, images={"figures/observation.png": {"uri": image}})
        html = convert(word, "html5", PANDOC, input_format="docx", image_mode="preview").decode()
        payloads = {"markdown": {"content": MARKDOWN, "images": {"figures/observation.png": image}},
                    "word": {"content": html}, "latex": {"tree": thesis()}}
        for source, payload in payloads.items():
            for target in payloads.keys() - {source}:
                with self.subTest(source=source, target=target):
                    review = convert_bridge({"source": source, "target": target, **payload}, PANDOC, convert)
                    features = review["fidelity"]["sourceFeatures"]
                    self.assertTrue({"Header", "Strong", "Table", "Note", "Math", "Image"} <= features.keys())
                    self.assertTrue(any(block.get("mapping") for block in review["interchange"]["blocks"]))
                    if source == "latex":
                        self.assertIn("sources.bib", review["preservedNative"])
                        self.assertIn("local-layout.sty", review["preservedNative"])
                        self.assertIn("../figures/ignored.png", review["missingResources"])
                        self.assertTrue(any("customnote" in item["excerpt"] or "localmark" in item["excerpt"]
                                            for item in review["unsupported"]))
                    if source in {"markdown", "latex"}:
                        self.assertGreater(features.get("Cite", 0), 0)
                    converted = review["converted"]
                    if target == "word":
                        self.assertIn("Sampling method", converted["html"])
                        self.assertIn("<math", converted["html"])
                        self.assertIn("data:image/png;base64", converted["html"])
                    if target == "markdown":
                        self.assertIn("Sampling method", converted["markdown"])
                        self.assertTrue(converted["images"])
                    if target == "latex":
                        self.assertTrue(any(file["path"].endswith(".png") for file in converted["latex"]["files"]))

    def test_word_native_package_and_fallback(self):
        with TemporaryDirectory() as directory:
            for path in (APP_DIR / "resources" / "templates").glob("reference*.docx"):
                fixture = format_word_document(path.read_bytes(), True, paper="A4", orientation="landscape", header="Field Methods")
                with ZipFile(BytesIO(fixture)) as package:
                    types = package.read("[Content_Types].xml").replace(DOC_TYPE.encode(), DOT_TYPE.encode())
                fixture = modified_package(fixture, {"[Content_Types].xml": types})
                profile = analyze_word(fixture)
                self.assertTrue(profile["capabilities"]["native"])
                self.assertEqual(profile["profile"]["header"], "Field Methods")
                self.assertTrue(profile["profile"]["pageNumbers"])
                self.assertIn("Heading6", profile["design"]["styles"])
                self.assertTrue(profile["design"]["themeFonts"])
                self.assertEqual(profile["design"]["sections"][-1]["page"]["orientation"], "landscape")
                new_path = Path(directory) / "reference.docx"
                new_path.write_bytes(word_reference(fixture))
                document = convert("# New report\n\nUse this text.", "docx", PANDOC, reference_doc=new_path)
                with ZipFile(BytesIO(document)) as package:
                    main = ET.fromstring(package.read("word/document.xml"))
                    self.assertEqual("".join(node.text for node in main.iter(W + "t")), "New reportUse this text.")
                    self.assertIn("word/theme/theme1.xml", package.namelist())
                    self.assertTrue(any(b"Field Methods" in package.read(name) for name in package.namelist() if "header" in name))
                    self.assertIsNotNone(main.find(f".//{W}pgSz"))
                blocked = modified_package(fixture, {"word/embeddings/unknown.bin": b"unsupported"})
                self.assertFalse(analyze_word(blocked)["capabilities"]["native"])
                with self.assertRaises(ValueError):
                    word_reference(blocked)
                with self.assertRaisesRegex(ValueError, "without macros"):
                    analyze_word(modified_package(fixture, {"word/vbaProject.bin": b"marker"}))

        corporate = (APP_DIR / "resources" / "templates" / "reference-business.docx").read_bytes()
        with ZipFile(BytesIO(corporate)) as package:
            main = ET.fromstring(package.read("word/document.xml"))
            layout = main.find(f"{W}body/{W}sectPr")
            content = main.find(W + "body")
            table = ET.Element(W + "tbl")
            table_props = ET.SubElement(table, W + "tblPr")
            ET.SubElement(table_props, W + "tblStyle", {W + "val": "FieldReadings"})
            content.insert(list(content).index(layout), table)
            styles = ET.fromstring(package.read("word/styles.xml"))
            style = ET.SubElement(styles, W + "style", {W + "styleId": "FieldReadings", W + "type": "table"})
            ET.SubElement(style, W + "name", {W + "val": "Field readings"})
            table_style = ET.SubElement(style, W + "tblPr")
            ET.SubElement(table_style, W + "shd", {W + "fill": "B8D6F0"})
        tagged = modified_package(corporate, {"word/document.xml": ET.tostring(main), "word/styles.xml": ET.tostring(styles)})
        imported = analyze_word(tagged)
        self.assertEqual(imported["design"]["tables"]["FieldReadings"]["shd"]["fill"], "B8D6F0")
        html = "<p>Trial</p><table><tr><th>Station</th></tr><tr><td>North</td></tr></table>"
        result = application.export_document({"nativeTemplate": base64.b64encode(tagged).decode()}, html,
                                             "html", "modern", SimpleNamespace(pandoc=PANDOC), "docx")
        with ZipFile(BytesIO(result)) as package:
            new_document = ET.fromstring(package.read("word/document.xml"))
            applied = new_document.find(f".//{W}tblPr/{W}tblStyle")
            self.assertEqual(applied.get(W + "val"), "FieldReadings")


class BridgeArchiveTests(unittest.TestCase):
    def test_word_preview_flattens_only_the_saved_picture_and_rejects_external_content(self):
        sample = (APP_DIR / "resources" / "templates" / "reference-academic.docx").read_bytes()
        namespace = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"
        vml = "urn:schemas-microsoft-com:vml"
        with ZipFile(BytesIO(sample)) as package:
            document = ET.fromstring(package.read("word/document.xml"))
            paragraph = document.find(f"{W}body/{W}p")
            run = ET.SubElement(paragraph, W + "r")
            obj = ET.SubElement(run, W + "object")
            shape = ET.SubElement(obj, "{" + vml + "}shape", {"style": "width:80pt;height:14pt"})
            ET.SubElement(shape, "{" + vml + "}imagedata", {"{" + namespace + "}id": "savedEquation"})
            ET.SubElement(obj, "{urn:schemas-microsoft-com:office:office}OLEObject", {
                "Type": "Embed", "{" + namespace + "}id": "embeddedEquation",
            })
            rels = ET.fromstring(package.read("word/_rels/document.xml.rels"))
            ET.SubElement(rels, REL + "Relationship", {"Id": "savedEquation", "Target": "media/equation.png", "Type": OFFICE_REL + "image"})
            ET.SubElement(rels, REL + "Relationship", {"Id": "embeddedEquation", "Target": "embeddings/equation.bin", "Type": OFFICE_REL + "oleObject"})
            types = ET.fromstring(package.read("[Content_Types].xml"))
            ET.SubElement(types, CT + "Override", {"PartName": "/word/media/equation.png", "ContentType": "image/png"})
        changes = {"word/document.xml": ET.tostring(document), "word/_rels/document.xml.rels": ET.tostring(rels),
                   "[Content_Types].xml": ET.tostring(types), "word/media/equation.png": base64.b64decode(PNG),
                   "word/embeddings/equation.bin": b"payload"}
        original = modified_package(sample, changes)
        preview, objects = word_preview_package(original)
        self.assertEqual(objects, 1)
        self.assertTrue(self_contained_word(preview))
        with ZipFile(BytesIO(preview)) as package:
            after = ET.fromstring(package.read("word/document.xml"))
            self.assertEqual([item.text for item in after.iter(W + "t")], [item.text for item in document.iter(W + "t")])
            self.assertIsNotNone(after.find(f".//{W}pict"))
            self.assertNotIn("word/embeddings/equation.bin", package.namelist())
        ET.SubElement(rels, REL + "Relationship", {"Id": "external", "Target": "https://example.invalid/a",
                                                  "Type": OFFICE_REL + "image", "TargetMode": "External"})
        with self.assertRaisesRegex(ValueError, "external content"):
            word_preview_package(modified_package(sample, {**changes, "word/_rels/document.xml.rels": ET.tostring(rels)}))

        metacanvas = b"\xd7\xcd\xc6\x9a" + bytes(18)
        metaheader = struct.pack("<HHHIHIH", 1, 9, 0x300, 17, 1, 5, 0)
        comment = struct.pack("<IHHH", 5, 0x626, 15, 0)
        end = struct.pack("<IH", 3, 0)
        original_wmf = metacanvas + metaheader + comment + end
        self.assertEqual(static_wmf(original_wmf)[40:], end)
        with self.assertRaisesRegex(ValueError, "unsupported drawing records"):
            static_wmf(original_wmf[:46] + struct.pack("<H", 1) + original_wmf[48:])

    def test_thesis_template_inspection_and_archive_v3_round_trip(self):
        tree = thesis()
        read = analyze_latex(tree)
        self.assertIn("documentclass", read["design"]["declarations"])
        self.assertIn("newcommand", read["design"]["declarations"])
        self.assertIn("sources.bib", read["design"]["paths"])
        self.assertEqual(read["profile"]["left"], 1.1)
        self.assertTrue(read["capabilities"]["profile"])
        source = export_source_zip(tree)
        fingerprint = sha256(source).hexdigest()
        template = {"version": 1, "id": "template-one", "name": "Field thesis", "kind": "latex", "mode": "native",
                    "sourceFingerprint": fingerprint, "createdAt": 1, "updatedAt": 2, "projectId": "project", "profile": {}}
        rows = [{"id": key, "schema": 3 if kind == "latex" else 2, "kind": kind, "name": key, "content": content,
                 "settings": {"studioTemplate": "template-one"} if kind == "latex" else {},
                 "details": {}, "references": [], "assetIds": [], "createdAt": 1, "updatedAt": 1, "revision": 1, "favorite": False}
                for key, kind, content in (("md", "markdown", MARKDOWN), ("tex", "latex", json.dumps(tree)))]
        family = {"version": 1, "id": "family", "name": "Field thesis", "createdAt": 1, "updatedAt": 2,
                  "members": [{"id": row["id"], "kind": row["kind"], "fingerprint": fingerprint} for row in rows],
                  "baselines": [{"source": "md", "target": "tex", "sourceHash": fingerprint, "targetHash": fingerprint,
                                "adapter": 1, "mapping": 1}]}
        manifest = {"version": 3, "project": {"id": "project", "name": "Field", "defaultPreset": None},
                    "documents": rows, "presets": [], "templates": {}, "assets": {}, "families": [family],
                    "studioTemplates": [{"template": template, "filename": "thesis.zip", "original": base64.b64encode(source).decode()}]}
        restored = unpack_project(pack_project(manifest))
        self.assertEqual(restored["families"], [family])
        self.assertEqual(base64.b64decode(restored["studioTemplates"][0]["original"]), source)
        self.assertEqual({file["path"] for file in restored["studioTemplates"][0]["tree"]["files"]},
                         {file["path"] for file in tree["files"]})
        with self.assertRaisesRegex(ValueError, "family member"):
            pack_project({**manifest, "documents": rows[:1]})

    def test_native_word_archive_deduplicates_and_validates_package_revisions(self):
        original = word_fixture()
        current = replace_word_text(original, "Field Notes", "Updated Field Notes")
        packages = {sha256(data).hexdigest(): base64.b64encode(data).decode() for data in (original, current)}
        source, edited = packages
        records = [{"id": id, "schema": 2, "kind": "word", "name": id, "content": "<p>Updated Field Notes</p>",
                    "settings": {}, "details": {}, "references": [], "assetIds": [], "createdAt": 1,
                    "updatedAt": 2, "revision": 2, "favorite": False} for id in ("field", "copy")]
        native = [{"id": row["id"], "filename": "Field.docx", "original": source, "current": edited,
                   "baseline": None, "design": "original"} for row in records]
        manifest = {"version": 4, "project": {"id": "project", "name": "Field", "defaultPreset": None},
                    "documents": records, "presets": [], "templates": {}, "assets": {}, "families": [],
                    "wordDocuments": native, "wordPackages": packages}
        packed = pack_project(manifest)
        with ZipFile(BytesIO(packed)) as archive:
            self.assertEqual(set(archive.namelist()), {"manifest.json", "word/" + source, "word/" + edited})
        restored = unpack_project(packed)
        self.assertEqual(restored["wordDocuments"], native)
        self.assertEqual(restored["wordPackages"], packages)
        with self.assertRaisesRegex(ValueError, "checksum"):
            pack_project({**manifest, "wordPackages": {**packages, edited: packages[source]}})
        with patch("project_archive.WORD_EXPANDED_LIMIT", 1):
            with self.assertRaisesRegex(ValueError, "Export the documents as DOCX"):
                unpack_project(packed)
        malformed = modified_package(original, {"../outside.xml": b"<x/>"})
        digest = sha256(malformed).hexdigest()
        with self.assertRaisesRegex(ValueError, "unsafe"):
            pack_project({**manifest, "wordDocuments": [{**row, "original": digest} for row in native],
                          "wordPackages": {digest: base64.b64encode(malformed).decode(), edited: packages[edited]}})
        malformed = modified_package(original, {"word/document.xml": b"<unclosed>"})
        digest = sha256(malformed).hexdigest()
        with self.assertRaisesRegex(ValueError, "malformed XML"):
            pack_project({**manifest, "wordDocuments": [{**row, "original": digest} for row in native],
                          "wordPackages": {digest: base64.b64encode(malformed).decode(), edited: packages[edited]}})
