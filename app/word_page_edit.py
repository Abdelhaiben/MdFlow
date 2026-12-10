"""Apply a matched text replacement to a native Word paragraph."""

from io import BytesIO
from hashlib import sha256
from html import escape
import re
from xml.dom import Node, minidom
from zipfile import ZipFile

from template_studio import W, WORD_LIMIT, word_parts
from export_options import decode_raster
from word_conversion import OFFICE_REL


WORD = W[1:-1]
XML = "http://www.w3.org/XML/1998/namespace"
MAIN = "word/document.xml"
DRAWING = "http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"
GRAPHIC = "http://schemas.openxmlformats.org/drawingml/2006/main"
REL = "http://schemas.openxmlformats.org/package/2006/relationships"
TYPES = "http://schemas.openxmlformats.org/package/2006/content-types"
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
    check_editable(xml)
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

    return write_package(data, main)


def word_edit_restriction(xml):
    if any(path.lower().startswith("_xmlsignatures/") for path in xml):
        return "This Word file is digitally signed. Open it in Word to manage its signature."
    settings = xml.get("word/settings.xml")
    if settings is not None and any(node.tag in {W + "documentProtection", W + "trackRevisions"}
                                    and node.get(W + "enforcement", node.get(W + "val")) not in ("0", "false", "off")
                                    for node in settings):
        return "This Word file uses editing protection or tracked changes. Open it in Word to edit."
    return None


def check_editable(xml):
    reason = word_edit_restriction(xml)
    if reason:
        raise ValueError(reason)


def update_word_run(data, edit):
    if sha256(data).hexdigest() != edit.get("fingerprint"):
        raise ValueError("The Word source changed. Reopen the text before editing.")
    parts, xml, _, _ = word_parts(data)
    check_editable(xml)
    main = minidom.parseString(parts[MAIN])
    paragraphs = main.getElementsByTagNameNS(WORD, "p")
    index, run_index = edit.get("paragraph"), edit.get("run")
    if type(index) is not int or not 0 <= index < len(paragraphs) or type(run_index) is not int:
        raise ValueError("This Word text has no editable mapping.")
    paragraph = paragraphs[index]
    elements = list(children(paragraph))
    if not 0 <= run_index < len(elements) or not tag(elements[run_index], "r"):
        raise ValueError("This Word text has no editable mapping.")
    run = elements[run_index]
    allowed = {id(item) for group in plain_runs(paragraph) for item in group}
    nodes = [item for item in children(run) if tag(item, "t")]
    original = "".join(map(value, nodes))
    replacement = edit.get("text", original)
    if not nodes or any(id(item) not in allowed for item in nodes) or edit.get("expected") != original:
        raise ValueError("This Word text has no current editable mapping.")
    if (not isinstance(replacement, str) or len(replacement) > 16000 or
            any(ord(char) < 32 or 0xD800 <= ord(char) <= 0xDFFF or ord(char) in (0xFFFE, 0xFFFF) for char in replacement)):
        raise ValueError("Enter up to 16,000 characters on one line.")
    formatting = edit.get("format", {})
    if not isinstance(formatting, dict) or formatting.keys() - {"bold", "italic", "underline", "strike", "font", "size", "align", "color"}:
        raise ValueError("Unsupported Word formatting.")

    def ensure(node, name, first=False):
        item = next((item for item in children(node) if tag(item, name)), None)
        if item is None:
            item = main.createElementNS(WORD, (node.prefix + ":" if node.prefix else "w:") + name)
            if not node.prefix:
                item.setAttribute("xmlns:w", WORD)
            if first:
                node.insertBefore(item, node.firstChild)
            else:
                node.appendChild(item)
        return item

    def attr(item, name, setting):
        prefix = item.prefix or "w"
        if not item.prefix:
            item.setAttribute("xmlns:w", WORD)
        item.setAttributeNS(WORD, prefix + ":" + name, setting)

    for key, setting in formatting.items():
        if key == "align" and setting in ("left", "center", "right", "justify"):
            attr(ensure(ensure(paragraph, "pPr", True), "jc"), "val", "both" if setting == "justify" else setting)
            continue
        properties = ensure(run, "rPr", True)
        toggles = {"bold": "b", "italic": "i", "underline": "u", "strike": "strike"}
        if key in toggles and type(setting) is bool:
            attr(ensure(properties, toggles[key]), "val",
                 ("single" if setting else "none") if key == "underline" else ("1" if setting else "0"))
        elif key == "font" and isinstance(setting, str) and 0 < len(setting) <= 80 and all(
                char.isalnum() or char in " ._()-" for char in setting):
            fonts = ensure(properties, "rFonts")
            for name in ("ascii", "hAnsi"):
                if fonts.hasAttributeNS(WORD, name + "Theme"):
                    fonts.removeAttributeNS(WORD, name + "Theme")
                attr(fonts, name, setting)
        elif key == "size" and type(setting) in (float, int) and 1 <= setting <= 200 and setting * 2 == round(setting * 2):
            attr(ensure(properties, "sz"), "val", str(round(setting * 2)))
        elif key == "color" and isinstance(setting, str) and re.fullmatch(r"#[a-fA-F0-9]{6}", setting):
            ink = ensure(properties, "color")
            for name in ("themeColor", "themeTint", "themeShade"):
                if ink.hasAttributeNS(WORD, name):
                    ink.removeAttributeNS(WORD, name)
            attr(ink, "val", setting[1:])
        else:
            raise ValueError("Unsupported Word formatting.")
    if replacement != original:
        for index, item in enumerate(nodes):
            for child in list(item.childNodes):
                item.removeChild(child)
            if index == 0:
                item.appendChild(main.createTextNode(replacement))
                if replacement != replacement.strip():
                    item.setAttributeNS(XML, "xml:space", "preserve")
    return write_package(data, main)


