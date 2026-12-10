"""Serve the Markdown editor and convert documents using the local Pandoc binary."""

import argparse
import base64
from binascii import Error as Base64Error
import errno
from html import escape
from http.client import HTTPConnection, HTTPException
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import io
import json
import os
from pathlib import Path, PurePosixPath
import re
import secrets
import shutil
import socket
import subprocess
import sys
from tempfile import TemporaryDirectory
from threading import Thread
import webbrowser
from urllib.parse import parse_qs, urlsplit
from uuid import uuid4
from xml.etree import ElementTree
from xml.parsers.expat import ExpatError
from zipfile import BadZipFile, ZIP_DEFLATED, ZIP_STORED, ZipFile
from zlib import error as DecompressionError

from ai_studio import AIError, BODY_LIMIT as AI_BODY_LIMIT, Studio
from bridge_conversion import convert_bridge
from export_options import IMAGE_URI, LOGO_LIMIT, PdfUnavailable, collect_images, document_html, pdf_browser, render_pdf, rich_images
from latex_compiler import LatexCompiler
from latex_sources import SOURCE_LIMIT, SOURCE_TRANSPORT_LIMIT, export_source_zip, import_source_zip, validate_tree
from markdown_math import normalize_math
from project_archive import LIMIT as ARCHIVE_LIMIT, TRANSPORT_LIMIT, pack_project, read_json, unpack_project
from template_profiles import MARGINS, PRESETS, TABLE_STYLES, extract_profile, validate_profile
from template_studio import analyze_latex, analyze_word, native_table_style, word_preview_package, word_reference
from updates import VERSION, UpdateChecker, download_update
from word_conversion import WORD_OUTPUTS, WordConversionError, convert_with_word, self_contained_word, word_renderer
from word_layout import format_word_document
from word_native import project_docx
from word_page_edit import replace_word_text, synchronize_word, update_word_run


ROOT = Path(__file__).resolve().parent
MANIFEST = ROOT / "package.json"
if not MANIFEST.is_file():
    MANIFEST = ROOT.parent / "package.json"
HOST = "127.0.0.1"
DEFAULT_PORT = 18765
APP_ID = "markdown-to-word"
APP_NAME = "MdFlow"
APP_VERSION = json.loads(MANIFEST.read_text(encoding="utf-8"))["version"]
APP_PROTOCOL = 13
MARKDOWN_LIMIT = 2 * 1024 * 1024
RICH_LIMIT = 22 * 1024 * 1024
REQUEST_LIMIT = 32 * 1024 * 1024
WORD_LIMIT = 10 * 1024 * 1024
WORD_EXPANDED_LIMIT = 64 * 1024 * 1024
MARKDOWN_FORMAT = "gfm-raw_html-yaml_metadata_block+definition_lists+subscript+superscript"
MARKDOWN_WRITER = "gfm+definition_lists+subscript+superscript-tex_math_gfm+tex_math_dollars"
WORD_TYPE = "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
WORD_MAIN_TYPE = "application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"
STATIC_FILES = {
    "/": ("web/index.html", "text/html; charset=utf-8"),
    "/index.html": ("web/index.html", "text/html; charset=utf-8"),
    "/styles.css": ("web/styles.css", "text/css; charset=utf-8"),
    "/document.css": ("web/document.css", "text/css; charset=utf-8"),
    "/editor.bundle.js": ("web/editor.bundle.js", "text/javascript; charset=utf-8"),
    "/appearance.js": ("web/appearance.js", "text/javascript; charset=utf-8"),
    "/icon.svg": ("web/icon.svg", "image/svg+xml"),
    "/vendor/pdf.min.mjs": ("web/vendor/pdf.min.mjs", "text/javascript; charset=utf-8"),
    "/vendor/pdf.worker.min.mjs": ("web/vendor/pdf.worker.min.mjs", "text/javascript; charset=utf-8"),
    "/vendor/dm-sans-latin.woff2": ("web/vendor/dm-sans-latin.woff2", "font/woff2"),
}
EXPORTS = {
    "docx": ("docx", WORD_TYPE),
    "pdf": ("html5", "application/pdf"),
    "html": ("html5", "text/html; charset=utf-8"),
    "markdown": (MARKDOWN_WRITER, "text/markdown; charset=utf-8"),
    "text": ("plain", "text/plain; charset=utf-8"),
    "markdown-zip": (MARKDOWN_WRITER, "application/zip"),
}
CONVERTER_OUTPUTS = {
    **EXPORTS,
    "rtf": ("rtf", "application/rtf"),
    "odt": ("odt", "application/vnd.oasis.opendocument.text"),
}
CONVERTER_INPUTS = {"docx", "markdown", "html", "text", "rtf", "odt", "pdf"}
WORD_TEMPLATES = {
    "modern": "reference.docx",
    "business": "reference-business.docx",
    "academic": "reference-academic.docx",
}
TABLE_STYLE = re.compile(rb'(<(?:td|th|col)\b[^<>]*?) style="([^"]*)"')
ALIGNMENT = re.compile(rb"text-align:\s*(center|right)\b")
COLUMN_WIDTH = re.compile(rb"(?:^|;\s*)width:\s*(\d+(?:\.\d+)?%)")
CELL_SHADE = re.compile(rb'(<t[dh]\b[^<>]*? data-mdword-shade="(#[0-9a-fA-F]{6})"[^<>]*?)(>)')


def table_alignment(match):
    if match[1].startswith(b"<col"):
        width = COLUMN_WIDTH.search(match[2])
        if width:
            return match[1] + b' style="width:' + width[1] + b'"'
    alignment = ALIGNMENT.search(match[2])
    if alignment:
        return match[1] + b' data-align="' + alignment[1] + b'"'
    return match[1]


