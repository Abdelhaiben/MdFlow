"""Convert Word documents using the installed Windows desktop application."""

from io import BytesIO
import os
from pathlib import Path
import re
import subprocess
from tempfile import TemporaryDirectory
from threading import Lock
from xml.etree import ElementTree
from zipfile import ZipFile


WORD_OUTPUTS = {"pdf", "rtf", "odt"}
SCRIPT = Path(__file__).resolve().parent / "resources" / "convert-word.ps1"
WORD_LOCK = Lock()
OFFICE_REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships/"
WORD_XML = "{http://schemas.openxmlformats.org/wordprocessingml/2006/main}"
EXTERNAL_FIELDS = re.compile(r"^\s*(DDE(?:AUTO)?|INCLUDE(?:PICTURE|TEXT)|LINK|DATABASE)\b", re.I)


class WordConversionError(Exception):
    pass


def word_renderer():
    if os.name != "nt":
        return None
    import winreg

    try:
        with winreg.OpenKey(winreg.HKEY_CLASSES_ROOT, r"Word.Application\CLSID"):
            powershell = Path(os.environ["SystemRoot"]) / "System32/WindowsPowerShell/v1.0/powershell.exe"
            return str(powershell) if powershell.is_file() else None
    except (OSError, KeyError):
        return None


def field_instructions(root):
    fields = []
    for node in root.iter():
        if node.tag == WORD_XML + "fldSimple":
            yield node.get(WORD_XML + "instr", "")
        elif node.tag == WORD_XML + "fldChar":
            kind = node.get(WORD_XML + "fldCharType")
            if kind == "begin":
                fields.append([])
            elif kind == "end" and fields:
                yield "".join(fields.pop())
        elif node.tag == WORD_XML + "instrText":
            text = node.text or ""
            if fields:
                fields[-1].append(text)
            else:
                yield text
    for field in fields:
        yield "".join(field)


def self_contained_word(document):
    """Keep documents with links to external content in the content-only converter."""
    with ZipFile(BytesIO(document)) as package:
        for name in package.namelist():
            if name.lower().startswith(("word/activex/", "word/embeddings/", "word/webextensions/")):
                return False
            if name.lower().endswith(".rels"):
                relations = ElementTree.fromstring(package.read(name))
                for relation in relations:
                    if relation.get("TargetMode", "").lower() != "external":
                        continue
                    target = relation.get("Target", "").lower()
                    if relation.get("Type") != OFFICE_REL + "hyperlink" or not target.startswith(("https://", "http://", "mailto:")):
                        return False
            if name.lower().startswith("word/") and name.lower().endswith(".xml"):
                root = ElementTree.fromstring(package.read(name))
                if any(EXTERNAL_FIELDS.search(code) for code in field_instructions(root)):
                    return False
    return True


def convert_with_word(document, output_format, powershell):
    if not WORD_LOCK.acquire(blocking=False):
        raise WordConversionError("Word is converting another file. Try again in a moment.")
    try:
        with TemporaryDirectory(prefix="mdword-layout-", ignore_cleanup_errors=True) as temporary:
            source = Path(temporary) / "document.docx"
            output = source.with_name(f"converted.{output_format}")
            source.write_bytes(document)
            try:
                subprocess.run(
                    [powershell, "-NoLogo", "-NoProfile", "-NonInteractive", "-STA",
                     "-File", str(SCRIPT), str(source), str(output)],
                    capture_output=True,
                    check=True,
                    timeout=60,
                    env={**os.environ, "PSModulePath": str(Path(powershell).parent / "Modules")},
                    creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
                )
                result = output.read_bytes()
            except subprocess.TimeoutExpired:
                raise WordConversionError("Word took too long to convert this file. Try again with a smaller document.") from None
            except (OSError, subprocess.CalledProcessError):
                raise WordConversionError("Microsoft Word couldn’t convert this file. Check that it opens in Word and try again.") from None
            signature = {"pdf": b"%PDF-", "rtf": b"{\\rtf", "odt": b"PK\x03\x04"}[output_format]
            if not result.startswith(signature):
                raise WordConversionError("Microsoft Word didn’t generate a valid download.")
            return result
    finally:
        WORD_LOCK.release()
