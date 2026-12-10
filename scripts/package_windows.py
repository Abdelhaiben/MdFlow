"""Create the portable Windows x64 archive using the official runtime packages."""

import argparse
from hashlib import file_digest
import json
from pathlib import Path, PurePosixPath
from shutil import copyfileobj
from tempfile import NamedTemporaryFile
from urllib.request import Request, urlopen
from zipfile import ZIP_DEFLATED, ZIP_STORED, ZipFile


ROOT = Path(__file__).resolve().parent.parent
APP_NAME = "MdFlow"
LAUNCHER = f"Start {APP_NAME}.cmd"
PYTHON_VERSION = "3.14.10"
PANDOC_VERSION = "3.9.0.2"
PYTHON_NAME = f"python-{PYTHON_VERSION}-embed-amd64.zip"
PANDOC_NAME = f"pandoc-{PANDOC_VERSION}-windows-x86_64.zip"
SOURCE_NAME = f"pandoc-{PANDOC_VERSION}-source.tar.gz"
PYTHON_URL = f"https://www.python.org/ftp/python/{PYTHON_VERSION}/{PYTHON_NAME}"
PANDOC_URL = f"https://github.com/jgm/pandoc/releases/download/{PANDOC_VERSION}/{PANDOC_NAME}"
SOURCE_URL = f"https://codeload.github.com/jgm/pandoc/tar.gz/refs/tags/{PANDOC_VERSION}"
# Published by python.org and the Pandoc GitHub release, respectively.
PYTHON_SHA256 = "90905e64a840557d8c1bc4f5b74db3d7ee85e3ffb217611cac1c7813acea4159"
PANDOC_SHA256 = "c97542f2800f446e788d9f74237856d995421ad1bb3cc8324286840c5f272d3a"

APP_FILES = (
    "ai_providers.py", "ai_studio.py", "bridge_conversion.py", "template_studio.py",
    "app.py", "export_options.py", "latex_compiler.py", "latex_sources.py", "markdown_math.py", "pdf_text.py", "project_archive.py", "template_profiles.py", "updates.py", "update_install.py", "word_conversion.py", "word_layout.py", "word_native.py", "word_page_edit.py",
    "resources/convert-word.ps1", "resources/local-content.lua", "resources/templates/reference.docx",
    "resources/templates/reference-business.docx", "resources/templates/reference-academic.docx",
    "web/index.html", "web/styles.css", "web/document.css", "web/editor.bundle.js", "web/appearance.js", "web/icon.svg",
)
PACKAGE_ROOT = PurePosixPath(APP_NAME)


def application_files():
    app = ROOT / "app"
    for name in APP_FILES:
        yield app / name, PurePosixPath(name)
    for directory in ("vendor", "web/vendor"):
        for path in sorted((app / directory).iterdir()):
            if path.is_file():
                yield path, PurePosixPath(directory) / path.name
    for name in ("package.json", "README.md"):
        yield ROOT / name, PurePosixPath(name)
    yield ROOT / "docs" / "THIRD_PARTY_NOTICES.txt", PurePosixPath("THIRD_PARTY_NOTICES.txt")


def sha256(path):
    with path.open("rb") as stream:
        return file_digest(stream, "sha256").hexdigest()


def download(cache, name, url, checksum=None):
    path = cache / name
    if path.is_file() and path.stat().st_size and (checksum is None or sha256(path) == checksum):
        return path
    print(f"Downloading {name}…", flush=True)
    request = Request(url, headers={"User-Agent": f"{APP_NAME}-packager"})
    with NamedTemporaryFile(dir=cache, suffix=".partial", delete=False) as temporary:
        staged = Path(temporary.name)
        try:
            with urlopen(request, timeout=60) as response:
                copyfileobj(response, temporary, length=1024 * 1024)
            temporary.close()
            if checksum and sha256(staged) != checksum:
                raise ValueError(f"The downloaded {name} did not match the published checksum.")
            staged.replace(path)
        finally:
            staged.unlink(missing_ok=True)
    return path