def convert(document, output_format, pandoc, template="modern", *,
            input_format=MARKDOWN_FORMAT, images=None, image_mode="embed", toc=False, headings="atx",
            math_warnings=None, diagnostics=None, reference_doc=None):
    if input_format == MARKDOWN_FORMAT and output_format != MARKDOWN_WRITER and isinstance(document, str):
        document = normalize_math(document)
    command = [
        pandoc,
        f"--from={input_format}",
        f"--to={output_format}",
        f"--lua-filter={ROOT / 'resources' / 'local-content.lua'}",
        "--syntax-highlighting=none",
        "--sandbox",
    ]
    if input_format == "docx":
        command.append("--track-changes=accept")
    if output_format == "docx":
        command.append("--output=-")
        if reference_doc is not None:
            command.append(f"--reference-doc={reference_doc}")
        elif template is not None:
            command.append(f"--reference-doc={ROOT / 'resources' / 'templates' / WORD_TEMPLATES[template]}")
    elif output_format == "odt":
        command.append("--output=-")
    elif output_format == "html5":
        command += ["--wrap=none", "--mathml", "--id-prefix=md-"]
    elif output_format == "latex":
        command += ["--standalone", "--natbib", "--wrap=none"]
    else:
        command.append("--wrap=none")
    if output_format == MARKDOWN_WRITER and headings == "setext":
        command.append("--markdown-headings=setext")
    with TemporaryDirectory(prefix="mdword-assets-") as temporary:
        manifest = Path(temporary) / "images.json"
        manifest.write_text(json.dumps(images or {}), encoding="utf-8")
        environment = {
            **os.environ,
            "MDWORD_IMAGE_MANIFEST": str(manifest),
            "MDWORD_IMAGE_MODE": image_mode,
            "MDWORD_IMPORT_WORD": "1" if input_format in {"docx", "odt", "rtf"} else "0",
            "MDWORD_TOC": "1" if toc else "0",
        }
        converted = subprocess.run(
            command,
            input=document.encode("utf-8") if isinstance(document, str) else document,
            capture_output=True,
            timeout=25,
            check=True,
            cwd=ROOT,
            env=environment,
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
        )
    equations = converted.stderr.count(b"[WARNING] Could not convert TeX math")
    if math_warnings is not None:
        math_warnings.append(equations)
    if diagnostics is not None:
        for key, count in (("equationFallback", equations), ("missingImages", converted.stderr.splitlines().count(b"mdflow:missing-image"))):
            if count:
                diagnostics[key] = count
    output = converted.stdout
    if output_format == "html5":
        return CELL_SHADE.sub(rb'\1 style="background-color:\2"\3', TABLE_STYLE.sub(table_alignment, output))
    return output


def markdown_to_latex(payload, pandoc):
    text = payload.get("markdown")
    if not isinstance(text, str) or len(text.encode("utf-8")) > MARKDOWN_LIMIT:
        raise ValueError("Choose a Markdown document up to 2 MB.")
    images, figures = collect_images(payload.get("images", {}))
    findings = {}
    output = convert(normalize_math(text), "latex", pandoc, images=images, image_mode="archive",
                     input_format="markdown-raw_html-yaml_metadata_block+tex_math_single_backslash", diagnostics=findings).decode("utf-8")
    main = uuid4().hex
    files = []
    warnings = []
    if findings.get("missingImages"):
        warnings.append("Some images were unavailable. Their descriptions were preserved.")
    if findings.get("equationFallback"):
        warnings.append("Review equations that Pandoc could not convert.")
    if re.search(r"\\cite[pt]?\b", output):
        output = output.replace(r"\end{document}", "\\bibliography{references}\n\\end{document}", 1)
        files.append({"id": uuid4().hex, "path": "references.bib", "data": "% Add BibTeX entries for the cited keys.\n"})
        warnings.append("Add the cited entries to references.bib before publishing.")
    files.extend({"id": uuid4().hex, "path": path, "data": base64.b64encode(data).decode("ascii")}
                 for path, data in figures.items())
    files.insert(0, {"id": main, "path": "main.tex", "data": output})
    tree = {"version": 1, "imported": True, "main": main, "files": files}
    validate_tree(tree)
    return {"tree": tree, "warnings": warnings}


def export_document(payload, document, input_format, template, server, format_name, math_warnings=None, diagnostics=None):
    output_format, _ = {**EXPORTS, **CONVERTER_OUTPUTS}[format_name]
    if format_name == "markdown" and input_format == MARKDOWN_FORMAT and not payload.get("embeddedImages") and not payload.get("headings"):
        return document.encode("utf-8")
    profile = validate_profile(payload["profile"]) if "profile" in payload else PRESETS.get(template)
    layout = profile or {}
    raw_header, raw_footer = (payload.get(key, layout.get(key, "")) for key in ("header", "footer"))
    header, footer = ("".join(c for c in value[:100] if c.isprintable()) if isinstance(value, str) else ""
                      for value in (raw_header, raw_footer))
    requested_paper = payload.get("paper")
    requested_orientation = payload.get("orientation", "portrait")
    if requested_paper is not None and requested_paper not in ("Letter", "A4"):
        raise ValueError("Choose Letter or A4 paper.")
    if requested_orientation not in ("portrait", "landscape"):
        raise ValueError("Choose a paper orientation.")
    numbered = payload.get("pageNumbers", layout.get("pageNumbers")) in (True, "1")
    table_style = payload.get("tableStyle", layout.get("tableStyle", "default"))
    if table_style not in TABLE_STYLES:
        raise ValueError("Choose a valid table style.")
    margins = [profile[key] for key in MARGINS] if profile else None
    if "margin" in payload:
        try:
            size = float(payload["margin"])
        except (ValueError, TypeError):
            size = 0
        if not .25 <= size <= 2:
            raise ValueError("Choose a margin between 0.25 and 2 inches.")
        margins = [size]
    supplied = payload.get("images", {})
    if not isinstance(supplied, dict):
        raise ValueError("Choose valid image attachments.")
    images, archive = collect_images(
        rich_images(document) if input_format == "html" else
        {**markdown_images(document), **supplied} if input_format == MARKDOWN_FORMAT else supplied
    )
    image_mode = "archive" if format_name == "markdown-zip" or (format_name == "markdown" and not payload.get("embeddedImages")) else "embed"
    if format_name == "text":
        image_mode = "description"
    reference = None if template in {"none", "minimal", "classic"} or profile else template
    def export(reference_doc=None):
        return convert(document, output_format, server.pandoc, reference,
                       input_format=input_format, images=images, image_mode=image_mode,
                       toc=payload.get("toc") is True and format_name in {"docx", "pdf", "html"},
                       headings=payload.get("headings", "atx"), math_warnings=math_warnings, diagnostics=diagnostics,
                       reference_doc=reference_doc)

    native = payload.get("nativeTemplate") if format_name == "docx" else None
    if native is not None:
        if not isinstance(native, str) or len(native) > (WORD_LIMIT + 2) // 3 * 4:
            raise ValueError("Choose a Word template up to 10 MB.")
        try:
            original_template = base64.b64decode(native, validate=True)
            safe_reference = word_reference(original_template)
            native_table = native_table_style(original_template)
        except (BadZipFile, Base64Error, DecompressionError, ElementTree.ParseError) as error:
            raise ValueError("The native Word template could not be read. Use its extracted design profile.") from error
        with TemporaryDirectory(prefix="mdflow-word-template-") as temporary:
            path = Path(temporary) / "reference.docx"
            path.write_bytes(safe_reference)
            result = export(path)
        return format_word_document(result, native_table=native_table)
    result = export()
    if format_name == "docx":
        return format_word_document(result, numbered, neutral=template == "none", profile=profile,
                                    paper=requested_paper, orientation=requested_orientation, header=header, footer=footer,
                                    table_style=table_style, template=template)
    if format_name == "markdown-zip":
        embedded, more_files = collect_images(markdown_images(result.decode("utf-8")))
        for uri, image in embedded.items():
            result = result.replace(uri.encode("ascii"), image["path"].encode("ascii"))
        archive.update(more_files)
        result_zip = io.BytesIO()
        with ZipFile(result_zip, "w", ZIP_DEFLATED) as package:
            package.writestr("document.md", result)
            for image_path, image_data in archive.items():
                if image_path.encode("ascii") in result:
                    package.writestr(image_path, image_data)
        return result_zip.getvalue()
    if format_name in {"html", "pdf"}:
        if format_name == "html" and payload.get("fragment") == "1":
            return result
        title = payload.get("title", "Document")
        if not isinstance(title, str):
            raise ValueError("Use a text file name.")
        if format_name == "pdf":
            paper = requested_paper or "Letter"
            html = document_html(result, title[:160], template, paper, requested_orientation,
                                 page_numbers=numbered, margins=margins, profile=profile, header=header, footer=footer,
                                 table_style=table_style)
            return render_pdf(html, server.pdf_browser)
        return document_html(result, title[:160], template, profile=profile, table_style=table_style)
    return result


