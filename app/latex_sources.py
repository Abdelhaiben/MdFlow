"""Portable paths and bounded source ZIPs shared by LaTeX import and compilation."""

import base64
import binascii
from io import BytesIO
from pathlib import PurePosixPath
import re
from stat import S_IFDIR, S_IFMT, S_IFREG
import unicodedata
from uuid import uuid4
from zipfile import ZIP_DEFLATED, ZIP_STORED, ZipFile

SOURCE_LIMIT = 24 * 1024 * 1024
TEXT_LIMIT = 2 * 1024 * 1024
FIGURE_LIMIT = 16 * 1024 * 1024
SOURCE_TRANSPORT_LIMIT = 40 * 1024 * 1024
FILE_LIMIT = 256
TEXT = {".tex", ".bib", ".sty", ".cls", ".bst", ".def", ".cfg", ".ltx", ".tikz", ".clo"}
FIGURES = {".png": b"\x89PNG\r\n\x1a\n", ".jpg": b"\xff\xd8\xff", ".jpeg": b"\xff\xd8\xff", ".pdf": b"%PDF-"}
DEVICE = re.compile(r"^(?:con|prn|aux|nul|conin\$|conout\$|com[1-9¹²³]|lpt[1-9¹²³]) *(?:\.|$)", re.I)
BAD_PATH = re.compile(r'[\\:*?"<>|\x00-\x1f\x7f]')
DOCUMENT_CLASS = re.compile(rb"(?m)^[ \t]*\\documentclass\b")


def source_path(path):
    if (not isinstance(path, str) or not 0 < len(path) <= 240 or unicodedata.normalize("NFC", path) != path
            or BAD_PATH.search(path) or any(not part or len(part) > 128 or part.startswith(".")
            or part.strip() != part or part.endswith(".") or DEVICE.match(part) for part in path.split("/"))):
        raise ValueError("The LaTeX project contains an unsafe or nonportable path.")
    return PurePosixPath(path)


class SourcePaths:
    def __init__(self):
        self.files = set()
        self.folders = {}
        self.explicit_folders = set()

    def add(self, path, directory=False):
        path = source_path(path)
        name = str(path).lower()
        if name in self.files or name in self.explicit_folders or not directory and name in self.folders:
            raise ValueError("The LaTeX project contains duplicate or conflicting paths.")
        if directory:
            self.explicit_folders.add(name)
        else:
            self.files.add(name)
        parents = (path, *path.parents) if directory else path.parents
        for parent in parents:
            if parent == PurePosixPath("."):
                continue
            spelling = str(parent)
            key = spelling.lower()
            if key in self.files or self.folders.setdefault(key, spelling) != spelling:
                raise ValueError("The LaTeX project contains conflicting folder paths.")
        return path


def file_limit(path):
    suffix = path.suffix.lower()
    if suffix in TEXT:
        return TEXT_LIMIT
    if suffix in FIGURES:
        return FIGURE_LIMIT
    raise ValueError(f"Unsupported LaTeX file type: {path}")


def source_bytes(path, data):
    if len(data) > file_limit(path):
        raise ValueError(f"LaTeX project file exceeds its size limit: {path}")
    suffix = path.suffix.lower()
    if suffix in TEXT:
        try:
            text = data.decode("utf-8-sig")
        except UnicodeError as error:
            raise ValueError(f"Use UTF-8 source files: {path}") from error
        if "\0" in text:
            raise ValueError(f"Use UTF-8 source files: {path}")
        return text
    if not data.startswith(FIGURES[suffix]):
        raise ValueError(f"The figure does not match its file extension: {path}")
    return base64.b64encode(data).decode("ascii")


