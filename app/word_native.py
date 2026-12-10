"""Project validated WordprocessingML into a bounded editor view."""

import base64
from hashlib import sha256
import posixpath
import re

from template_studio import IMAGE, REL, W, word_parts
from word_conversion import OFFICE_REL
from word_page_edit import word_edit_restriction


A = "{http://schemas.openxmlformats.org/drawingml/2006/main}"
WP = "{http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing}"
R = "{" + OFFICE_REL[:-1] + "}"
ALIGN = {"left": "left", "start": "left", "right": "right", "end": "right", "center": "center",
         "both": "justify", "distribute": "justify"}
HIGHLIGHT = {"yellow": "FFFF00", "green": "00FF00", "cyan": "00FFFF", "magenta": "FF00FF",
             "blue": "0000FF", "red": "FF0000", "darkBlue": "000080", "darkCyan": "008080",
             "darkGreen": "008000", "darkMagenta": "800080", "darkRed": "800000", "darkYellow": "808000",
             "darkGray": "808080", "lightGray": "C0C0C0", "black": "000000", "white": "FFFFFF"}


def prop(element, tag, attribute="val"):
    child = element.find(W + tag) if element is not None else None
    return child.get(W + attribute) if child is not None else None


def number(value, factor=1, low=0, high=4000):
    if value is not None and re.fullmatch(r"-?\d{1,9}", value):
        result = int(value) / factor
        if low <= result <= high:
            return result
    return None


def color(value):
    return "#" + value if value and re.fullmatch(r"[0-9a-fA-F]{6}", value) else None


def on(node):
    return node is not None and node.get(W + "val") not in ("0", "false", "off", "none")


def present(values):
    return {key: value for key, value in values.items() if value is not None}


def box(node, tag):
    item = node.find(W + tag) if node is not None else None
    if item is None:
        return {}
    return present({side: number(prop(item, side, "w"), 20) for side in ("top", "right", "bottom", "left")})


def borders(node, tag):
    item = node.find(W + tag) if node is not None else None
    if item is None:
        return {}
    result = {}
    for side in ("top", "right", "bottom", "left", "insideH", "insideV"):
        edge = item.find(W + side)
        if edge is not None:
            kind = edge.get(W + "val")
            result[side] = {"style": {"nil": "none", "none": "none", "double": "double", "dashed": "dashed",
                                      "dotted": "dotted"}.get(kind, "solid"),
                            "size": number(edge.get(W + "sz"), 8, 0, 12) or 0.5,
                            "color": color(edge.get(W + "color")) or "#000000"}
    return result