def write_package(data, main, parts=None):
    parts = dict(parts or {})
    output = BytesIO()
    with ZipFile(BytesIO(data)) as original, ZipFile(output, "w") as updated:
        updated.comment = original.comment
        for entry in original.infolist():
            updated.writestr(entry, main.toxml("utf-8") if entry.filename == MAIN else
                             parts.pop(entry.filename) if entry.filename in parts else original.read(entry))
        for name, content in parts.items():
            updated.writestr(name, content)
    if output.tell() > WORD_LIMIT:
        raise ValueError("The edited Word file exceeds 10 MB.")
    return output.getvalue()


def sync_editable(paragraph):
    """The shared editor can rewrite plain text runs without moving protected anchors."""
    return (text_window(paragraph) is not None and
            not any(tag(node, "sectPr") for node in paragraph.getElementsByTagName("*")))


def text_window(paragraph):
    nodes = [item for item in children(paragraph) if not tag(item, "pPr") and not tag(item, "proofErr")]

    def editable(item):
        return tag(item, "r") and (all(tag(child, "rPr") or tag(child, "t") for child in children(item)) or inline_drawing(item))

    def anchor(item):
        return any(tag(item, name) for name in ("commentRangeStart", "commentRangeEnd", "bookmarkStart", "bookmarkEnd")) or (
            tag(item, "r") and all(tag(child, "rPr") or tag(child, "commentReference") for child in children(item)))

    indexes = [index for index, item in enumerate(nodes) if editable(item)]
    start, end = (indexes[0], indexes[-1] + 1) if indexes else (0, 0)
    if (not indexes and nodes or any(not editable(item) for item in nodes[start:end]) or
            any(not anchor(item) for item in nodes[:start] + nodes[end:])):
        return None
    return nodes[start:end], nodes[:start], nodes[end:]


def inline_drawing(run):
    content = [node for node in children(run) if not tag(node, "rPr")]
    return (len(content) == 1 and tag(content[0], "drawing") and
            len(content[0].getElementsByTagNameNS(DRAWING, "inline")) == 1 and
            len(content[0].getElementsByTagNameNS(GRAPHIC, "blip")) == 1)


