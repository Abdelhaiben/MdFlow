"""Bounded local PDF text extraction in a separate process."""

import io
import json
from pathlib import Path
import sys


def extract_text(data):
    sys.path.insert(0, str(Path(__file__).resolve().parent / "vendor" / "pypdf.zip"))
    from pypdf import PdfReader
    from pypdf.errors import PdfReadError

    try:
        document = PdfReader(io.BytesIO(data), strict=False)
        if document.is_encrypted:
            raise ValueError("This PDF is password-protected. Use an unlocked copy.")
        if len(document.pages) > 200:
            raise ValueError("Choose a PDF with up to 200 pages.")
        blocks = []
        size = 0
        for page in document.pages:
            text = (page.extract_text() or "").strip()
            size += len(text.encode("utf-8"))
            if size > 2 * 1024 * 1024:
                raise ValueError("The PDF contains too much text. Try a smaller PDF.")
            if text:
                blocks.append(text)
    except (PdfReadError, RecursionError, MemoryError, OSError, TypeError, KeyError):
        raise ValueError("This PDF could not be read.") from None
    if not blocks:
        raise ValueError("This PDF has no selectable text. Scanned pages need OCR first.")
    return "\n\n".join(blocks)


if __name__ == "__main__":
    try:
        result = {"text": extract_text(sys.stdin.buffer.read())}
    except ValueError as error:
        result = {"message": str(error)}
    sys.stdout.buffer.write(json.dumps(result, ensure_ascii=False).encode("utf-8"))
