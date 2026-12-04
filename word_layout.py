"""Apply editor-selected styles and optional page numbering to DOCX."""

from io import BytesIO
import re
from xml.dom import minidom
from xml.sax.saxutils import escape
from zipfile import ZIP_DEFLATED, ZipFile
from template_profiles import MARGINS


W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main"
R = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"
REL = "http://schemas.openxmlformats.org/package/2006/relationships"
CT = "http://schemas.openxmlformats.org/package/2006/content-types"
WP = "http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"
PIC = "http://schemas.openxmlformats.org/drawingml/2006/picture"
PARAGRAPH = re.compile(r"^MdWordP-(default|left|center|right|justify)-(default|100|115|150|200)-(default|0|360|720|1080)$")
HEADING_STYLES = re.compile(r"(?:Heading[1-9]|Title|Subtitle|TOCHeading)(?:Char)?")
ALERT_COLORS = {"note": ("315AA0", "EFF5FD"), "tip": ("2C7651", "EDF7F0"),
                "important": ("65529A", "F2EFFA"), "warning": ("8A671E", "FFF7E8"), "caution": ("A24540", "FCEFEE")}


def word_child(parent, name, attributes=None, before=None):
    element = parent.ownerDocument.createElementNS(W, f"w:{name}")
    for key, value in (attributes or {}).items():
        element.setAttributeNS(W, f"w:{key}", value)
    if before is None:
        parent.appendChild(element)
    else:
        parent.insertBefore(element, before)
    return element


def first_child(node, name):
    return next((child for child in node.childNodes if child.namespaceURI == W and child.localName == name), None)


