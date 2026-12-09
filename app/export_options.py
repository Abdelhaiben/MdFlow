"""Local image validation, standalone HTML, and PDF rendering."""

import base64
import binascii
import json
from hashlib import sha256
from html import escape
from html.parser import HTMLParser
import os
from pathlib import Path
import re
import shutil
import subprocess
from tempfile import TemporaryDirectory


IMAGE_LIMIT = 5 * 1024 * 1024
LOGO_LIMIT = 1024 * 1024
TOTAL_IMAGES_LIMIT = 12 * 1024 * 1024
IMAGE_COUNT_LIMIT = 20
IMAGE_URI = re.compile(r"data:image/(png|jpeg);base64,([A-Za-z0-9+/]+={0,2})\Z")
ROOT = Path(__file__).resolve().parent


class PdfUnavailable(Exception):
    pass


class ImageSources(HTMLParser):
    def __init__(self, html):
        super().__init__()
        self.sources = set()
        self.feed(html)
        self.close()

    def handle_starttag(self, tag, attrs):
        if tag == "img":
            self.sources.update(value for name, value in attrs if name == "src" and value)


def image_dimensions(kind, data):
    if kind == "png" and data.startswith(b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR") and len(data) >= 33:
        return int.from_bytes(data[16:20]), int.from_bytes(data[20:24])
    if kind != "jpeg" or not data.startswith(b"\xff\xd8"):
        return 0, 0
    offset = 2
    while offset + 4 <= len(data) and data[offset] == 255:
        offset += 1
        if data[offset] == 255:
            continue
        marker = data[offset]
        offset += 1
        length = int.from_bytes(data[offset:offset + 2])
        if length < 2 or offset + length > len(data) or marker in {0xDA, 0xD9}:
            break
        if marker in {0xC0, 0xC1, 0xC2, 0xC3, 0xC5, 0xC6, 0xC7, 0xC9, 0xCA, 0xCB, 0xCD, 0xCE, 0xCF} and length >= 8:
            return int.from_bytes(data[offset + 5:offset + 7]), int.from_bytes(data[offset + 3:offset + 5])
        offset += length
    return 0, 0


def decode_raster(uri, limit=IMAGE_LIMIT):
    match = IMAGE_URI.fullmatch(uri) if isinstance(uri, str) and len(uri) <= (limit * 4 // 3) + 64 else None
    if not match:
        raise ValueError(f"Use a PNG or JPEG image up to {limit // (1024 * 1024)} MB.")
    try:
        data = base64.b64decode(match[2], validate=True)
    except binascii.Error:
        raise ValueError("An image could not be decoded.") from None
    width, height = image_dimensions(match[1], data)
    if not width or not height or width * height > 40_000_000 or len(data) > limit:
        raise ValueError(f"Use a valid PNG or JPEG up to {limit // (1024 * 1024)} MB and 40 megapixels.")
    return data, match[1], width, height


def collect_images(attachments):
    if not isinstance(attachments, dict) or len(attachments) > IMAGE_COUNT_LIMIT:
        raise ValueError("Attach up to 20 images per draft.")
    mapping = {}
    archive = {}
    byte_count = 0
    seen = {}
    for reference, uri in attachments.items():
        if not isinstance(reference, str) or not isinstance(uri, str):
            raise ValueError("An image could not be read.")
        if uri not in seen:
            data, kind, _, _ = decode_raster(uri)
            byte_count += len(data)
            if byte_count > TOTAL_IMAGES_LIMIT:
                raise ValueError("Use up to 12 MB of images per draft.")
            extension = "jpg" if kind == "jpeg" else "png"
            path = f"images/{sha256(data).hexdigest()[:24]}.{extension}"
            archive[path] = data
            seen[uri] = {"uri": uri, "path": path}
        mapping[reference] = seen[uri]
    return mapping, archive


def rich_images(html):
    return {uri: uri for uri in ImageSources(html).sources if uri.startswith("data:image/")}


def document_html(fragment, title, template, paper=None, orientation=None, *, page_numbers=False,
                  margins=None, header="", footer="", profile=None, table_style="default"):
    if template is None:
        css = ("body { margin:0; color:#222; font: 1rem/1.55 system-ui,sans-serif; }"
               "@media screen {main {width:min(54rem,calc(100% - 2rem));margin:2rem auto;} }"
               "img {max-width:100%;height:auto} pre {white-space:pre-wrap}"
               "blockquote {margin-inline:0;padding-inline:1rem;border-inline-start:2px solid #aaa}"
               "table {border-collapse:collapse} td,th {padding:.3rem .5rem;border:1px solid #ccc}"
               ".mdword-callout {padding:.4rem .8rem;border-inline-start:3px solid #555;background:#f2f2f2}")
        body_open = "<body><main>"
        if table_style != "default" or b'<span class="mdword-display-math"' in fragment:
            css += (ROOT / "web" / "document.css").read_text(encoding="utf-8")
        if table_style != "default":
            body_open = f'<body><main data-table-style="{table_style}">'
    else:
        css = (ROOT / "web" / "document.css").read_text(encoding="utf-8")
        body_open = (f'<body class="export-body"><main class="document-content export-paper" '
                     f'data-template="{template}" data-table-style="{table_style}">')
    if profile:
        css += ('\n.document-content {'
                f'--doc-heading-font: "{profile["heading"]}", serif; --doc-body-font: "{profile["body"]}", serif;'
                f'--doc-title-font: var(--doc-heading-font); --doc-size:{profile["bodySize"]}pt; --doc-leading:{profile["spacing"]};'
                f'--doc-title-size:{profile["headingSize"]}pt; --doc-heading:{profile["accent"]}; --doc-title:{profile["accent"]};'
                f'--doc-table:{profile["accent"]}; --doc-link:{profile["accent"]}; }}'
                '\n@media print { .export-paper {font-size:var(--doc-size)} .export-paper h1 {font-size:var(--doc-title-size)} }')
    if paper:
        def margin_text(text):
            return json.dumps(text, ensure_ascii=False).replace("<", r"\3c ")
        margin = " ".join(f"{size}in" for size in (margins or [0.75]))
        top = f"@top-center {{ content: {margin_text(header)}; font: 9pt Arial; }}" if header else ""
        bottom = margin_text(footer) if footer else ""
        if page_numbers:
            bottom = (bottom + ' " · " ' if bottom else "") + "counter(page)"
        bottom = f"@bottom-center {{ content: {bottom}; font: 9pt Arial; }}" if bottom else ""
        logo = profile.get("logo") if profile else ""
        logo_box = ""
        if logo:
            _, _, width, height = decode_raster(logo, LOGO_LIMIT)
            height_limit = min(.33, (margins or [.75])[0] * .72)
            scale = min(1.2 / width, height_limit / height)
            logo_box = (f'@top-left {{ content: ""; width: 1.2in; print-color-adjust: exact; '
                        f'background: url("{logo}") no-repeat left center; '
                        f'background-size: {width * scale:.4f}in {height * scale:.4f}in; }}')
        css += f"\n@page {{ size: {paper} {orientation}; margin: {margin}; {logo_box} {top} {bottom} }}"
    return (
        '<!doctype html><html lang="en"><head><meta charset="utf-8">'
        '<meta name="viewport" content="width=device-width, initial-scale=1">'
        '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; '
        "style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'\">"
        f"<title>{escape(title)}</title><style>{css}</style></head>"
        f"{body_open}{fragment.decode('utf-8')}</main></body></html>"
    ).encode("utf-8")


def pdf_browsers():
    for key in ("ProgramFiles", "ProgramFiles(x86)", "LOCALAPPDATA"):
        root = os.environ.get(key)
        if root:
            for browser in ("Google/Chrome/Application/chrome.exe", "Microsoft/Edge/Application/msedge.exe"):
                candidate = Path(root) / browser
                if candidate.is_file():
                    yield str(candidate)
    for name in ("chrome", "msedge"):
        if candidate := shutil.which(name):
            yield candidate


def pdf_browser():
    return next(pdf_browsers(), None)


def render_pdf(html, browser):
    if not browser:
        raise PdfUnavailable("Install Chrome or Microsoft Edge to download PDFs.")
    with TemporaryDirectory(prefix="mdword-pdf-", ignore_cleanup_errors=True) as temporary:
        folder = Path(temporary)
        source = folder / "document.html"
        output = folder / "document.pdf"
        source.write_bytes(html)
        installed = list(dict.fromkeys([browser, *pdf_browsers()]))
        for attempt, executable in enumerate(installed[:2]):
            output.unlink(missing_ok=True)
            try:
                subprocess.run(
                    [
                        executable, "--headless", "--disable-gpu", "--disable-background-networking",
                        "--disable-extensions", "--no-first-run", "--no-default-browser-check",
                        "--no-pdf-header-footer", f"--user-data-dir={folder / f'profile-{attempt}'}",
                        f"--print-to-pdf={output}", source.as_uri(),
                    ],
                    capture_output=True,
                    check=True,
                    timeout=40 if attempt == 0 else 15,
                    creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
                )
                pdf = output.read_bytes()
            except (OSError, subprocess.CalledProcessError, subprocess.TimeoutExpired):
                continue
            if pdf.startswith(b"%PDF-"):
                return pdf
        raise PdfUnavailable("Chrome or Edge couldn’t render this PDF. Open one of them to check it starts, then try again.")