def add_runtime(output, path, runtime, executable):
    with ZipFile(path) as source:
        names = {PurePosixPath(info.filename): info for info in source.infolist() if not info.is_dir()}
        matches = [name for name in names if name.name == executable]
        if len(matches) != 1:
            raise ValueError(f"Expected one {executable} in {path.name}.")
        root = matches[0].parent
        for name, info in names.items():
            if not name.is_relative_to(root):
                continue
            relative = name.relative_to(root)
            if name.is_absolute() or ".." in name.parts or "\\" in info.filename or ":" in info.filename:
                raise ValueError(f"Unexpected path in {path.name}.")
            destination = PACKAGE_ROOT / "runtime" / runtime / relative
            if runtime == "python" and relative.name.endswith("._pth"):
                paths = source.read(info).decode("ascii").splitlines()
                paths = [line for line in paths if line.strip() and not line.lstrip().startswith("#")]
                paths.append(r"..\..")
                output.writestr(str(destination), "\n".join(paths) + "\n")
            else:
                with source.open(info) as data, output.open(str(destination), "w") as packaged:
                    copyfileobj(data, packaged, length=1024 * 1024)


def build(output, cache):
    python = download(cache, PYTHON_NAME, PYTHON_URL, PYTHON_SHA256)
    pandoc = download(cache, PANDOC_NAME, PANDOC_URL, PANDOC_SHA256)
    pandoc_source = download(cache, SOURCE_NAME, SOURCE_URL)

    output.parent.mkdir(parents=True, exist_ok=True)
    with NamedTemporaryFile(dir=output.parent, suffix=".partial", delete=False) as temporary:
        staged = Path(temporary.name)
    try:
        with ZipFile(staged, "w", ZIP_DEFLATED, compresslevel=4) as package:
            package.write(ROOT / LAUNCHER, str(PACKAGE_ROOT / LAUNCHER))
            for source, name in application_files():
                package.write(source, str(PACKAGE_ROOT / name))
            add_runtime(package, python, "python", "python.exe")
            add_runtime(package, pandoc, "pandoc", "pandoc.exe")
            package.write(pandoc_source, str(PACKAGE_ROOT / "runtime" / SOURCE_NAME), compress_type=ZIP_STORED)
            package.writestr(str(PACKAGE_ROOT / "START HERE.txt"), (
                f"{APP_NAME} — Portable for Windows x64\n\n"
                "1. Extract the entire ZIP to a folder.\n"
                f"2. Double-click {LAUNCHER} in the extracted folder.\n"
                "3. Keep the launcher open while using the app. Close it when finished.\n\n"
                "Python and Pandoc are included. A browser opens the app on this computer.\n"
                "PDF export and Page View use Chrome or Edge if installed. Microsoft Word is optional\n"
                "and enables the layout-preserving Converter output for eligible DOCX files.\n"
                "Saved drafts and templates are stored in your browser profile.\n\n"
                "Built by Abdelhai Benmoussa\n"
                "https://www.linkedin.com/in/abdelhai-benmoussa/\n\n"
                f"Python {PYTHON_VERSION}: {PYTHON_URL}\n"
                f"Pandoc {PANDOC_VERSION}: {PANDOC_URL}\n"
                f"Pandoc source: runtime/{SOURCE_NAME}\n"
                "Runtime license notices are included in their folders.\n"
            ).replace("\n", "\r\n"))
        staged.replace(output)
    finally:
        staged.unlink(missing_ok=True)
    print(f"Portable archive: {output}", flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    version = json.loads((ROOT / "package.json").read_text(encoding="utf-8"))["version"]
    parser.add_argument("--output", type=Path, default=ROOT / "dist" / f"{APP_NAME}-Portable-{version}-win-x64.zip")
    parser.add_argument("--cache-dir", type=Path, default=ROOT / ".package-cache")
    args = parser.parse_args()
    cache = args.cache_dir.resolve()
    cache.mkdir(parents=True, exist_ok=True)
    build(args.output.resolve(), cache)


if __name__ == "__main__":
    main()
