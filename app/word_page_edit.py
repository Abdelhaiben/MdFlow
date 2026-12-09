"""Apply a matched text replacement to a native Word paragraph."""

from io import BytesIO
import re
from xml.dom import Node, minidom
from zipfile import ZipFile

from template_studio import W, WORD_LIMIT, word_parts


WORD = W[1:-1]
XML = "http://www.w3.org/XML/1998/namespace"
MAIN = "word/document.xml"
STORY = re.compile(r"word/(?:header[^/]*|footer[^/]*|footnotes|endnotes)\.xml")
BODY_CONTAINERS = {"body", "tbl", "tr", "tc", "sdt", "sdtContent"}
FIELD_MARKERS = {"fldChar", "fldSimple", "instrText", "del", "ins", "moveTo", "moveFrom"}
SAFE_MARKERS = {"proofErr"}


def tag(node, name):
    return node.namespaceURI == WORD and node.localName == name


def children(node):
    return (child for child in node.childNodes if child.nodeType == Node.ELEMENT_NODE)


def value(node):
    return "".join(child.data for child in node.childNodes if child.nodeType in (Node.TEXT_NODE, Node.CDATA_SECTION_NODE))


def paragraph_text(paragraph):
    # Nested text boxes are their own paragraphs.
    def parts(node):
        for child in children(node):
            if tag(child, "t"):
                yield value(child)
            elif tag(child, "tab") or tag(child, "br"):
                yield " "
            elif not tag(child, "p"):
                yield from parts(child)
    return "".join(parts(paragraph))


def plain_runs(paragraph):
    ancestor = paragraph.parentNode
    while ancestor.namespaceURI == WORD and ancestor.localName in BODY_CONTAINERS:
        if tag(ancestor, "body"):
            break
        # Data-bound controls can restore their contents from a separate XML part.
        if tag(ancestor, "sdt"):
            return
        ancestor = ancestor.parentNode
    else:
        return
    if any(node.namespaceURI == WORD and node.localName in FIELD_MARKERS
           for node in paragraph.getElementsByTagName("*")):
        return

    group, style = [], None
    for run in children(paragraph):
        if tag(run, "pPr") or run.namespaceURI == WORD and run.localName in SAFE_MARKERS:
            continue
        items = list(children(run))
        props = items.pop(0) if items and tag(items[0], "rPr") else None
        next_style = props.toxml() if props else ""
        plain = tag(run, "r") and items and all(tag(node, "t") for node in items)
        if group and (not plain or next_style != style):
            yield group
            group = []
        if plain:
            group.extend(items)
            style = next_style
    if group:
        yield group


def replace_word_text(data, selected, replacement):
    if (not isinstance(selected, str) or not isinstance(replacement, str)
            or len(selected) > 4000 or len(replacement) > 4000
            or any(ord(char) < 32 or 0xD800 <= ord(char) <= 0xDFFF or ord(char) in {0xFFFE, 0xFFFF}
                   for char in replacement)):
        raise ValueError("Edit up to 4,000 characters of text on one page.")
    words = selected.split()
    if not words:
        raise ValueError("Select some text on the Word page.")
    parts, xml, _, _ = word_parts(data)
    settings = xml.get("word/settings.xml")
    if settings is not None and any(node.tag in {W + "documentProtection", W + "trackRevisions"} for node in settings):
        raise ValueError("This Word file uses editing protection or tracked changes. Open it in Word to edit.")
    pattern = re.compile(r"\s+".join(re.escape(word) for word in words))
    main = minidom.parseString(parts[MAIN])
    candidate = None
    for name, raw in parts.items():
        if name != MAIN and not STORY.fullmatch(name):
            continue
        story = main if name == MAIN else minidom.parseString(raw)
        for paragraph in story.getElementsByTagNameNS(WORD, "p"):
            text = paragraph_text(paragraph)
            match = pattern.search(text)
            if not match:
                continue
            if candidate is not None or pattern.search(text, match.start() + 1):
                raise ValueError("This text appears more than once. Include a few nearby words to identify it.")
            candidate = paragraph
    if candidate is None:
        raise ValueError("The selected page text could not be found in the Word file. Try a shorter selection.")

    for group in plain_runs(candidate) if candidate.ownerDocument is main else ():
        match = pattern.search("".join(map(value, group)))
        if match:
            offset = 0
            for node in group:
                text = value(node)
                start, end = match.start() - offset, match.end() - offset
                if start < len(text) and end > 0:
                    changed = text[:max(start, 0)] + (replacement if start >= 0 else "") + text[end:]
                    for child in list(node.childNodes):
                        node.removeChild(child)
                    node.appendChild(main.createTextNode(changed))
                    if changed != changed.strip():
                        node.setAttributeNS(XML, "xml:space", "preserve")
                offset += len(text)
            break
    else:
        raise ValueError("This selection crosses different formatting or protected content. Select a smaller part of the text.")

    output = BytesIO()
    with ZipFile(BytesIO(data)) as original, ZipFile(output, "w") as updated:
        updated.comment = original.comment
        for entry in original.infolist():
            updated.writestr(entry, main.toxml("utf-8") if entry.filename == MAIN else original.read(entry))
    if output.tell() > WORD_LIMIT:
        raise ValueError("The edited Word file exceeds 10 MB.")
    return output.getvalue()