def synchronize_word(data, batch):
    if sha256(data).hexdigest() != batch.get("fingerprint"):
        raise ValueError("The Word source changed. Reopen the document before applying these edits.")
    parts, xml, _, _ = word_parts(data)
    check_editable(xml)
    main = minidom.parseString(parts[MAIN])
    paragraphs = list(main.getElementsByTagNameNS(WORD, "p"))
    body = main.getElementsByTagNameNS(WORD, "body")[0]
    groups, edits, tables = batch.get("groups"), batch.get("edits"), batch.get("tables", [])
    if not all(isinstance(items, list) and all(isinstance(item, dict) for item in items) for items in (groups, edits, tables)) or (
            len(groups) + len(edits) + len(tables) > 10000):
        raise ValueError("Invalid Word changes.")
    if not groups and not edits and not tables:
        return data

    def mapped(index):
        if type(index) is not int or not 0 <= index < len(paragraphs):
            raise ValueError("The Word paragraph mapping is no longer valid.")
        item = paragraphs[index]
        path = item.parentNode
        while path is not body:
            if not any(tag(path, name) for name in ("tbl", "tr", "tc")):
                raise ValueError("This Word paragraph is protected.")
            path = path.parentNode
        if not sync_editable(item):
            raise ValueError("This Word paragraph contains protected content.")
        return item

    def ensure(parent, name, first=False):
        existing = next((node for node in children(parent) if tag(node, name)), None)
        if existing is not None:
            return existing
        name = (parent.prefix + ":" if parent.prefix else "") + name
        node = main.createElementNS(WORD, name)
        if first:
            parent.insertBefore(node, parent.firstChild)
        else:
            parent.appendChild(node)
        return node

    def attribute(node, name, setting):
        prefix = node.prefix or "w"
        if not node.prefix:
            node.setAttribute("xmlns:w", WORD)
        node.setAttributeNS(WORD, prefix + ":" + name, str(setting))

    def plain(value):
        return isinstance(value, str) and all(ord(char) >= 32 and not 0xD800 <= ord(char) <= 0xDFFF and
                                             ord(char) not in (0xFFFE, 0xFFFF) for char in value)

    def update_run(region, scope):
        text = region.get("text")
        if not plain(text):
            raise ValueError("Unsupported characters in Word text.")
        original = None
        if region.get("run") is not None:
            source, index = region.get("origin"), region["run"]
            if type(source) is not int or source not in scope or type(index) is not int:
                raise ValueError("This Word text moved outside its editable range.")
            anchored = mapped(source)
            nodes = list(children(anchored))
            if (not 0 <= index < len(nodes) or nodes[index] not in text_window(anchored)[0] or
                    any(not (tag(child, "rPr") or tag(child, "t")) for child in children(nodes[index]))):
                raise ValueError("The Word text mapping is no longer valid.")
            original = nodes[index]
        node = original.cloneNode(True) if original is not None else main.createElementNS(WORD, "w:r")
        if original is None and not main.documentElement.hasAttribute("xmlns:w"):
            node.setAttribute("xmlns:w", WORD)
        props = region.get("format", {})
        if not isinstance(props, dict) or props.keys() - {"bold", "italic", "underline", "strike", "font", "size", "color", "vertical", "shade"}:
            raise ValueError("Unsupported Word formatting.")
        if props:
            properties = ensure(node, "rPr", True)
            toggles = {"bold": "b", "italic": "i", "underline": "u", "strike": "strike"}
            for key, val in props.items():
                if key in toggles and type(val) is bool:
                    attr = ("single" if val else "none") if key == "underline" else ("1" if val else "0")
                    attribute(ensure(properties, toggles[key]), "val", attr)
                elif key == "font" and isinstance(val, str) and 0 < len(val) <= 80 and all(c.isalnum() or c in " ._()-" for c in val):
                    fonts = ensure(properties, "rFonts")
                    for font in ("ascii", "hAnsi"):
                        if fonts.hasAttributeNS(WORD, font + "Theme"):
                            fonts.removeAttributeNS(WORD, font + "Theme")
                        attribute(fonts, font, val)
                elif key == "size" and type(val) in (int, float) and 1 <= val <= 200 and val * 2 == round(val * 2):
                    attribute(ensure(properties, "sz"), "val", round(val * 2))
                elif key in ("color", "shade") and isinstance(val, str) and re.fullmatch(r"#[0-9A-Fa-f]{6}", val):
                    ink = ensure(properties, "color" if key == "color" else "shd")
                    for theme in ("themeColor", "themeTint", "themeShade", "themeFill", "themeFillTint", "themeFillShade"):
                        if ink.hasAttributeNS(WORD, theme):
                            ink.removeAttributeNS(WORD, theme)
                    attribute(ink, "val" if key == "color" else "fill", val[1:])
                elif key == "vertical" and val in ("baseline", "superscript", "subscript"):
                    attribute(ensure(properties, "vertAlign"), "val", val)
                else:
                    raise ValueError("Unsupported Word formatting.")
        old = [item for item in children(node) if tag(item, "t")]
        if original is None or text != "".join(map(value, old)):
            for item in old:
                node.removeChild(item)
            target = ensure(node, "t")
            target.appendChild(main.createTextNode(text))
            if text != text.strip():
                target.setAttributeNS(XML, "xml:space", "preserve")
        return node

    styles = {node.get(W + "styleId") for node in xml["word/styles.xml"].findall(W + "style")}
    media = {}
    relationship_part = "word/_rels/document.xml.rels"
    relationships = minidom.parseString(parts.get(relationship_part, f'<Relationships xmlns="{REL}"/>'))
    types = minidom.parseString(parts["[Content_Types].xml"])
    drawing_ids = {int(item.getAttribute("id")) for item in main.getElementsByTagNameNS(DRAWING, "docPr")
                   if item.getAttribute("id").isdigit()}

    def update_picture(region, scope):
        src, width = region.get("image"), region.get("width")
        alt = region.get("alt", "")
        if not plain(alt) or len(alt) > 300 or width is not None and (
                type(width) not in (float, int) or not 8 <= width <= 1200):
            raise ValueError("Unsupported Word image properties.")
        if src is None:
            origin, index = region.get("origin"), region.get("run")
            if type(origin) is not int or origin not in scope or type(index) is not int:
                raise ValueError("This Word picture moved outside its editable range.")
            runs = list(children(mapped(origin)))
            if not 0 <= index < len(runs) or not inline_drawing(runs[index]):
                raise ValueError("This Word picture cannot be resized safely.")
            node = runs[index].cloneNode(True)
            if width is not None:
                extent = node.getElementsByTagNameNS(DRAWING, "extent")[0]
                cx, cy = int(extent.getAttribute("cx")), int(extent.getAttribute("cy"))
                if cx <= 0 or cy <= 0:
                    raise ValueError("The Word picture has no usable size.")
                for item in [extent, *node.getElementsByTagNameNS(GRAPHIC, "ext")]:
                    if item.hasAttribute("cx") and item.hasAttribute("cy"):
                        item.setAttribute("cx", str(round(width * 12700)))
                        item.setAttribute("cy", str(round(width * 12700 * cy / cx)))
            for item in node.getElementsByTagNameNS(DRAWING, "docPr"):
                if item.getAttribute("descr") != alt:
                    item.setAttribute("descr", alt)
            return node
        raw, kind, px, py = decode_raster(src, 5 * 1024 * 1024)
        extension = "png" if kind == "png" else "jpeg"
        digest = sha256(raw).hexdigest()
        path = f"word/media/mdflow-{digest}.{extension}"
        if path in parts and parts[path] != raw:
            raise ValueError("The Word package already uses this image name.")
        name = "rIdMdFlow" + digest
        existing = next((item for item in children(relationships.documentElement) if item.getAttribute("Id") == name), None)
        if existing is not None and (existing.getAttribute("Target") != path.removeprefix("word/") or
                                     existing.getAttribute("Type") != OFFICE_REL + "image" or existing.hasAttribute("TargetMode")):
            raise ValueError("The Word package already uses this image relationship.")
        if existing is None:
            element = relationships.createElementNS(REL, "Relationship")
            element.setAttribute("Id", name)
            element.setAttribute("Type", OFFICE_REL + "image")
            element.setAttribute("Target", path.removeprefix("word/"))
            relationships.documentElement.appendChild(element)
        if not any(item.getAttribute("Extension").lower() == extension for item in children(types.documentElement)):
            element = types.createElementNS(TYPES, "Default")
            element.setAttribute("Extension", extension)
            element.setAttribute("ContentType", "image/" + extension)
            types.documentElement.insertBefore(element, types.documentElement.firstChild)
        media[path] = raw
        picture_id = max(drawing_ids, default=0) + 1
        drawing_ids.add(picture_id)
        width = width or min(360, max(8, px * .75))
        cx, cy = round(width * 12700), round(width * 12700 * py / px)
        part = f'''<w:r xmlns:w="{WORD}" xmlns:wp="{DRAWING}" xmlns:a="{GRAPHIC}" xmlns:r="{OFFICE_REL[:-1]}"
            xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><w:drawing><wp:inline>
            <wp:extent cx="{cx}" cy="{cy}"/><wp:docPr id="{picture_id}" name="Picture" descr="{escape(alt, quote=True)}"/>
            <a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic>
            <pic:nvPicPr><pic:cNvPr id="0" name="Picture"/><pic:cNvPicPr/></pic:nvPicPr>
            <pic:blipFill><a:blip r:embed="{name}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>
            <pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="{cx}" cy="{cy}"/></a:xfrm>
            <a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic>
            </a:graphicData></a:graphic></wp:inline></w:drawing></w:r>'''
        return main.importNode(minidom.parseString(part).documentElement, True)

    def update_paragraph(change, scope):
        source = change.get("id")
        if source is not None and (type(source) is not int or source not in scope):
            raise ValueError("A Word paragraph moved outside its editable range.")
        node = mapped(source).cloneNode(True) if source is not None else main.createElementNS(WORD, "w:p")
        if source is None and not main.documentElement.hasAttribute("xmlns:w"):
            node.setAttribute("xmlns:w", WORD)
        runs = change.get("runs")
        if not isinstance(runs, list) or len(runs) > 12000 or any(not isinstance(run, dict) for run in runs):
            raise ValueError("Invalid Word paragraph changes.")
        window, leading, trailing = text_window(node)
        for item in [*window, *(item for item in children(node) if tag(item, "proofErr"))]:
            node.removeChild(item)
        props = change.get("properties", {})
        if not isinstance(props, dict) or props.keys() - {"align", "spacing", "indent", "heading"}:
            raise ValueError("Unsupported paragraph formatting.")
        if props:
            ppr = ensure(node, "pPr", True)
            for key, val in props.items():
                if key == "align" and val in ("left", "right", "center", "justify"):
                    attribute(ensure(ppr, "jc"), "val", "both" if val == "justify" else val)
                elif key == "spacing" and val in ("100", "115", "150", "200"):
                    spacing = ensure(ppr, "spacing")
                    attribute(spacing, "line", int(val) * 240 // 100)
                    attribute(spacing, "lineRule", "auto")
                elif key == "indent" and val in ("0", "360", "720", "1080"):
                    attribute(ensure(ppr, "ind"), "left", val)
                elif key == "heading" and type(val) is int and 0 <= val <= 6:
                    style = next((item for item in children(ppr) if tag(item, "pStyle")), None)
                    if style is not None:
                        ppr.removeChild(style)
                    if val and f"Heading{val}" in styles:
                        attribute(ensure(ppr, "pStyle", True), "val", f"Heading{val}")
                    attribute(ensure(ppr, "outlineLvl"), "val", val - 1 if val else 9)
                else:
                    raise ValueError("Unsupported paragraph formatting.")
        if not runs and (leading or trailing):
            runs = [{"text": ""}]
        for run in runs:
            item = update_picture(run, scope) if run.get("kind") == "image" else update_run(run, scope)
            node.insertBefore(item, trailing[0]) if trailing else node.appendChild(item)
        return node

    used = set()
    replacements = []
    for change in edits:
        index = change.get("id")
        original = mapped(index)
        if index in used:
            raise ValueError("Duplicate Word paragraph change.")
        used.add(index)
        replacements.append((original.parentNode, [original], [update_paragraph(change, {index})]))
    for group in groups:
        ids, blocks = group.get("ids"), group.get("paragraphs")
        if not isinstance(ids, list) or not ids or not isinstance(blocks, list) or len(blocks) > 10000 or (
                any(not isinstance(block, dict) for block in blocks)):
            raise ValueError("Invalid Word section changes.")
        originals = [mapped(index) for index in ids]
        siblings = list(children(body))
        if any(item.parentNode is not body for item in originals):
            raise ValueError("Only body paragraphs can be split or joined.")
        if any(any(text_window(item)[1:]) for item in originals):
            raise ValueError("Comments and bookmarks prevent splitting these Word paragraphs.")
        offset = siblings.index(originals[0])
        if originals != siblings[offset:offset + len(originals)] or len(set(ids)) != len(ids) or used.intersection(ids):
            raise ValueError("This edit crosses a protected Word boundary.")
        used.update(ids)
        replacements.append((body, originals,
                             [mapped(block["id"]).cloneNode(True) if block.get("keep") is True and
                              type(block.get("id")) is int and block["id"] in ids else update_paragraph(block, set(ids))
                              for block in blocks]))
    all_tables = list(main.getElementsByTagNameNS(WORD, "tbl"))
    used_tables = set()
    paragraph_ids = {id(node): index for index, node in enumerate(paragraphs)}
    for change in tables:
        index, rows = change.get("index"), change.get("rows")
        if type(index) is not int or not 0 <= index < len(all_tables) or index in used_tables:
            raise ValueError("The Word table mapping is no longer valid.")
        used_tables.add(index)
        original = all_tables[index]
        if original.parentNode is not body:
            raise ValueError("Nested Word tables keep their original structure.")
        source_rows = [row for row in children(original) if tag(row, "tr")]
        source_cells = [[cell for cell in children(row) if tag(cell, "tc")] for row in source_rows]
        if not source_cells or not source_cells[0] or any(len(cells) != len(source_cells[0]) for cells in source_cells):
            raise ValueError("This Word table has a complex grid.")
        cell_indices = {}
        for row, cells in zip(source_rows, source_cells):
            if any(not any(tag(node, name) for name in ("tc", "trPr")) for node in children(row)) or any(
                    tag(node, "gridBefore") or tag(node, "gridAfter") for node in row.getElementsByTagName("*")):
                raise ValueError("This Word table has a protected row.")
            for cell in cells:
                if any(not (tag(node, "tcPr") or tag(node, "p") and sync_editable(node) and
                            not any(text_window(node)[1:])) for node in children(cell)) or any(
                        any(tag(node, name) for name in ("vMerge", "hMerge", "gridSpan")) for node in cell.getElementsByTagName("*")):
                    raise ValueError("This Word table has merged or protected cells.")
                cell_indices[id(cell)] = {paragraph_ids[id(p)] for p in children(cell) if tag(p, "p")}
        if not isinstance(rows, list) or not 1 <= len(rows) <= 500 or any(not isinstance(row, dict) for row in rows):
            raise ValueError("Invalid Word table rows.")
        first = rows[0].get("cells")
        if not isinstance(first, list) or not 1 <= len(first) <= 64:
            raise ValueError("Invalid Word table columns.")
        width = len(first)
        replacement = original.cloneNode(False)
        original_grid = next((item for item in children(original) if tag(item, "tblGrid")), None)
        saved_cols = list(children(original_grid)) if original_grid is not None else []
        for node in children(original):
            if tag(node, "tblPr"):
                replacement.appendChild(node.cloneNode(True))
            elif not tag(node, "tblGrid") and not tag(node, "tr"):
                raise ValueError("This Word table contains a protected structure.")
        grid = ensure(replacement, "tblGrid")
        for col, item in enumerate(first):
            if not isinstance(item, dict):
                raise ValueError("Invalid Word table cells.")
            grid_col = main.createElementNS(WORD, (grid.prefix + ":" if grid.prefix else "") + "gridCol")
            old = item.get("column")
            twips = item.get("width")
            if twips is not None and (type(twips) is not int or not 1 <= twips <= 4000):
                raise ValueError("Invalid Word column width.")
            measure = twips * 15 if twips is not None else (
                saved_cols[old].getAttributeNS(WORD, "w") if type(old) is int and 0 <= old < len(saved_cols) else 1440)
            attribute(grid_col, "w", measure)
            grid.appendChild(grid_col)
        consumed = set()
        for row in rows:
            cells, row_index = row.get("cells"), row.get("index")
            if not isinstance(cells, list) or len(cells) != width or any(not isinstance(cell, dict) for cell in cells):
                raise ValueError("Invalid Word table cells.")
            if row_index is not None and (type(row_index) is not int or not 0 <= row_index < len(source_rows)):
                raise ValueError("Invalid Word table row mapping.")
            source_row = source_rows[row_index] if row_index is not None else None
            tr = source_row.cloneNode(False) if source_row is not None else main.createElementNS(
                WORD, (replacement.prefix + ":" if replacement.prefix else "") + "tr")
            props = next((item for item in children(source_row) if tag(item, "trPr")), None) if source_row is not None else None
            if props is not None:
                tr.appendChild(props.cloneNode(True))
            for cell in cells:
                y, x = cell.get("row"), cell.get("column")
                source_cell = None
                if y is not None or x is not None:
                    if type(y) is not int or type(x) is not int or not 0 <= y < len(source_cells) or not 0 <= x < len(source_cells[y]):
                        raise ValueError("Invalid Word cell mapping.")
                    if (y, x) in consumed:
                        raise ValueError("A native Word cell can only be used once.")
                    consumed.add((y, x))
                    source_cell = source_cells[y][x]
                tc = source_cell.cloneNode(False) if source_cell is not None else main.createElementNS(
                    WORD, (tr.prefix + ":" if tr.prefix else "") + "tc")
                tcpr = next((item for item in children(source_cell) if tag(item, "tcPr")), None) if source_cell is not None else None
                if tcpr is not None:
                    tc.appendChild(tcpr.cloneNode(True))
                if cell.get("width") is not None:
                    twips = cell["width"]
                    if type(twips) is not int or not 1 <= twips <= 4000:
                        raise ValueError("Invalid Word column width.")
                    measure = ensure(ensure(tc, "tcPr", True), "tcW")
                    attribute(measure, "type", "dxa")
                    attribute(measure, "w", twips * 15)
                content = cell.get("paragraphs")
                if not isinstance(content, list) or not content or any(not isinstance(item, dict) for item in content):
                    raise ValueError("A Word table cell needs a paragraph.")
                scope = cell_indices.get(id(source_cell), set())
                if used.intersection(scope):
                    raise ValueError("Repeated Word table changes.")
                for item in content:
                    p = item.get("id")
                    if item.get("keep") is True and type(p) is int and p in scope:
                        tc.appendChild(mapped(p).cloneNode(True))
                    else:
                        tc.appendChild(update_paragraph(item, scope))
                tr.appendChild(tc)
            replacement.appendChild(tr)
        replacements.append((body, [original], [replacement]))
    for parent, before, after in replacements:
        for node in after:
            parent.insertBefore(node, before[0])
        for node in before:
            parent.removeChild(node)
    if media:
        media[relationship_part] = relationships.toxml("utf-8")
        media["[Content_Types].xml"] = types.toxml("utf-8")
    return write_package(data, main, media)