def project_docx(data):
    parts, xml, _, _ = word_parts(data)
    document = xml["word/document.xml"]
    body = document.find(W + "body")
    if body is None:
        raise ValueError("The Word document has no body.")
    styles = xml["word/styles.xml"]
    theme = xml.get("word/theme/theme1.xml")
    fonts = {}
    if theme is not None:
        for name in ("major", "minor"):
            latin = theme.find(".//" + A + name + "Font/" + A + "latin")
            if latin is not None:
                fonts[name + "HAnsi"] = fonts[name + "Ascii"] = latin.get("typeface")
    style_map = {style.get(W + "styleId"): style for style in styles.findall(W + "style")}
    default_style = next((s.get(W + "styleId") for s in style_map.values()
                          if s.get(W + "type") == "paragraph" and s.get(W + "default") in ("1", "true")), None)
    defaults = styles.find(W + "docDefaults")
    catalog = xml.get("word/_rels/document.xml.rels")
    relationships = {rel.get("Id"): posixpath.normpath(posixpath.join("word", rel.get("Target", "")))
                     for rel in catalog if rel.tag == REL + "Relationship" and rel.get("TargetMode", "").lower() != "external"} if catalog is not None else {}
    positions = {id(p): index for index, p in enumerate(document.iter(W + "p"))}
    table_positions = {id(table): index for index, table in enumerate(document.iter(W + "tbl"))}
    anchors = set()
    for parent in document.iter():
        if parent.tag not in {W + "body", W + "tc"}:
            continue
        for paragraph_node in parent.findall(W + "p"):
            nodes = [item for item in paragraph_node if item.tag not in {W + "pPr", W + "proofErr"}]
            plain = [item.tag == W + "r" and (all(child.tag in {W + "rPr", W + "t"} for child in item) or
                     len([child for child in item if child.tag != W + "rPr"]) == 1 and
                     item.find(W + "drawing/" + WP + "inline/" + WP + "extent") is not None) for item in nodes]
            if any(plain):
                start, end = plain.index(True), len(plain) - plain[::-1].index(True)
                boundary = nodes[:start] + nodes[end:]
            else:
                start, end, boundary = 0, 0, nodes
            valid_boundary = (not nodes or any(plain)) and all(
                node.tag in {W + name for name in ("commentRangeStart", "commentRangeEnd", "bookmarkStart", "bookmarkEnd")} or
                node.tag == W + "r" and all(child.tag in {W + "rPr", W + "commentReference"} for child in node)
                for node in boundary)
            if valid_boundary and all(plain[start:end]) and paragraph_node.find(W + "pPr/" + W + "sectPr") is None:
                anchors.add(id(paragraph_node))
    numbering = xml.get("word/numbering.xml")
    abstracts, instances, counters = {}, {}, {}
    if numbering is not None:
        abstracts = {node.get(W + "abstractNumId"): {level.get(W + "ilvl"): level for level in node.findall(W + "lvl")}
                     for node in numbering.findall(W + "abstractNum")}
        instances = {node.get(W + "numId"): node for node in numbering.findall(W + "num")}
    restriction = word_edit_restriction(xml)
    assets = {}

    def chain(name):
        result, seen = [], set()
        while name in style_map and name not in seen and len(result) < 24:
            seen.add(name)
            result.append(style_map[name])
            name = prop(style_map[name], "basedOn")
        return reversed(result)

    def run_style(target, node):
        if node is None:
            return
        font = (prop(node, "rFonts", "ascii") or prop(node, "rFonts", "hAnsi")
                or fonts.get(prop(node, "rFonts", "asciiTheme") or prop(node, "rFonts", "hAnsiTheme")))
        target.update(present({"font": font, "size": number(prop(node, "sz"), 2, 1, 200),
                               "color": color(prop(node, "color")), "shade": color(prop(node, "shd", "fill"))}))
        if prop(node, "highlight"):
            target["shade"] = color(HIGHLIGHT.get(prop(node, "highlight")))
        for key, name in (("bold", "b"), ("italic", "i"), ("underline", "u"), ("strike", "strike")):
            setting = node.find(W + name)
            if setting is not None:
                target[key] = on(setting)
        if prop(node, "vertAlign") in ("subscript", "superscript"):
            target["vertical"] = prop(node, "vertAlign")

    def paragraph_style(target, node):
        if node is None:
            return
        target.update(present({"align": ALIGN.get(prop(node, "jc")),
                               "before": number(prop(node, "spacing", "before"), 20),
                               "after": number(prop(node, "spacing", "after"), 20),
                               "left": number(prop(node, "ind", "left") or prop(node, "ind", "start"), 20, -600),
                               "right": number(prop(node, "ind", "right") or prop(node, "ind", "end"), 20, -600),
                               "first": number(prop(node, "ind", "firstLine"), 20, -600),
                               "level": number(prop(node, "outlineLvl"), 1, 0, 8)}))
        hanging = number(prop(node, "ind", "hanging"), 20)
        if hanging is not None:
            target["first"] = -hanging
        line = prop(node, "spacing", "line")
        if line:
            exact = prop(node, "spacing", "lineRule") in ("exact", "atLeast")
            height = number(line, 20 if exact else 240, 0.5, 300 if exact else 10)
            if height is not None:
                target["linePt" if exact else "line"] = height
                target.pop("line" if exact else "linePt", None)
        for key, tag in (("breakBefore", "pageBreakBefore"), ("keepNext", "keepNext"), ("keepLines", "keepLines")):
            option = node.find(W + tag)
            if option is not None:
                target[key] = on(option)

    def list_label(styles, name):
        identifier, index = None, None
        for props in styles:
            entry = props.find(W + "numPr") if props is not None else None
            identifier = prop(entry, "numId") or identifier
            index = prop(entry, "ilvl") or index
        instance = instances.get(identifier)
        if instance is None:
            return None
        levels = abstracts.get(prop(instance, "abstractNumId"), {})
        index = index if index is not None else next((i for i, level in levels.items() if prop(level, "pStyle") == name), "0")
        current = levels.get(index)
        if current is None or index not in "0123456789" or len(index) != 1:
            return None
        limit = int(index)
        override = next((node for node in instance.findall(W + "lvlOverride") if node.get(W + "ilvl") == index), None)
        if override is not None and override.find(W + "lvl") is not None:
            current = override.find(W + "lvl")
        pattern, kind = prop(current, "lvlText"), prop(current, "numFmt")
        if kind == "bullet":
            return pattern if pattern and pattern.isascii() else "•"
        if kind not in ("decimal", "decimalZero") or not pattern:
            return None
        counts = counters.setdefault(identifier, {})
        for deeper in tuple(counts):
            if deeper > limit:
                del counts[deeper]
        start = number(prop(override, "startOverride") or prop(current, "start"), high=1_000_000)
        counts[limit] = counts.get(limit, int(start if start is not None else 1) - 1) + 1
        def counter(match):
            level = int(match[1]) - 1
            value = counts.get(level, int(number(prop(levels.get(str(level)), "start")) or 1))
            return str(value).zfill(2 if prop(levels.get(str(level)), "numFmt") == "decimalZero" else 1)
        return re.sub(r"%([1-9])", counter, pattern[:100])

    def picture(item):
        blip = item.find(".//" + A + "blip")
        frame = item.find(WP + "inline")
        floating = frame is None
        if floating:
            frame = item.find(WP + "anchor")
        path = relationships.get(blip.get(R + "embed")) if blip is not None else None
        if path not in parts or not IMAGE.fullmatch(path or "") or frame is None:
            return {"kind": "opaque", "label": "Word drawing"}
        raw = parts[path]
        is_png = path.lower().endswith(".png")
        if not raw.startswith(b"\x89PNG\r\n\x1a\n" if is_png else b"\xff\xd8") or len(raw) > 5 * 1024 * 1024:
            return {"kind": "opaque", "label": "Word drawing"}
        asset = str(len(assets))
        existing = next((key for key, (name, _) in assets.items() if name == path), None)
        if existing is None:
            mime = "png" if is_png else "jpeg"
            assets[asset] = (path, "data:image/" + mime + ";base64," + base64.b64encode(raw).decode("ascii"))
        else:
            asset = existing
        extent = frame.find(WP + "extent")
        description = frame.find(WP + "docPr")
        alignment = frame.findtext(WP + "positionH/" + WP + "align")
        return {"kind": "image", "asset": asset, "width": number(extent.get("cx"), 12700) if extent is not None else None,
                "height": number(extent.get("cy"), 12700) if extent is not None else None,
                "alt": description.get("descr", "")[:300] if description is not None else "",
                "wrap": alignment if floating and alignment in ("left", "right") and
                any(frame.find(WP + wrap) is not None for wrap in ("wrapSquare", "wrapTight")) else None,
                "floating": floating}

    def paragraph(p, allow_edit=True):
        properties = p.find(W + "pPr")
        name = prop(properties, "pStyle") or default_style
        layout, base, runs = {}, {}, []
        numbering_styles = []
        if defaults is not None:
            paragraph_style(layout, defaults.find(W + "pPrDefault/" + W + "pPr"))
            run_style(base, defaults.find(W + "rPrDefault/" + W + "rPr"))
        for style in chain(name):
            style_properties = style.find(W + "pPr")
            numbering_styles.append(style_properties)
            paragraph_style(layout, style_properties)
            run_style(base, style.find(W + "rPr"))
        paragraph_style(layout, properties)
        if "level" not in layout and re.fullmatch(r"Heading[1-9]", name or ""):
            layout["level"] = int(name[-1]) - 1
        editable = allow_edit and not restriction and not any(p.find(".//" + W + tag) is not None
                                                       for tag in ("fldChar", "fldSimple", "ins", "del", "moveTo", "moveFrom"))
        for index, node in enumerate(p):
            if node.tag in (W + "pPr", W + "proofErr", W + "bookmarkStart", W + "bookmarkEnd",
                            W + "commentRangeStart", W + "commentRangeEnd"):
                continue
            if node.tag != W + "r":
                content = "".join(t.text or "" for t in node.iter(W + "t"))
                runs.append({"kind": "opaque", "label": content or "Word content"})
                continue
            style = dict(base)
            direct = node.find(W + "rPr")
            for character in chain(prop(direct, "rStyle")):
                run_style(style, character.find(W + "rPr"))
            run_style(style, direct)
            children = [child for child in node if child.tag != W + "rPr"]
            if children and all(child.tag == W + "t" for child in children):
                runs.append({"kind": "text", "text": "".join(child.text or "" for child in children),
                             "style": style, "run": index if editable else None})
                continue
            for child in children:
                if child.tag == W + "t":
                    runs.append({"kind": "text", "text": child.text or "", "style": style})
                elif child.tag == W + "drawing":
                    image = picture(child)
                    if editable and len(children) == 1 and image["kind"] == "image" and not image["floating"]:
                        image["run"] = index
                    runs.append(image)
                elif child.tag == W + "br":
                    runs.append({"kind": "break", "page": child.get(W + "type") == "page"})
                elif child.tag == W + "tab":
                    runs.append({"kind": "text", "text": "\t", "style": style})
                elif child.tag not in (W + "lastRenderedPageBreak", W + "commentReference"):
                    runs.append({"kind": "opaque", "label": "Word content"})
        label = list_label([*numbering_styles, properties], name) if allow_edit else None
        return {"kind": "paragraph", "index": positions.get(id(p)), "style": layout, "runs": runs,
                "editable": editable and id(p) in anchors,
                "anchored": any(node.tag in {W + name for name in ("commentRangeStart", "commentRangeEnd", "bookmarkStart", "bookmarkEnd")} or
                                node.find(W + "commentReference") is not None for node in p),
                "label": label, "labelStyle": base}

    def table(element, depth):
        direct = element.find(W + "tblPr")
        groups = [style.find(W + "tblPr") for style in chain(prop(direct, "tblStyle"))] + [direct]
        border, margins, formatting = {}, {}, {}
        for group in groups:
            border.update(borders(group, "tblBorders"))
            margins.update(box(group, "tblCellMar"))
            width = prop(group, "tblW", "w")
            width_type = prop(group, "tblW", "type")
            formatting.update(present({"width": number(width, 20) if width_type == "dxa" else None,
                                       "percent": number(width, 50, 0, 100) if width_type == "pct" else None,
                                       "align": ALIGN.get(prop(group, "jc")),
                                       "indent": number(prop(group, "tblInd", "w"), 20, -600),
                                       "shade": color(prop(group, "shd", "fill"))}))
        widths = [number(col.get(W + "w"), 20) for col in element.findall(W + "tblGrid/" + W + "gridCol")]
        rows, merges = [], {}
        for row in element.findall(W + "tr"):
            row_props = row.find(W + "trPr")
            cells, next_merges, col = [], {}, 0
            for cell in row.findall(W + "tc"):
                props = cell.find(W + "tcPr")
                span = int(number(prop(props, "gridSpan"), 1, 1, 64) or 1)
                vertical = props.find(W + "vMerge") if props is not None else None
                if vertical is not None and vertical.get(W + "val") != "restart" and col in merges:
                    merges[col]["rowspan"] += 1
                    next_merges[col] = merges[col]
                else:
                    item = {"blocks": blocks(cell, depth + 1), "span": span, "rowspan": 1,
                            "style": present({"shade": color(prop(props, "shd", "fill")),
                                              "width": number(prop(props, "tcW", "w"), 20) if prop(props, "tcW", "type") == "dxa" else None,
                                              "vertical": prop(props, "vAlign")}),
                            "borders": borders(props, "tcBorders"), "margins": box(props, "tcMar")}
                    cells.append(item)
                    if vertical is not None:
                        next_merges[col] = item
                col += span
            rows.append({"cells": cells, "header": on(row_props.find(W + "tblHeader")) if row_props is not None else False,
                         "height": number(prop(row_props, "trHeight"), 20)})
            merges = next_merges
        return {"kind": "table", "index": table_positions[id(element)], "rows": rows, "columns": widths,
                "style": formatting, "margins": margins, "borders": border}

    def blocks(parent, depth):
        return [block(child, depth) for child in parent if child.tag not in (W + "tcPr", W + "sectPr")]

    def block(node, depth=0):
        if node.tag == W + "p":
            return paragraph(node)
        if node.tag == W + "tbl" and depth < 5:
            return table(node, depth)
        return {"kind": "opaque", "label": "Word content"}

    def section(properties, content):
        size = properties.find(W + "pgSz") if properties is not None else None
        margins = properties.find(W + "pgMar") if properties is not None else None
        stories = {}
        for name in ("header", "footer"):
            refs = properties.findall(W + name + "Reference") if properties is not None else []
            ref = next((item for item in refs if item.get(W + "type") == "default"), None)
            root = xml.get(relationships.get(ref.get(R + "id"))) if ref is not None else None
            if root is not None and root.tag == W + ("hdr" if name == "header" else "ftr"):
                stories[name] = [paragraph(p, False) for p in root.findall(W + "p")]
        return {"width": (number(size.get(W + "w"), 20, 72) if size is not None else None) or 612,
                "height": (number(size.get(W + "h"), 20, 72) if size is not None else None) or 792,
                "margins": {side: (measure if (measure := number(margins.get(W + side), 20)
                                              if margins is not None else None) is not None else 72)
                            for side in ("top", "right", "bottom", "left")},
                "blocks": content, **stories}

    sections, pending = [], []
    for item in body:
        if item.tag == W + "sectPr":
            continue
        pending.append(block(item))
        end = item.find(W + "pPr/" + W + "sectPr") if item.tag == W + "p" else None
        if end is not None:
            sections.append(section(end, pending))
            pending = []
    if pending or not sections:
        sections.append(section(body.find(W + "sectPr"), pending))
    return {"version": 1, "fingerprint": sha256(data).hexdigest(), "sections": sections, "restriction": restriction,
            "assets": {key: uri for key, (_, uri) in assets.items()}}