def style_properties(styles):
    touched = False
    for style in styles.getElementsByTagNameNS(W, "style"):
        identifier = style.getAttributeNS(W, "styleId")
        kind = identifier.removeprefix("MdWordAlert-") if identifier.startswith("MdWordAlert-") else None
        if kind in ALERT_COLORS:
            color, fill = ALERT_COLORS[kind]
            props = first_child(style, "pPr") or word_child(style, "pPr", before=first_child(style, "rPr"))
            borders = word_child(props, "pBdr")
            word_child(borders, "left", {"val": "single", "sz": "18", "space": "8", "color": color})
            word_child(props, "shd", {"val": "clear", "fill": fill})
            word_child(props, "ind", {"left": "160", "right": "160"})
            touched = True
            continue
        ink = re.fullmatch(r"MdWordInk-(auto|[A-F0-9]{6})-(auto|[A-F0-9]{6})", identifier)
        if ink:
            props = first_child(style, "rPr") or word_child(style, "rPr")
            color, fill = ink.groups()
            if color != "auto":
                word_child(props, "color", {"val": color})
            if fill != "auto":
                word_child(props, "shd", {"val": "clear", "fill": fill})
            touched = True
            continue
        match = PARAGRAPH.fullmatch(identifier)
        if not match:
            continue
        align, spacing, indent = match.groups()
        based_on = first_child(style, "basedOn")
        if based_on is not None:
            based_on.setAttributeNS(W, "w:val", "BodyText")
        props = first_child(style, "pPr")
        if props is None:
            props = word_child(style, "pPr", before=first_child(style, "rPr"))
        if spacing != "default":
            word_child(props, "spacing", {"line": str(int(spacing) * 240 // 100), "lineRule": "auto"})
        if indent != "default":
            word_child(props, "ind", {"left": indent})
        if align != "default":
            word_child(props, "jc", {"val": "both" if align == "justify" else align})
        touched = True
    return touched


def neutral_headings(styles):
    for style in styles.getElementsByTagNameNS(W, "style"):
        if not HEADING_STYLES.fullmatch(style.getAttributeNS(W, "styleId")):
            continue
        properties = first_child(style, "rPr")
        color = first_child(properties, "color") if properties is not None else None
        if color is not None:
            properties.removeChild(color)


def align_figures(doc):
    for drawing in doc.getElementsByTagNameNS(WP, "docPr"):
        title = drawing.getAttribute("title")
        prefix, _, alignment = title.partition(":")
        if prefix != "MdWordFigure" or alignment not in {"left", "center", "right"}:
            continue
        drawing.removeAttribute("title")
        for picture in drawing.parentNode.getElementsByTagNameNS(PIC, "cNvPr"):
            picture.setAttribute("descr", drawing.getAttribute("descr"))
        paragraph = drawing.parentNode
        while paragraph is not None and (paragraph.namespaceURI, paragraph.localName) != (W, "p"):
            paragraph = paragraph.parentNode
        if paragraph is None:
            continue
        set_alignment(paragraph, alignment)
        sibling = paragraph.nextSibling
        while sibling is not None and sibling.nodeType != sibling.ELEMENT_NODE:
            sibling = sibling.nextSibling
        if sibling is not None and (sibling.namespaceURI, sibling.localName) == (W, "p"):
            props = first_child(sibling, "pPr")
            style = first_child(props, "pStyle") if props is not None else None
            if style is not None and style.getAttributeNS(W, "val") == "ImageCaption":
                set_alignment(sibling, alignment)


def set_alignment(paragraph, alignment):
    props = first_child(paragraph, "pPr")
    if props is None:
        props = word_child(paragraph, "pPr", before=paragraph.firstChild)
    justification = first_child(props, "jc")
    if justification is None:
        justification = word_child(props, "jc")
    justification.setAttributeNS(W, "w:val", alignment)


def format_cells(doc):
    for text in list(doc.getElementsByTagNameNS(W, "t")):
        value = text.firstChild.nodeValue if text.firstChild else ""
        match = re.fullmatch(r"MdWordCell:(auto|[A-F0-9]{6}):(none|default)", value)
        if not match:
            continue
        run = text.parentNode
        style = first_child(run, "rPr")
        style = first_child(style, "rStyle") if style is not None else None
        if style is None or style.getAttributeNS(W, "val") != "MdWordCellMarker":
            continue
        cell = run
        while cell is not None and (cell.namespaceURI, cell.localName) != (W, "tc"):
            cell = cell.parentNode
        if cell is None:
            continue
        run.parentNode.removeChild(run)
        shade, border = match.groups()
        props = first_child(cell, "tcPr") or word_child(cell, "tcPr", before=cell.firstChild)
        if border == "none":
            borders = first_child(props, "tcBorders") or word_child(props, "tcBorders", before=first_child(props, "shd") or first_child(props, "vAlign"))
            for edge in ("top", "left", "bottom", "right", "insideH", "insideV"):
                attributes(borders, edge, {"val": "nil"})
        if shade != "auto":
            old = first_child(props, "shd")
            if old is not None:
                props.removeChild(old)
            word_child(props, "shd", {"val": "clear", "fill": shade}, before=first_child(props, "vAlign"))


def attributes(parent, tag, values):
    child = first_child(parent, tag) or word_child(parent, tag)
    for name, value in values.items():
        child.setAttributeNS(W, f"w:{name}", str(value))
    return child


def apply_profile(styles, profile):
    for style in styles.getElementsByTagNameNS(W, "style"):
        identifier = style.getAttributeNS(W, "styleId")
        heading = HEADING_STYLES.fullmatch(identifier)
        if not heading and identifier not in {"Normal", "BodyText", "FirstParagraph"}:
            continue
        if not heading:
            paragraph = first_child(style, "pPr") or word_child(style, "pPr", before=first_child(style, "rPr"))
            attributes(paragraph, "spacing", {"line": round(profile["spacing"] * 240), "lineRule": "auto"})
        props = first_child(style, "rPr") or word_child(style, "rPr")
        fonts = attributes(props, "rFonts", {key: profile["heading" if heading else "body"] for key in ("ascii", "hAnsi", "cs", "eastAsia")})
        for key in ("asciiTheme", "hAnsiTheme", "eastAsiaTheme", "cstheme", "csTheme"):
            if fonts.hasAttributeNS(W, key):
                fonts.removeAttributeNS(W, key)
        size = profile["bodySize"]
        if heading:
            level = re.search(r"\d", identifier)
            size = max(size + 1, profile["headingSize"] - 2 * (int(level[0]) - 1 if level else 0))
            old = first_child(props, "color")
            if old is not None:
                props.removeChild(old)
            word_child(props, "color", {"val": profile["accent"][1:].upper()}, first_child(props, "sz"))
        for name in ("sz", "szCs"):
            attributes(props, name, {"val": round(size*2)})


def word_page_parts(package, number_pages, header, footer, paper, orientation, profile):
    doc = minidom.parseString(package.read("word/document.xml"))
    sections = doc.getElementsByTagNameNS(W, "sectPr")
    changes = {}
    for section in sections:
        if paper:
            width, height = (11906, 16838) if paper == "A4" else (12240, 15840)
            if orientation == "landscape":
                width, height = height, width
            size = first_child(section, "pgSz")
            if size is None:
                size = word_child(section, "pgSz", before=first_child(section, "pgMar") or first_child(section, "cols"))
            size.setAttributeNS(W, "w:w", str(width))
            size.setAttributeNS(W, "w:h", str(height))
            size.setAttributeNS(W, "w:orient", orientation)
        if profile:
            margin = first_child(section, "pgMar")
            if margin is None:
                margin = word_child(section, "pgMar", before=first_child(section, "cols"))
            for key in MARGINS:
                margin.setAttributeNS(W, f"w:{key}", str(round(profile[key]*1440)))
    if header or footer or number_pages:
        relationships = minidom.parseString(package.read("word/_rels/document.xml.rels"))
        types = minidom.parseString(package.read("[Content_Types].xml"))
        used = {node.getAttribute("Id") for node in relationships.getElementsByTagNameNS(REL, "Relationship")}
        for kind, root, text, page in (("header", "hdr", header, False), ("footer", "ftr", footer, number_pages)):
            if not text and not page:
                continue
            number = 1
            while f"rIdMdWord{kind}{number}" in used or f"word/mdword-{kind}-{number}.xml" in package.namelist():
                number += 1
            identifier = f"rIdMdWord{kind}{number}"
            filename = f"mdword-{kind}-{number}.xml"
            relationship = relationships.createElementNS(REL, "Relationship")
            for key, value in (("Id", identifier), ("Type", f"{R}/{kind}"), ("Target", filename)):
                relationship.setAttribute(key, value)
            relationships.documentElement.appendChild(relationship)
            override = types.createElementNS(CT, "Override")
            override.setAttribute("PartName", f"/word/{filename}")
            override.setAttribute("ContentType", f"application/vnd.openxmlformats-officedocument.wordprocessingml.{kind}+xml")
            types.documentElement.appendChild(override)
            for section in sections:
                for node in list(section.getElementsByTagNameNS(W, kind + "Reference")):
                    node.parentNode.removeChild(node)
                before = next((child for child in section.childNodes if child.nodeType == child.ELEMENT_NODE
                               and (kind == "header" or child.localName != "headerReference")), None)
                reference = word_child(section, kind + "Reference", {"type": "default"}, before)
                reference.setAttributeNS("http://www.w3.org/2000/xmlns/", "xmlns:r", R)
                reference.setAttributeNS(R, "r:id", identifier)
            runs = f'<w:r><w:t xml:space="preserve">{escape(text)}{" · " if page else ""}</w:t></w:r>' if text else ""
            if page:
                runs += '<w:fldSimple w:instr="PAGE"><w:r><w:t>1</w:t></w:r></w:fldSimple>'
            changes[f"word/{filename}"] = (f'<w:{root} xmlns:w="{W}"><w:p><w:pPr><w:jc w:val="center"/></w:pPr>'
                                            f'{runs}</w:p></w:{root}>').encode()
        changes["word/_rels/document.xml.rels"] = relationships.toxml("utf-8")
        changes["[Content_Types].xml"] = types.toxml("utf-8")
    changes["word/document.xml"] = doc.toxml("utf-8")
    return changes


def format_word_document(content, number_pages=False, *, neutral=False, header="", footer="", paper=None, orientation="portrait", profile=None):
    with ZipFile(BytesIO(content)) as original:
        changes = word_page_parts(original, number_pages, header, footer, paper, orientation, profile) if any((number_pages, header, footer, paper, profile)) else {}
        document_xml = changes.get("word/document.xml") or original.read("word/document.xml")
        if any(marker in document_xml for marker in (b'MdWordFigure:', b'MdWordCell:')):
            doc = minidom.parseString(document_xml)
            align_figures(doc)
            format_cells(doc)
            changes["word/document.xml"] = doc.toxml("utf-8")
        style_xml = original.read("word/styles.xml")
        if neutral or profile or any(marker in style_xml for marker in (b"MdWordP-", b"MdWordInk-", b"MdWordAlert-")):
            styles = minidom.parseString(style_xml)
            custom_paragraphs = style_properties(styles)
            if neutral:
                neutral_headings(styles)
            if profile:
                apply_profile(styles, profile)
            if neutral or profile or custom_paragraphs:
                changes["word/styles.xml"] = styles.toxml("utf-8")
        if not changes:
            return content
        output = BytesIO()
        with ZipFile(output, "w", ZIP_DEFLATED) as package:
            for name in original.namelist():
                package.writestr(name, changes.pop(name) if name in changes else original.read(name))
            for name, data in changes.items():
                package.writestr(name, data)
        return output.getvalue()