def markdown_images(document):
    if not isinstance(document, str):
        return {}
    matches = re.findall(r"data:image/(?:png|jpeg);base64,[A-Za-z0-9+/]+={0,2}", document)
    return {uri: uri for uri in matches if IMAGE_URI.fullmatch(uri)}


def check_word_package(document, odt=False, diagnostics=None):
    with ZipFile(io.BytesIO(document)) as package:
        members = package.infolist()
        names = {member.filename for member in members}
        if len(members) > 4096 or sum(member.file_size for member in members) > WORD_EXPANDED_LIMIT:
            raise ValueError("This Word file expands beyond the import limit.")
        if len(names) != len(members):
            raise ValueError("This Word file has duplicate package entries.")
        expected = {"mimetype", "content.xml"} if odt else {"[Content_Types].xml", "_rels/.rels", "word/document.xml"}
        if not expected <= names:
            raise ValueError("Choose a valid ODT document." if odt else "Choose a valid .docx Word document.")
        for member in members:
            path = PurePosixPath(member.filename)
            if member.flag_bits & 1 or path.is_absolute() or ".." in path.parts or "\\" in member.filename:
                raise ValueError("This Word file uses an unsupported package format.")
            if member.compress_type not in {ZIP_DEFLATED, ZIP_STORED}:
                raise ValueError("This Word file uses an unsupported compression method.")
            if path.name.lower() == "vbaproject.bin":
                raise ValueError("Save the document as a regular .docx without macros and try again.")
        if odt:
            if package.getinfo("mimetype").file_size > 128 or package.read("mimetype").strip() != b"application/vnd.oasis.opendocument.text":
                raise ValueError("Choose a valid ODT text document.")
            return
        if package.getinfo("[Content_Types].xml").file_size > 256 * 1024:
            raise ValueError("This Word file uses an unsupported package format.")
        content_types = ElementTree.fromstring(package.read("[Content_Types].xml"))
        if not any(
            entry.get("PartName") == "/word/document.xml" and entry.get("ContentType") == WORD_MAIN_TYPE
            for entry in content_types
        ):
            raise ValueError("Choose a regular .docx Word document.")
        if diagnostics is not None:
            check_word_markup(package, diagnostics)


WORD_MARKUP = {
    "comments": {"comment", "commentReference", "commentRangeStart"},
    "trackedChanges": {"ins", "del", "moveFrom", "moveTo", "pPrChange", "rPrChange", "tblPrChange",
                       "trPrChange", "tcPrChange", "sectPrChange", "cellDel", "cellIns"},
}
WORD_NAMESPACES = {
    "{http://schemas.openxmlformats.org/wordprocessingml/2006/main",
    "{http://purl.oclc.org/ooxml/wordprocessingml/main",
}


def check_word_markup(package, diagnostics):
    budget = 12 * 1024 * 1024
    for member in package.infolist():
        if not re.fullmatch(r"word/(?:document|header\d*|footer\d*|footnotes|endnotes|comments\d*)\.xml", member.filename):
            continue
        if member.file_size > budget:
            diagnostics["wordScanIncomplete"] = True
            continue
        budget -= member.file_size
        try:
            with package.open(member) as stream:
                for _, element in ElementTree.iterparse(stream, events=("end",)):
                    namespace, _, name = element.tag.partition("}")
                    if namespace in WORD_NAMESPACES:
                        for key, names in WORD_MARKUP.items():
                            if name in names:
                                diagnostics[key] = True
                    element.clear()
                    if all(diagnostics.get(key) for key in WORD_MARKUP):
                        return
        except ElementTree.ParseError:
            diagnostics["wordScanIncomplete"] = True


