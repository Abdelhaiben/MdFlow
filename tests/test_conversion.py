import base64
import importlib.util
import io
import shutil
import subprocess
import sys
import unittest
from pathlib import Path
from unittest.mock import patch
from xml.etree import ElementTree as ET
from zipfile import BadZipFile, ZipFile

APP_DIR = Path(__file__).resolve().parents[1] / "app"
with patch.object(sys, "path", [str(APP_DIR), *sys.path]):
    spec = importlib.util.spec_from_file_location("mdflow_conversion_test_app", APP_DIR / "app.py")
    application = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(application)
    from export_options import collect_images, render_pdf

WORD_MAIN_TYPE = application.WORD_MAIN_TYPE
check_word_package = application.check_word_package
convert = application.convert


PANDOC = shutil.which("pandoc")
W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main"
M = "http://schemas.openxmlformats.org/officeDocument/2006/math"
PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLttAAAAABJRU5ErkJggg=="
DOCUMENT = r"""# Analysis

Read [the report](https://example.invalid/report) for a comparison.[^method]

- First result
  - Nested result
- Second result

| Metric | Value |
| --- | --- |
| Sample | 24 |

\[
A=\begin{bmatrix}1&2\\\3&4\end{bmatrix}
\]

![Document sample](images/chart.png)

[^method]: Calculated from the original measurements.
"""


class PdfBrowserTests(unittest.TestCase):
    def test_pdf_uses_another_browser_if_the_first_cannot_launch(self):
        def run(args, **_):
            if args[0] == "primary":
                raise subprocess.CalledProcessError(1, args)
            target = next(arg.split("=", 1)[1] for arg in args if arg.startswith("--print-to-pdf="))
            Path(target).write_bytes(b"%PDF-1.7")

        with patch("export_options.pdf_browsers", return_value=iter(["primary", "fallback"])), patch(
            "export_options.subprocess.run", side_effect=run
        ) as launch:
            self.assertEqual(render_pdf(b"<p>QA</p>", "primary"), b"%PDF-1.7")
            self.assertEqual([call.args[0][0] for call in launch.call_args_list], ["primary", "fallback"])


@unittest.skipUnless(PANDOC, "Pandoc is required for conversion fixtures")
class PandocConversionTests(unittest.TestCase):
    def test_preview_and_editable_docx_preserve_representative_content(self):
        attachments, _ = collect_images({"images/chart.png": "data:image/png;base64," + PNG})
        diagnostics = {}
        html = convert(DOCUMENT, "html5", PANDOC, images=attachments, image_mode="preview", diagnostics=diagnostics)
        for content in (b"<mtable>", b"<table>", b"<ul>", b"Nested result", b"footnote", b"<img", b"https://example.invalid/report"):
            self.assertIn(content, html)
        self.assertFalse(diagnostics)
        with ZipFile(io.BytesIO(convert(DOCUMENT, "docx", PANDOC, images=attachments))) as output:
            body = ET.fromstring(output.read("word/document.xml"))
            self.assertIsNotNone(body.find(f".//{{{M}}}oMath"))
            self.assertIsNotNone(body.find(f".//{{{M}}}m"))
            self.assertIsNotNone(body.find(f".//{{{W}}}tbl"))
            levels = [item.get(f"{{{W}}}val") for item in body.findall(f".//{{{W}}}ilvl")]
            self.assertIn("1", levels)
            self.assertIn(b"Calculated from the original", output.read("word/footnotes.xml"))
            self.assertIn(b"https://example.invalid/report", output.read("word/_rels/document.xml.rels"))
            self.assertIn(base64.b64decode(PNG), [output.read(name) for name in output.namelist() if name.startswith("word/media/")])

    def test_detected_fallbacks_keep_equation_source_and_image_description(self):
        source = r"Unknown equation $\unknowncommand{x}$." + "\n\n![Chart](https://example.invalid/chart.png)"
        diagnostics = {}
        html = convert(source, "html5", PANDOC, image_mode="preview", diagnostics=diagnostics)
        self.assertEqual(diagnostics, {"equationFallback": 1, "missingImages": 1})
        self.assertIn(b"unknowncommand", html)
        self.assertIn(b'data-image-target="https://example.invalid/chart.png"', html)
        self.assertNotIn(b"<img", html)


class WordPackageTests(unittest.TestCase):
    @staticmethod
    def package(document):
        content = io.BytesIO()
        with ZipFile(content, "w") as output:
            output.writestr("[Content_Types].xml", f'<Types><Override PartName="/word/document.xml" ContentType="{WORD_MAIN_TYPE}"/></Types>')
            output.writestr("_rels/.rels", "<Relationships/>")
            output.writestr("word/document.xml", document)
        return content.getvalue()

    def test_detects_actual_changes_and_comment_references(self):
        document = f'<w:document xmlns:w="{W}"><w:body><w:p><w:ins/><w:commentReference w:id="1"/></w:p></w:body></w:document>'
        diagnostics = {}
        check_word_package(self.package(document), diagnostics=diagnostics)
        self.assertEqual(diagnostics, {"comments": True, "trackedChanges": True})

    def test_plain_documents_and_malformed_packages(self):
        diagnostics = {}
        check_word_package(self.package(f'<w:document xmlns:w="{W}"/>'), diagnostics=diagnostics)
        self.assertEqual(diagnostics, {})
        with self.assertRaises(BadZipFile):
            check_word_package(b"not a zip")
        check_word_package(self.package("<broken"), diagnostics=diagnostics)
        self.assertEqual(diagnostics, {"wordScanIncomplete": True})