def validate_tree(tree):
    """Return the main path and the decoded files, without touching the filesystem."""
    if (not isinstance(tree, dict) or tree.keys() != {"version", "imported", "files", "main"}
            or type(tree["version"]) is not int or tree["version"] != 1 or type(tree["imported"]) is not bool
            or not isinstance(tree["files"], list) or not 0 < len(tree["files"]) <= FILE_LIMIT):
        raise ValueError("A LaTeX project must have 1 to 256 files and a supported schema.")
    ids = set()
    paths = SourcePaths()
    contents = {}
    main = None
    total = 0
    for row in tree["files"]:
        if (not isinstance(row, dict) or row.keys() != {"path", "id", "data"}
                or not isinstance(row["id"], str) or not re.fullmatch(r"[a-zA-Z0-9_-]{1,128}", row["id"])
                or row["id"] in ids or not isinstance(row["data"], str)):
            raise ValueError("Invalid LaTeX project file.")
        ids.add(row["id"])
        path = paths.add(row["path"])
        size = file_limit(path)
        try:
            if path.suffix.lower() in TEXT and len(row["data"]) <= size:
                data = row["data"].encode("utf-8")
            elif path.suffix.lower() in FIGURES and len(row["data"]) <= (size + 2) // 3 * 4:
                data = base64.b64decode(row["data"], validate=True)
            else:
                raise ValueError(f"LaTeX project file exceeds its size limit: {path}")
        except (UnicodeError, binascii.Error) as error:
            raise ValueError(f"Invalid LaTeX file encoding: {path}") from error
        source_bytes(path, data)
        total += len(data)
        if total > SOURCE_LIMIT:
            raise ValueError("A LaTeX project can contain up to 24 MB.")
        contents[path] = data
        if row["id"] == tree["main"]:
            main = path
    if main is None or main.suffix.lower() != ".tex":
        raise ValueError("Choose a .tex file as the main document.")
    return main, contents


def import_source_zip(data):
    if len(data) > SOURCE_LIMIT:
        raise ValueError("Choose a LaTeX ZIP up to 24 MB.")
    paths = SourcePaths()
    files = []
    mains = []
    total = 0
    with ZipFile(BytesIO(data)) as archive:
        entries = archive.infolist()
        if len(entries) > FILE_LIMIT * 2:
            raise ValueError("The LaTeX ZIP has too many files or folders.")
        for entry in entries:
            directory = entry.is_dir()
            file_type = S_IFMT(entry.external_attr >> 16)
            if (entry.orig_filename != entry.filename or entry.flag_bits & 1
                    or entry.compress_type not in (ZIP_DEFLATED, ZIP_STORED)
                    or file_type not in (0, S_IFDIR if directory else S_IFREG)
                    or entry.create_system == 0 and entry.external_attr & 0x400):
                raise ValueError("The LaTeX ZIP contains an unsafe or unsupported entry.")
            path = paths.add(entry.filename.removesuffix("/") if directory else entry.filename, directory)
            if directory:
                if entry.file_size:
                    raise ValueError("The LaTeX ZIP contains an invalid directory.")
                continue
            total += entry.file_size
            if len(files) >= FILE_LIMIT or total > SOURCE_LIMIT or entry.file_size > file_limit(path):
                raise ValueError("The LaTeX ZIP exceeds its expanded file or size limit.")
            with archive.open(entry) as file:
                content = file.read(entry.file_size + 1)
            if len(content) != entry.file_size:
                raise ValueError("The LaTeX ZIP contains an invalid file size.")
            file_id = uuid4().hex
            files.append({"id": file_id, "path": str(path), "data": source_bytes(path, content)})
            if path.suffix.lower() == ".tex":
                rank = (not bool(DOCUMENT_CLASS.search(content)), path.name.lower() != "main.tex", len(path.parts), str(path))
                mains.append((rank, file_id))
    if not mains:
        raise ValueError("The LaTeX ZIP needs at least one .tex file.")
    return {"version": 1, "imported": True, "files": files, "main": min(mains)[1]}


def export_source_zip(tree):
    _, files = validate_tree(tree)
    target = BytesIO()
    with ZipFile(target, "w", ZIP_DEFLATED, compresslevel=3) as archive:
        for path, data in sorted(files.items()):
            archive.writestr(str(path), data)
    return target.getvalue()