def converter_input(data, name, diagnostics=None):
    if name in {"docx", "odt"}:
        check_word_package(data, odt=name == "odt", diagnostics=diagnostics)
        return data, name
    if name == "rtf":
        if not data.lstrip().startswith(b"{\\rtf"):
            raise ValueError("Choose a valid RTF document.")
        return data, name
    if name == "pdf":
        if not data.startswith(b"%PDF-"):
            raise ValueError("Choose a valid PDF document.")
        result = subprocess.run(
            [sys.executable, "-I", "-B", str(ROOT / "pdf_text.py")],
            input=data, capture_output=True, check=True, timeout=25,
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
        )
        decoded = json.loads(result.stdout)
        if "message" in decoded:
            raise ValueError(decoded["message"])
        text = decoded["text"]
    else:
        encoding = "utf-16" if data.startswith((b"\xff\xfe", b"\xfe\xff")) else "utf-8-sig"
        try:
            text = data.decode(encoding)
        except UnicodeError:
            raise ValueError("Save this text file as UTF-8 or UTF-16 and try again.") from None
        if not text.strip() or "\0" in text:
            raise ValueError("Choose a file containing readable text.")
    if name == "markdown":
        return text, MARKDOWN_FORMAT
    if name == "html":
        return text, "html"
    blocks = re.split(r"\r?\n[ \t]*\r?\n", text.replace("\r\n", "\n"))
    html = "".join("<p>" + escape(block.strip()).replace("\n", "<br />") + "</p>"
                   for block in blocks if block.strip())
    return html, "html"


class ConverterHandler(BaseHTTPRequestHandler):
    def send_bytes(self, status, payload, content_type, style_nonce=None, conversion_mode=None,
                   math_warnings=0, diagnostics=None):
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(payload)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Referrer-Policy", "no-referrer")
        if conversion_mode:
            self.send_header("X-Conversion-Mode", conversion_mode)
        if diagnostics:
            self.send_header("X-MdFlow-Diagnostics", json.dumps(diagnostics, separators=(",", ":")))
            math_warnings = diagnostics.get("equationFallback", math_warnings)
        if math_warnings:
            self.send_header("X-Equation-Warnings", str(math_warnings))
        style_policy = f"'self' 'nonce-{style_nonce}'" if style_nonce else "'self'"
        # Chrome applies style attributes during contenteditable operations.
        attribute_policy = "style-src-attr 'unsafe-inline'; " if style_nonce else ""
        self.send_header(
            "Content-Security-Policy",
            f"default-src 'none'; script-src 'self'; style-src {style_policy}; "
            f"{attribute_policy}"
            "img-src 'self' data:; font-src 'self'; connect-src 'self'; worker-src 'self'; base-uri 'none'; "
            "form-action 'none'; frame-ancestors 'none'",
        )
        self.end_headers()
        try:
            self.wfile.write(payload)
        except (BrokenPipeError, ConnectionResetError):
            pass

    def send_problem(self, status, message):
        self.send_bytes(status, json.dumps({"message": message}).encode(), "application/json")

    def allowed_host(self):
        return self.headers.get("Host") == f"{HOST}:{self.server.server_port}"

    def do_GET(self):
        if not self.allowed_host():
            self.send_problem(HTTPStatus.FORBIDDEN, "Open the app using its local address.")
            return
        if self.path == "/api/status":
            payload = json.dumps({
                "application": APP_ID, "protocol": APP_PROTOCOL,
                "version": APP_VERSION,
                "portable": self.server.updates.portable,
                "pdf": bool(self.server.pdf_browser),
                "wordConversion": bool(self.server.word_renderer),
            }).encode()
            self.send_bytes(HTTPStatus.OK, payload, "application/json")
            return
        resource = STATIC_FILES.get(self.path)
        if resource is None:
            self.send_problem(HTTPStatus.NOT_FOUND, "This page could not be found.")
            return
        file_name, content_type = resource
        payload = (ROOT / file_name).read_bytes()
        nonce = None
        if file_name == "web/index.html":
            nonce = secrets.token_urlsafe(18)
            payload = payload.replace(b"__EDITOR_STYLE_NONCE__", nonce.encode("ascii"))
            payload = payload.replace(b"__AI_SESSION__", self.server.ai.token.encode("ascii"))
        self.send_bytes(HTTPStatus.OK, payload, content_type, nonce)

    def do_POST(self):
        address = f"http://{HOST}:{self.server.server_port}"
        if not self.allowed_host() or self.headers.get("Origin") != address:
            self.send_problem(HTTPStatus.FORBIDDEN, "Open the app using its local address.")
            return
        if self.path.startswith("/api/ai/"):
            self.ai_action(self.path.removeprefix("/api/ai/"))
            return
        if self.path in {"/api/project/export", "/api/project/import"}:
            self.project_archive()
            return
        if self.path.startswith("/api/latex/"):
            self.latex_action(self.path.removeprefix("/api/latex/"))
            return
        if self.path == "/api/bridge/convert":
            self.bridge_convert()
            return
        if self.path == "/api/word/import":
            self.import_word()
            return
        if self.path == "/api/word/page-edit":
            self.edit_word_page()
            return
        if self.path == "/api/word/native-model":
            self.native_word_model()
            return
        if self.path == "/api/check-update":
            self.send_bytes(HTTPStatus.OK, json.dumps(self.server.updates.check()).encode(), "application/json")
            return
        if self.path == "/api/download-update":
            self.download_portable_update()
            return
        if self.path in {"/api/template/import", "/api/template/validate"}:
            self.template_profile()
            return
        if self.path in {"/api/template-studio/word", "/api/template-studio/word-content", "/api/template-studio/word-preview", "/api/template-studio/latex"}:
            self.template_studio()
            return
        if urlsplit(self.path).path == "/api/convert-file":
            self.convert_file()
            return

        preview = self.path == "/api/preview"
        math_cleanup = self.path == "/api/normalize-math"
        if not preview and not math_cleanup and self.path != "/api/export":
            self.send_problem(HTTPStatus.NOT_FOUND, "This action is unavailable.")
            return
        if self.headers.get_content_type() != "application/json":
            self.send_problem(HTTPStatus.UNSUPPORTED_MEDIA_TYPE, "Send the document as JSON.")
            return
        try:
            length = int(self.headers.get("Content-Length", "0"))
            if not 0 < length <= REQUEST_LIMIT:
                self.send_problem(HTTPStatus.REQUEST_ENTITY_TOO_LARGE, "The document is too large to convert.")
                return
            payload = json.loads(self.rfile.read(length))
            if not isinstance(payload, dict):
                raise ValueError("Expected a document object")
            rich = not (preview or math_cleanup) and "html" in payload
            if rich and "markdown" in payload:
                raise ValueError("Expected one document format")
            document = payload["html" if rich else "markdown"]
            if not isinstance(document, str):
                raise ValueError("Expected document text")
            if len(document.encode("utf-8")) > (RICH_LIMIT if rich else MARKDOWN_LIMIT):
                message = "Use up to 8 MB of rich text." if rich else "Use up to 2 MB of Markdown."
                self.send_problem(HTTPStatus.REQUEST_ENTITY_TOO_LARGE, message)
                return
        except (ValueError, TypeError, KeyError):
            self.send_problem(HTTPStatus.BAD_REQUEST, "The document could not be read.")
            return
        if math_cleanup:
            result = {"markdown": normalize_math(document)}
            self.send_bytes(HTTPStatus.OK, json.dumps(result).encode("utf-8"), "application/json")
            return
        template = payload.get("template", "modern")
        if template is not None and (not isinstance(template, str) or template not in {*WORD_TEMPLATES, *PRESETS}):
            self.send_problem(HTTPStatus.BAD_REQUEST, "Choose a Word template from the app.")
            return
        if not document.strip() and not preview:
            self.send_problem(HTTPStatus.BAD_REQUEST, "Add content before downloading.")
            return

        format_name = payload.get("format", "docx")
        if not preview and (not isinstance(format_name, str) or format_name not in EXPORTS):
            self.send_problem(HTTPStatus.BAD_REQUEST, "Choose a download format from the app.")
            return
        diagnostics = {}
        try:
            if preview:
                supplied = payload.get("images", {})
                if not isinstance(supplied, dict):
                    raise ValueError("Choose valid image attachments.")
                images, _ = collect_images({**markdown_images(document), **supplied})
                result = convert(document, "html5", self.server.pandoc, images=images, image_mode="preview",
                                 diagnostics=diagnostics)
            else:
                result = export_document(payload, document, "html" if rich else MARKDOWN_FORMAT,
                                         "none" if template is None else template, self.server, format_name,
                                         diagnostics=diagnostics)
        except ValueError as error:
            self.send_problem(HTTPStatus.BAD_REQUEST, str(error))
            return
        except PdfUnavailable as error:
            self.send_problem(HTTPStatus.SERVICE_UNAVAILABLE, str(error))
            return
        except subprocess.TimeoutExpired:
            self.send_problem(HTTPStatus.GATEWAY_TIMEOUT, "Conversion took too long. Try a shorter document.")
            return
        except (OSError, subprocess.CalledProcessError):
            message = "PDF generation failed. Check Chrome or Edge and try again." if not preview and format_name == "pdf" else "Conversion failed. Check Pandoc and try again."
            self.send_problem(HTTPStatus.INTERNAL_SERVER_ERROR, message)
            return
        content_type = "text/html; charset=utf-8" if preview else EXPORTS[format_name][1]
        self.send_bytes(HTTPStatus.OK, result, content_type, diagnostics=diagnostics)

    def ai_action(self, action):
        header = self.headers.get("X-MdFlow-AI", "")
        if (not header.isascii() or not secrets.compare_digest(header, self.server.ai.token) or
                self.headers.get("Sec-Fetch-Site", "same-origin") != "same-origin"):
            self.send_problem(HTTPStatus.FORBIDDEN, "This AI Studio session is unauthorized.")
            return
        if self.headers.get_content_type() != "application/json" or self.headers.get("Transfer-Encoding"):
            self.send_problem(HTTPStatus.UNSUPPORTED_MEDIA_TYPE, "Send an AI Studio JSON request.")
            return
        try:
            sizes = self.headers.get_all("Content-Length", [])
            size = int(sizes[0]) if len(sizes) == 1 else 0
            if not 0 < size <= AI_BODY_LIMIT:
                raise AIError("The AI Studio request size is invalid.", 413)
            self.connection.settimeout(12)
            data = json.loads(self.rfile.read(size))
            if not isinstance(data, dict):
                raise ValueError()
            if action == "generate":
                self.ai_stream(data)
                return
            output = self.server.ai.models(data) if action == "models" else self.server.ai.configure(action, data)
            self.send_bytes(HTTPStatus.OK, json.dumps(output).encode(), "application/json")
        except AIError as error:
            self.send_bytes(error.status, json.dumps({"message": str(error), "retry": error.retry}).encode(), "application/json")
        except (ValueError, UnicodeError, RecursionError, TimeoutError):
            self.send_problem(HTTPStatus.BAD_REQUEST, "The AI Studio request is invalid.")

    def ai_stream(self, data):
        self.send_response(HTTPStatus.OK)
        self.send_header("Content-Type", "application/x-ndjson; charset=utf-8")
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Connection", "close")
        self.end_headers()

        def send(event):
            self.wfile.write((json.dumps(event, ensure_ascii=True) + "\n").encode("ascii"))
            self.wfile.flush()

        stream = self.server.ai.stream(data)
        try:
            for event in stream:
                send(event)
        except (OSError, UnicodeError):
            pass
        except AIError as error:
            try:
                send({"type": "error", "message": str(error), "retry": error.retry})
            except OSError:
                pass
        finally:
            stream.close()

    def download_portable_update(self):
        if not self.server.updates.portable:
            self.send_problem(HTTPStatus.NOT_FOUND, "Update from the MdFlow desktop window.")
            return
        try:
            length = int(self.headers.get("Content-Length", "0"))
            if not 0 < length <= 256 or self.headers.get_content_type() != "application/json":
                raise ValueError("Choose an update version.")
            version = json.loads(self.rfile.read(length))["version"]
            if not isinstance(version, str) or not VERSION.fullmatch(version):
                raise ValueError("Choose an update version.")
        except (ValueError, KeyError, TypeError):
            self.send_problem(HTTPStatus.BAD_REQUEST, "Choose a valid update version.")
            return
        try:
            with TemporaryDirectory(prefix="mdflow-portable-update-") as directory:
                target, _ = download_update(Path(directory), APP_VERSION, version, True)
                with target.open("rb") as stream:
                    self.send_response(HTTPStatus.OK)
                    self.send_header("Content-Type", "application/zip")
                    self.send_header("Content-Disposition", f'attachment; filename="{target.name}"')
                    self.send_header("Content-Length", str(target.stat().st_size))
                    self.send_header("Cache-Control", "no-store")
                    self.send_header("X-Content-Type-Options", "nosniff")
                    self.end_headers()
                    try:
                        shutil.copyfileobj(stream, self.wfile, 256 * 1024)
                    except (BrokenPipeError, ConnectionResetError):
                        pass
        except ValueError as error:
            self.send_problem(HTTPStatus.BAD_GATEWAY, str(error))
        except OSError:
            self.send_problem(HTTPStatus.BAD_GATEWAY, "Couldn’t download the update. Check your connection and disk space.")

    def convert_file(self):
        if self.headers.get_content_type() != "application/octet-stream":
            self.send_problem(HTTPStatus.UNSUPPORTED_MEDIA_TYPE, "Choose a file to convert.")
            return
        options = {key: values[0] for key, values in parse_qs(urlsplit(self.path).query).items()}
        source = options.get("input")
        output = options.get("output")
        editor_mode = options.get("mode") == "editor" and output == "html"
        if source not in CONVERTER_INPUTS or output not in CONVERTER_OUTPUTS or (source == output and source not in {"markdown", "html"}):
            self.send_problem(HTTPStatus.BAD_REQUEST, "Choose a supported source and output format.")
            return
        try:
            length = int(self.headers.get("Content-Length", "0"))
            if not 0 < length <= WORD_LIMIT:
                self.send_problem(HTTPStatus.REQUEST_ENTITY_TOO_LARGE, "Choose a file up to 10 MB.")
                return
            data = self.rfile.read(length)
            diagnostics = {}
            document, input_format = converter_input(data, source, diagnostics)
            word_pair = source == "docx" and output in WORD_OUTPUTS
            native = word_pair and self.server.word_renderer and self_contained_word(data)
            mode = None
            if editor_mode:
                images, _ = collect_images(rich_images(document) if input_format == "html" else markdown_images(document))
                result = convert(document, "html5", self.server.pandoc, images=images,
                                 input_format=input_format, image_mode="preview", diagnostics=diagnostics)
            elif native:
                result = convert_with_word(data, output, self.server.word_renderer)
                mode = "word"
                diagnostics.clear()
            else:
                if word_pair:
                    mode = "content"
                result = export_document(options, document, input_format, None, self.server, output, diagnostics=diagnostics)
        except WordConversionError as error:
            self.send_problem(HTTPStatus.UNPROCESSABLE_ENTITY, str(error))
            return
        except ValueError as error:
            self.send_problem(HTTPStatus.BAD_REQUEST, str(error))
            return
        except (BadZipFile, DecompressionError, ElementTree.ParseError, EOFError, LookupError):
            self.send_problem(HTTPStatus.BAD_REQUEST, "This file is damaged or uses an unsupported format.")
            return
        except PdfUnavailable as error:
            self.send_problem(HTTPStatus.SERVICE_UNAVAILABLE, str(error))
            return
        except subprocess.TimeoutExpired:
            self.send_problem(HTTPStatus.GATEWAY_TIMEOUT, "Conversion took too long. Try a smaller file.")
            return
        except (OSError, subprocess.CalledProcessError):
            self.send_problem(HTTPStatus.UNPROCESSABLE_ENTITY, "This file could not be converted. Try another file or format.")
            return
        self.send_bytes(HTTPStatus.OK, result, CONVERTER_OUTPUTS[output][1], conversion_mode=mode,
                        diagnostics=diagnostics)

    def project_archive(self):
        exporting = self.path.endswith("/export")
        expected = "application/json" if exporting else "application/zip"
        if self.headers.get_content_type() != expected:
            self.send_problem(HTTPStatus.UNSUPPORTED_MEDIA_TYPE, "Choose an MdFlow project archive.")
            return
        try:
            length = int(self.headers.get("Content-Length", "0"))
            if not 0 < length <= (TRANSPORT_LIMIT if exporting else ARCHIVE_LIMIT):
                raise ValueError("Choose a project up to 32 MB.")
            data = self.rfile.read(length)
            if len(data) != length:
                raise ValueError("The project archive upload is incomplete.")
            if exporting:
                body, content_type = pack_project(read_json(data)), "application/zip"
            else:
                body = json.dumps(unpack_project(data), ensure_ascii=False).encode("utf-8")
                content_type = "application/json"
        except (ValueError, TypeError, KeyError, OSError, BadZipFile, DecompressionError, RuntimeError, EOFError) as error:
            message = str(error) if type(error) is ValueError else "This MdFlow project archive could not be read."
            self.send_problem(HTTPStatus.BAD_REQUEST, message)
            return
        self.send_bytes(HTTPStatus.OK, body, content_type)

    def bridge_convert(self):
        try:
            if self.headers.get_content_type() != "application/json":
                raise ValueError("Choose a document to convert.")
            length = int(self.headers.get("Content-Length", "0"))
            if not 0 < length <= SOURCE_TRANSPORT_LIMIT:
                raise ValueError("The conversion request exceeds its size limit.")
            data = self.rfile.read(length)
            if len(data) != length:
                raise ValueError("The conversion request is incomplete.")
            payload = read_json(data)
            if isinstance(payload, dict) and payload.get("source") == "markdown" and isinstance(payload.get("content"), str):
                images = payload.get("images", {})
                if isinstance(images, dict):
                    payload["images"] = {**markdown_images(payload["content"]), **images}
            result = convert_bridge(payload, self.server.pandoc, convert)
            body = json.dumps(result, ensure_ascii=False).encode("utf-8")
        except (ValueError, TypeError, KeyError, RecursionError) as error:
            self.send_problem(HTTPStatus.BAD_REQUEST, str(error) if type(error) is ValueError else "The document could not be read.")
            return
        except (OSError, subprocess.SubprocessError):
            self.send_problem(HTTPStatus.UNPROCESSABLE_ENTITY, "Pandoc could not convert this document.")
            return
        self.send_bytes(HTTPStatus.OK, body, "application/json")

    def latex_action(self, action):
        if action not in {"engine", "compile", "cancel", "import", "export", "markdown"}:
            self.send_problem(HTTPStatus.NOT_FOUND, "This LaTeX action is unavailable.")
            return
        expected = "application/zip" if action == "import" else "application/json"
        if self.headers.get_content_type() != expected:
            self.send_problem(HTTPStatus.UNSUPPORTED_MEDIA_TYPE, "Choose a LaTeX source project.")
            return
        limit = SOURCE_LIMIT if action == "import" else 8192 if action in {"engine", "cancel"} else SOURCE_TRANSPORT_LIMIT
        compiler = self.server.latex_compiler
        try:
            length = int(self.headers.get("Content-Length", "0"))
            if not 0 < length <= limit:
                raise ValueError("The LaTeX request exceeds its size limit.")
            data = self.rfile.read(length)
            if len(data) != length:
                raise ValueError("The LaTeX request is incomplete.")
            if action == "import":
                result = import_source_zip(data)
            else:
                payload = read_json(data)
                if not isinstance(payload, dict):
                    raise ValueError("Invalid LaTeX request.")
                if action == "engine":
                    result = compiler.test(payload.get("engine"))
                elif action == "compile":
                    result = compiler.compile(payload)
                elif action == "cancel":
                    job = payload.get("job")
                    if not isinstance(job, str):
                        raise ValueError("Invalid LaTeX build request.")
                    compiler.cancel(job)
                    result = {}
                elif action == "markdown":
                    result = markdown_to_latex(payload, self.server.pandoc)
                else:
                    body = export_source_zip(payload.get("tree"))
                    self.send_bytes(HTTPStatus.OK, body, "application/zip")
                    return
            body = json.dumps(result, ensure_ascii=False).encode("utf-8")
        except (ValueError, TypeError, OSError, BadZipFile, DecompressionError, RuntimeError, EOFError) as error:
            message = str(error) if type(error) is ValueError else "The LaTeX action could not be completed."
            self.send_problem(HTTPStatus.BAD_REQUEST, message)
            return
        except (subprocess.TimeoutExpired, subprocess.CalledProcessError):
            self.send_problem(HTTPStatus.UNPROCESSABLE_ENTITY, "Pandoc could not convert this Markdown document.")
            return
        self.send_bytes(HTTPStatus.OK, body, "application/json")

    def template_studio(self):
        word = not self.path.endswith("/latex")
        sample = self.path.endswith("/word-content")
        try:
            if self.headers.get_content_type() != (WORD_TYPE if word else "application/json"):
                raise ValueError("Choose a Word or LaTeX template.")
            length = int(self.headers.get("Content-Length", "0"))
            if not 0 < length <= (WORD_LIMIT if word else SOURCE_TRANSPORT_LIMIT):
                raise ValueError("The template exceeds its size limit.")
            data = self.rfile.read(length)
            if len(data) != length:
                raise ValueError("The template upload is incomplete.")
            if self.path.endswith("/word-preview"):
                if not self.server.word_renderer:
                    raise ValueError("Install desktop Word to preview the original layout here.")
                safe, cached = word_preview_package(data)
                body = convert_with_word(safe, "pdf", self.server.word_renderer)
                if len(body) > REQUEST_LIMIT:
                    raise ValueError("The Word preview exceeds its size limit.")
                self.send_bytes(HTTPStatus.OK, body, "application/pdf",
                                conversion_mode="word-static-objects" if cached else "word-layout")
                return
            report = analyze_word(data) if word else analyze_latex(read_json(data))
            if sample:
                diagnostics = {}
                html = convert(data, "html5", self.server.pandoc, input_format="docx", image_mode="preview", diagnostics=diagnostics)
                self.send_bytes(HTTPStatus.OK, html, "text/html; charset=utf-8", diagnostics=diagnostics)
                return
            body = json.dumps(report, ensure_ascii=False).encode("utf-8")
        except (ValueError, TypeError, BadZipFile, DecompressionError, ElementTree.ParseError, EOFError, KeyError, RecursionError) as error:
            self.send_problem(HTTPStatus.BAD_REQUEST, str(error) if type(error) is ValueError else "The template could not be analyzed.")
            return
        except (OSError, subprocess.SubprocessError):
            self.send_problem(HTTPStatus.UNPROCESSABLE_ENTITY, "Pandoc could not read the Word template body.")
            return
        except WordConversionError as error:
            self.send_problem(HTTPStatus.UNPROCESSABLE_ENTITY, str(error))
            return
        self.send_bytes(HTTPStatus.OK, body, "application/json")

    def template_profile(self):
        importing = self.path == "/api/template/import"
        expected = WORD_TYPE if importing else "application/json"
        if self.headers.get_content_type() != expected:
            self.send_problem(HTTPStatus.UNSUPPORTED_MEDIA_TYPE, "Choose a DOCX reference or enter template settings.")
            return
        try:
            length = int(self.headers.get("Content-Length", "0"))
            if not 0 < length <= (WORD_LIMIT if importing else (LOGO_LIMIT * 4 // 3) + 8192):
                raise ValueError("Choose a reference document up to 10 MB." if importing else
                                 "Choose template settings with a logo up to 1 MB.")
            data = self.rfile.read(length)
            if importing:
                check_word_package(data)
                profile = extract_profile(data)
            else:
                profile = validate_profile(json.loads(data))
        except (ValueError, TypeError, BadZipFile, DecompressionError, ElementTree.ParseError, EOFError, LookupError) as error:
            self.send_problem(HTTPStatus.BAD_REQUEST, str(error) if type(error) is ValueError else "The template settings could not be read.")
            return
        self.send_bytes(HTTPStatus.OK, json.dumps(profile).encode(), "application/json")

    def native_word_model(self):
        try:
            size = int(self.headers.get("Content-Length", "0"))
            if self.headers.get_content_type() != WORD_TYPE or not 0 < size <= WORD_LIMIT:
                raise ValueError("Choose a Word file up to 10 MB.")
            data = self.rfile.read(size)
            if len(data) != size:
                raise ValueError("The Word file could not be read.")
            result = json.dumps(project_docx(data), ensure_ascii=False, separators=(",", ":")).encode("utf-8")
            if len(result) > REQUEST_LIMIT:
                raise ValueError("This document is too large for native Edit. Open it in Page View.")
        except (ValueError, BadZipFile, DecompressionError, EOFError, ElementTree.ParseError, KeyError, RecursionError) as error:
            self.send_problem(HTTPStatus.BAD_REQUEST, str(error) if type(error) is ValueError else "The Word design could not be read.")
            return
        self.send_bytes(HTTPStatus.OK, result, "application/json")

    def edit_word_page(self):
        try:
            size = int(self.headers.get("Content-Length", "0"))
            if self.headers.get_content_type() != "application/json" or not 0 < size <= REQUEST_LIMIT:
                raise ValueError("Choose a Word file up to 10 MB.")
            raw = self.rfile.read(size)
            payload = read_json(raw)
            if len(raw) != size or not isinstance(payload, dict) or not isinstance(payload.get("document"), str):
                raise ValueError("The Word edit could not be read.")
            document = base64.b64decode(payload["document"], validate=True)
            mapped = payload.get("edit")
            batch = payload.get("batch")
            result = (synchronize_word(document, batch) if isinstance(batch, dict) else
                      update_word_run(document, mapped) if isinstance(mapped, dict)
                      else replace_word_text(document, payload.get("selected"), payload.get("replacement")))
        except (Base64Error, BadZipFile, DecompressionError, EOFError, ElementTree.ParseError, ExpatError, KeyError, RecursionError):
            self.send_problem(HTTPStatus.BAD_REQUEST, "The Word file could not be edited.")
            return
        except ValueError as error:
            self.send_problem(HTTPStatus.BAD_REQUEST, str(error))
            return
        self.send_bytes(HTTPStatus.OK, result, WORD_TYPE)

    def import_word(self):
        if self.headers.get_content_type() != WORD_TYPE:
            self.send_problem(HTTPStatus.UNSUPPORTED_MEDIA_TYPE, "Choose a .docx Word document.")
            return
        try:
            length = int(self.headers.get("Content-Length", "0"))
        except ValueError:
            self.send_problem(HTTPStatus.BAD_REQUEST, "The Word file could not be read.")
            return
        if not 0 < length <= WORD_LIMIT:
            self.send_problem(HTTPStatus.REQUEST_ENTITY_TOO_LARGE, "Choose a Word file up to 10 MB.")
            return
        document = self.rfile.read(length)
        diagnostics = {}
        try:
            check_word_package(document, diagnostics=diagnostics)
        except ValueError as error:
            self.send_problem(HTTPStatus.BAD_REQUEST, str(error))
            return
        except (BadZipFile, DecompressionError, ElementTree.ParseError, EOFError, LookupError):
            self.send_problem(HTTPStatus.BAD_REQUEST, "The Word file is damaged or uses an unsupported format.")
            return
        try:
            result = convert(document, "html5", self.server.pandoc, input_format="docx", image_mode="preview",
                             diagnostics=diagnostics)
        except subprocess.TimeoutExpired:
            self.send_problem(HTTPStatus.GATEWAY_TIMEOUT, "Import took too long. Try a smaller Word document.")
            return
        except (OSError, subprocess.CalledProcessError):
            self.send_problem(HTTPStatus.UNPROCESSABLE_ENTITY, "This Word file could not be imported.")
            return
        self.send_bytes(HTTPStatus.OK, result, "text/html; charset=utf-8", diagnostics=diagnostics)

    def log_message(self, message, *args):
        pass


class ConverterServer(ThreadingHTTPServer):
    def __init__(self, *args, **kwargs):
        self.latex_compiler = LatexCompiler()
        self.ai = Studio()
        super().__init__(*args, **kwargs)

    def server_bind(self):
        if hasattr(socket, "SO_EXCLUSIVEADDRUSE"):
            self.allow_reuse_address = False
            self.socket.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)
        super().server_bind()


def running_protocol(port):
    if port == 0:
        return None
    connection = HTTPConnection(HOST, port, timeout=0.8)
    try:
        connection.request("GET", "/api/status")
        response = connection.getresponse()
        if response.status == HTTPStatus.OK:
            status = json.loads(response.read(1024))
            if isinstance(status, dict) and status.get("application") == APP_ID:
                return status.get("protocol", 1)
    except (OSError, ValueError, HTTPException):
        return None
    finally:
        connection.close()


def reopen(port, no_browser):
    address = f"http://{HOST}:{port}"
    print(f"{APP_NAME} is already running at {address}", flush=True)
    if not no_browser:
        webbrowser.open(address)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, default=DEFAULT_PORT)
    parser.add_argument("--no-browser", action="store_true")
    parser.add_argument("--desktop", action="store_true", help=argparse.SUPPRESS)
    args = parser.parse_args()
    protocol = None if args.desktop else running_protocol(args.port)
    if protocol == APP_PROTOCOL:
        reopen(args.port, args.no_browser)
        return
    if protocol is not None:
        parser.exit(1, f"An earlier version of {APP_NAME} is open. Close its launcher window, then start this launcher again.\n")
    bundled_pandoc = ROOT / "runtime" / "pandoc" / "pandoc.exe"
    pandoc = str(bundled_pandoc) if bundled_pandoc.is_file() else shutil.which("pandoc")
    if pandoc is None:
        parser.exit(1, "Pandoc is required. Install it and make sure it is on PATH.\n")

    try:
        server = ConverterServer((HOST, args.port), ConverterHandler)
    except OSError as error:
        if error.errno in {errno.EADDRINUSE, errno.EACCES, 10048, 10013}:
            protocol = None if args.desktop else running_protocol(args.port)
            if protocol == APP_PROTOCOL:
                reopen(args.port, args.no_browser)
                return
            parser.exit(1, f"Port {args.port} is unavailable. Close the app using it and start {APP_NAME} again.\n")
        raise

    with server:
        if os.name == "nt" and (args.desktop or bundled_pandoc.is_file()):
            from hashlib import sha256
            from tempfile import gettempdir
            root = Path(os.environ.get("LOCALAPPDATA") or gettempdir()) / "Markdown to Word" / "AI Studio"
            override = os.environ.get("MDFLOW_AI_PROFILE")
            profile = ("desktop" if args.desktop else
                       "portable-" + sha256(str(ROOT).lower().encode()).hexdigest()[:20])
            server.ai = Studio((Path(override) if override else root / profile) / "settings.dpapi")
        server.pandoc = pandoc
        server.pdf_browser = pdf_browser()
        server.word_renderer = word_renderer()
        server.updates = UpdateChecker(APP_VERSION, portable=not args.desktop)
        address = f"http://{HOST}:{server.server_port}"
        print(f"{APP_NAME} is ready at {address}", flush=True)
        if args.desktop:
            def stop_on_launcher_exit():
                sys.stdin.buffer.read()
                server.ai.close()
                server.shutdown()

            Thread(target=stop_on_launcher_exit, daemon=True).start()
        else:
            print("Press Ctrl+C to stop the app.", flush=True)
            if not args.no_browser:
                webbrowser.open(address)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass
        finally:
            server.ai.close()


if __name__ == "__main__":
    main()
