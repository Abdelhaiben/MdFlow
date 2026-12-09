"""Inspect native templates without opening Word or running TeX."""

import base64
from hashlib import sha256
from io import BytesIO
from pathlib import PurePosixPath
import posixpath
import re
from stat import S_IFMT, S_IFREG
import struct
from xml.dom import minidom
from xml.etree import ElementTree as ET
from zipfile import ZIP_DEFLATED, ZIP_STORED, ZipFile

from export_options import decode_raster
from latex_sources import validate_tree
from template_profiles import A, MARGINS, W, extract_profile, validate_profile
from word_conversion import OFFICE_REL, field_instructions, self_contained_word

WORD_LIMIT = 10 * 1024 * 1024
XML_LIMIT = 12 * 1024 * 1024
DOC_TYPE = "application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"
DOT_TYPE = DOC_TYPE.replace("document.main", "template.main")
CT = "{http://schemas.openxmlformats.org/package/2006/content-types}"
REL = "{http://schemas.openxmlformats.org/package/2006/relationships}"
HEADER = re.compile(r"word/(?:mdword-)?(header|footer)[\w.-]*\.xml")
IMAGE = re.compile(r"word/media/[\w.-]+\.(?:png|jpe?g)", re.I)
WMF = re.compile(r"word/media/[\w.-]+\.wmf", re.I)
PREVIEW_METADATA = re.compile(r"customXml/[\w./-]+|word/comments(?:Extended|Ids)\.xml")
EMBEDDING = re.compile(r"word/embeddings/[\w.-]+\.bin", re.I)
VML = "urn:schemas-microsoft-com:vml"
OFFICE = "urn:schemas-microsoft-com:office:office"
WMF_TEXT_RECORDS = {0x0102, 0x012D, 0x012E, 0x01F0, 0x0201, 0x0209, 0x020B, 0x020C, 0x02FB, 0x0A32}
PAPER = {"w": "width", "h": "height", "orient": "orientation"}
STANDARD_PARTS = {"word/document.xml", "word/styles.xml", "word/settings.xml", "word/numbering.xml",
                  "word/fontTable.xml", "word/webSettings.xml", "word/theme/theme1.xml", "word/footnotes.xml",
                  "word/comments.xml", "word/endnotes.xml", "docProps/app.xml", "docProps/core.xml", "docProps/custom.xml"}
UNSAFE_ELEMENTS = {"altChunk", "object", "control", "dataBinding", "attachedTemplate", "saveThroughXslt",
                   "mailMerge", "updateFields", "subDoc", "movie", "embedRegular", "embedBold", "embedItalic", "embedBoldItalic"}
REFERENCE_PARTS = STANDARD_PARTS - {"docProps/core.xml", "docProps/custom.xml", "docProps/app.xml", "word/webSettings.xml"}
RELATION_TYPES = {"officeDocument", "numbering", "styles", "settings", "fontTable", "theme", "footnotes", "comments",
                  "endnotes", "header", "footer", "image"}
for prefix, namespace in {
    "w": W[1:-1], "r": OFFICE_REL[:-1], "a": A[1:-1],
    "wp": "http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing",
    "m": "http://schemas.openxmlformats.org/officeDocument/2006/math",
    "pic": "http://schemas.openxmlformats.org/drawingml/2006/picture",
}.items():
    ET.register_namespace(prefix, namespace)


def parse_xml(data):
    # Checking the decoded form also catches UTF-16/32 XML declarations.
    if re.search(rb"<!\s*(?:DOCTYPE|ENTITY)", data.replace(b"\x00", b""), re.I):
        raise ValueError("This Word template contains unsupported XML declarations.")
    return ET.fromstring(data)


def word_parts(data):
    if len(data) > WORD_LIMIT:
        raise ValueError("Choose a Word template up to 10 MB.")
    warnings, blockers, parts, xml = [], [], {}, {}
    with ZipFile(BytesIO(data)) as package:
        entries = package.infolist()
        if len(entries) > 4096 or sum(entry.file_size for entry in entries) > 64 * 1024 * 1024:
            raise ValueError("The Word template expands beyond the package limit.")
        seen = set()
        xml_bytes = 0
        for entry in entries:
            name = entry.filename
            if (name.lower() in seen or not name or re.search(r"[\x00-\x20\\:%]", name)
                    or any(segment in {"", ".", ".."} for segment in name.rstrip("/").split("/"))
                    or entry.flag_bits & 1 or entry.compress_type not in {ZIP_DEFLATED, ZIP_STORED}
                    or not entry.is_dir() and S_IFMT(entry.external_attr >> 16) not in {0, S_IFREG}):
                raise ValueError("The Word template contains an unsafe or duplicate package path.")
            seen.add(name.lower())
            if "vbaproject" in name.lower() or "macroenabled" in name.lower():
                raise ValueError("Choose a Word template without macros.")
            if entry.is_dir():
                continue
            if name.endswith((".xml", ".rels")):
                xml_bytes += entry.file_size
                if xml_bytes > XML_LIMIT:
                    raise ValueError("The Word template contains too much XML to inspect.")
                parts[name] = package.read(entry)
                xml[name] = parse_xml(parts[name])
            elif IMAGE.fullmatch(name):
                raw = package.read(entry)
                mime = "png" if name.lower().endswith(".png") else "jpeg"
                try:
                    decode_raster(f"data:image/{mime};base64," + base64.b64encode(raw).decode("ascii"), 5 * 1024 * 1024)
                except ValueError:
                    blockers.append("Some Word image parts use unsupported data.")
                parts[name] = raw
            else:
                blockers.append("An embedded object, font, or unsupported media part requires profile fallback.")
    for name in ("[Content_Types].xml", "_rels/.rels", "word/document.xml", "word/styles.xml"):
        if name not in xml:
            raise ValueError("Choose a valid .docx or .dotx template.")
    types = xml["[Content_Types].xml"]
    overrides, defaults = {}, {}
    if types.tag != CT + "Types":
        raise ValueError("The Word template contains invalid content types.")
    for entry in types:
        kind = entry.get("ContentType", "")
        table = overrides if entry.tag == CT + "Override" else defaults
        key = entry.get("PartName") if table is overrides else entry.get("Extension")
        if entry.tag not in {CT + "Override", CT + "Default"} or not key or key in table:
            raise ValueError("The Word template contains invalid content types.")
        if re.search(r"macroEnabled|vbaProject", kind, re.I):
            raise ValueError("Choose a Word template without macros.")
        table[key] = kind
    if overrides.get("/word/document.xml") not in {DOC_TYPE, DOT_TYPE}:
        raise ValueError("Choose a regular .docx or .dotx template.")
    for name, root in xml.items():
        if name.endswith(".rels"):
            if root.tag != REL + "Relationships":
                raise ValueError("Invalid Word package relationships.")
            if name == "_rels/.rels":
                source = ""
            else:
                path = PurePosixPath(name)
                if path.parent.name != "_rels":
                    raise ValueError("Invalid Word package relationships.")
                source = str(path.parent.parent / path.name[:-5])
                if source not in parts:
                    raise ValueError("A Word relationship has no parent part.")
            relations = set()
            for node in list(root):
                identifier, relation, target = (node.get(key, "") for key in ("Id", "Type", "Target"))
                if node.tag != REL + "Relationship" or not re.fullmatch(r"[\w.-]{1,100}", identifier) or identifier in relations or not target:
                    raise ValueError("Invalid Word package relationships.")
                relations.add(identifier)
                mode = node.get("TargetMode", "Internal")
                if mode == "External":
                    if relation != OFFICE_REL + "hyperlink" or not re.match(r"^(https?://|mailto:)", target, re.I):
                        blockers.append("External content or fields require profile fallback.")
                    elif HEADER.fullmatch(source):
                        blockers.append("External links in headers and footers require profile fallback.")
                    root.remove(node)
                    continue
                if mode != "Internal" or re.search(r"[\x00-\x20\\:%?#]", target) or target.startswith("/"):
                    raise ValueError("The Word template contains an unsafe relationship target.")
                resolved = posixpath.normpath(posixpath.join(posixpath.dirname(source), target))
                if resolved.startswith("../") or resolved.lower() not in seen:
                    raise ValueError("A Word template relationship points outside its package or is missing.")
                relation_name = relation.removeprefix(OFFICE_REL)
                if relation.startswith(OFFICE_REL) and relation_name in {"header", "footer", "image"}:
                    if not (IMAGE.fullmatch(resolved) if relation_name == "image" else
                            (header := HEADER.fullmatch(resolved)) and header[1] == relation_name):
                        blockers.append("A Word relationship target has an unsupported part type.")
                elif not relation.startswith(OFFICE_REL) or relation_name not in RELATION_TYPES:
                    root.remove(node)
                    if not resolved.startswith("docProps/") and resolved != "word/webSettings.xml":
                        blockers.append("An unrecognized native relationship requires profile fallback.")
        elif name.startswith("word/"):
            if any(node.tag.rsplit("}", 1)[-1] in UNSAFE_ELEMENTS for node in root.iter()):
                blockers.append("Active Word features require profile fallback.")
            if any(re.split(r"\s+", code.strip(), maxsplit=1)[0].upper() not in {"PAGE", "NUMPAGES", "SECTION", "SECTIONPAGES"}
                   for code in field_instructions(root)):
                if name != "word/document.xml":
                    blockers.append("Only page and section numbering fields can be preserved in native parts.")
                else:
                    warnings.append("Fields in the example body stay in the original template.")
    for name in parts:
        if name in {"[Content_Types].xml", "_rels/.rels"} or name.endswith(".rels"):
            continue
        if name not in STANDARD_PARTS and not HEADER.fullmatch(name) and not IMAGE.fullmatch(name):
            blockers.append("Unrecognized Word parts require profile fallback.")
        elif IMAGE.fullmatch(name):
            expected = "image/png" if name.lower().endswith(".png") else "image/jpeg"
            if overrides.get("/" + name, defaults.get(PurePosixPath(name).suffix[1:], "")) != expected:
                blockers.append("An image content type does not match its package part.")
        elif name.startswith("word/"):
            expected = "application/vnd.openxmlformats-officedocument."
            actual = overrides.get("/" + name, "")
            if name != "word/document.xml" and (not actual.startswith(expected) or not actual.endswith("+xml")):
                blockers.append("A native part has an unrecognized content type.")
    return parts, xml, list(dict.fromkeys(warnings)), list(dict.fromkeys(blockers))


def attrs(node):
    return {key.rsplit("}", 1)[-1]: value for key, value in node.attrib.items()} if node is not None else {}


def referenced_table_style(document, styles):
    valid = {row.get(W + "styleId") for row in styles.findall(W + "style") if row.get(W + "type") == "table"}
    candidates = [row.get(W + "val", "") for row in document.findall(f".//{W}tblPr/{W}tblStyle")]
    available = [value for value in candidates if value in valid and re.fullmatch(r"[\w.-]{1,100}", value)]
    return next((value for value in available if value not in {"Table", "NormalTable", "TableNormal"}), available[0] if available else None)


def word_design(xml):
    styles = xml["word/styles.xml"]
    by_id = {item.get(W + "styleId"): item for item in styles.findall(W + "style")}

    def style_summary(item):
        result = {name: attrs(item.find(f"{W}{parent}/{W}{name}")) for parent, names in (
            ("rPr", ("rFonts", "sz", "color", "b", "i", "u")),
            ("pPr", ("spacing", "ind", "jc", "numPr")),
            ("tblPr", ("tblStyle", "tblCellMar", "tblBorders", "shd")),
            ("tcPr", ("vAlign", "tcMar")),
        ) for name in names}
        result["cellShading"] = attrs(item.find(f"{W}tcPr/{W}shd"))
        for key in ("b", "i"):
            mark = item.find(f"{W}rPr/{W}{key}")
            result[key] = mark is not None and mark.get(W + "val") not in {"false", "off", "0"}
        for key in ("tblBorders", "tblCellMar", "tcMar", "numPr"):
            parent = "tcPr" if key == "tcMar" else "pPr" if key == "numPr" else "tblPr"
            branch = item.find(f"{W}{parent}/{W}{key}")
            if branch is not None:
                result[key] = {child.tag.rsplit("}", 1)[-1]: attrs(child) for child in branch}
        return {"name": attrs(item.find(W + "name")).get("val", ""), "basedOn": attrs(item.find(W + "basedOn")).get("val", ""),
                **{key: value for key, value in result.items() if value}}

    document = xml["word/document.xml"]
    sections = []
    for section in document.iter(W + "sectPr"):
        page = {PAPER.get(key, key): value for key, value in attrs(section.find(W + "pgSz")).items()}
        sections.append({"page": page, "margins": attrs(section.find(W + "pgMar")),
                         "numbering": attrs(section.find(W + "pgNumType")), "columns": attrs(section.find(W + "cols"))})
    headers = {}
    for path, root in xml.items():
        if HEADER.fullmatch(path):
            headers[path] = {"text": " ".join(node.text for node in root.iter(W + "t") if node.text)[:300],
                             "pageNumbers": any(re.match(r"\s*(PAGE|NUMPAGES)\b", code, re.I) for code in field_instructions(root))}
    theme = xml.get("word/theme/theme1.xml")
    colors, fonts = {}, {}
    if theme is not None:
        scheme = theme.find(f".//{A}clrScheme")
        if scheme is not None:
            colors = {item.tag.rsplit("}", 1)[-1]: item[0].get("lastClr") or item[0].get("val") for item in scheme if len(item)}
        for key in ("majorFont", "minorFont"):
            latin = theme.find(f".//{A}{key}/{A}latin")
            if latin is not None:
                fonts[key] = latin.get("typeface", "")
    numbering = xml.get("word/numbering.xml")
    lists = [] if numbering is None else [
        [{"level": level.get(W + "ilvl"), "format": attrs(level.find(W + "numFmt")).get("val"),
          "label": attrs(level.find(W + "lvlText")).get("val"),
          "indent": attrs(level.find(f"{W}pPr/{W}ind"))} for level in definition.findall(W + "lvl")[:9]]
        for definition in numbering.findall(W + "abstractNum")[:80]
    ]
    table_ids = [key for key, item in by_id.items() if item.get(W + "type") == "table" and key]
    table_style = referenced_table_style(document, styles)
    return {"styles": {key: style_summary(by_id[key]) for key in ("Normal", "Title", "Subtitle", *(f"Heading{i}" for i in range(1, 7))) if key in by_id},
            "tables": {key: style_summary(by_id[key]) for key in table_ids[:80]}, "sampleTableStyle": table_style,
            "lists": lists, "sections": sections[:50], "headers": headers, "themeColors": colors, "themeFonts": fonts}


def analyze_word(data):
    parts, xml, warnings, blockers = word_parts(data)
    profile = extract_profile(data)
    design = word_design(xml)
    headers = [item for key, item in design["headers"].items() if "header" in key]
    footers = [item for key, item in design["headers"].items() if "footer" in key]
    for key, items in (("header", headers), ("footer", footers)):
        text = items[0]["text"] if items else ""
        profile[key] = "".join(char for char in text if char.isprintable())[:100]
    profile["pageNumbers"] = any(item["pageNumbers"] for item in footers)
    if len(design["sections"]) > 1:
        warnings.append("The original keeps every section. A generated document uses the reference page layout for its body.")
    warnings.append("Word body examples, cover pages, and section-specific formatting stay in the original package. Native export inserts the current document body.")
    return {"version": 1, "kind": "word", "sourceFingerprint": sha256(data).hexdigest(),
            "profile": validate_profile(profile), "design": design,
            "capabilities": {"native": not blockers, "profile": True, "branding": any(IMAGE.fullmatch(key) for key in parts)},
            "diagnostics": warnings + blockers}


def static_wmf(data):
    # Legacy Equation Editor previews are placeable WMFs. Keep text drawing
    # records and remove embedded application comments before Word opens them.
    if (len(data) < 46 or data[:4] != b"\xd7\xcd\xc6\x9a" or struct.unpack_from("<H", data, 24)[0] != 9
            or 22 + 2 * struct.unpack_from("<I", data, 28)[0] != len(data)):
        raise ValueError("A saved Word picture has an unsupported format.")
    end = 40
    saved = []
    maximum = 3
    for _ in range(10000):
        if end + 6 > len(data):
            break
        start = end
        words, opcode = struct.unpack_from("<IH", data, start)
        end = start + 2 * words
        if words < 3 or end > len(data):
            break
        if opcode == 0 and words == 3 and end == len(data):
            saved.append(data[start:end])
            result = bytearray(data[:40] + b"".join(saved))
            struct.pack_into("<I", result, 28, (len(result) - 22) // 2)
            struct.pack_into("<I", result, 34, maximum)
            return bytes(result)
        if opcode in WMF_TEXT_RECORDS:
            saved.append(data[start:end])
            maximum = max(maximum, words)
        elif opcode != 0x0626 or words < 5 or struct.unpack_from("<H", data, start + 6)[0] != 15:
            break
    raise ValueError("A saved Word picture contains unsupported drawing records.")


def word_preview_package(data):
    """Keep original page markup and replace cached equation objects with static pictures."""
    parts, xml, _, _ = word_parts(data)
    saved_objects = 0
    image_relationships = {}
    with ZipFile(BytesIO(data)) as source:
        skipped = {name for name in source.namelist() if PREVIEW_METADATA.fullmatch(name) or EMBEDDING.fullmatch(name)}
        for entry in source.infolist():
            name = entry.filename
            if entry.is_dir() or name in skipped:
                continue
            if WMF.fullmatch(name):
                if not 40 <= entry.file_size <= 5 * 1024 * 1024:
                    raise ValueError("A saved Word picture exceeds the preview limit.")
                parts[name] = static_wmf(source.read(entry))
            elif IMAGE.fullmatch(name):
                mime = "png" if name.lower().endswith(".png") else "jpeg"
                decode_raster(f"data:image/{mime};base64," + base64.b64encode(parts[name]).decode("ascii"), 5 * 1024 * 1024)
            elif not (name in {"[Content_Types].xml", "_rels/.rels"} or name in STANDARD_PARTS or
                      name.endswith(".rels") or HEADER.fullmatch(name) or IMAGE.fullmatch(name)):
                raise ValueError("This file contains parts that cannot be rendered in the Word preview.")
        for name, root in xml.items():
            if name in skipped:
                continue
            if name.endswith(".rels"):
                parent = PurePosixPath(name)
                origin = "" if name == "_rels/.rels" else str(parent.parent.parent / parent.name[:-5])
                if origin in skipped:
                    skipped.add(name)
                    continue
                relationships = minidom.parseString(parts[name])
                images = {}
                main = 0
                for link in list(relationships.documentElement.childNodes):
                    if link.nodeType != link.ELEMENT_NODE:
                        continue
                    rel, target = link.getAttribute("Type"), link.getAttribute("Target")
                    relation = rel.removeprefix(OFFICE_REL)
                    if link.getAttribute("TargetMode") == "External":
                        if rel != OFFICE_REL + "hyperlink" or not re.match(r"^(?:https?://|mailto:)", target, re.I):
                            raise ValueError("This file refers to external content. Use the original copy in Word.")
                        continue
                    resolved = posixpath.normpath(posixpath.join(posixpath.dirname(origin), target))
                    if resolved in skipped:
                        if relation not in {"oleObject", "customXml", "commentsExtended", "commentsIds"} and not (
                                rel.endswith(("/commentsExtended", "/commentsIds"))):
                            raise ValueError("This file has a relationship that Word preview cannot safely use.")
                        relationships.documentElement.removeChild(link)
                    elif rel == OFFICE_REL + "image" and (IMAGE.fullmatch(resolved) or WMF.fullmatch(resolved)):
                        images[link.getAttribute("Id")] = resolved
                    elif rel == OFFICE_REL + "officeDocument" and not origin and resolved == "word/document.xml":
                        main += 1
                    elif resolved not in parts or not (
                            rel.startswith(OFFICE_REL) and relation in RELATION_TYPES - {"officeDocument", "image"} | {"webSettings"}
                            or not origin and resolved.startswith("docProps/") and relation in {
                                "extended-properties", "custom-properties",
                                "http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties"}):
                        raise ValueError("This file has a relationship that Word preview cannot safely use.")
                if not origin and main != 1:
                    raise ValueError("The Word package has no unique main document.")
                parts[name] = relationships.toxml("utf-8")
                if origin and images:
                    image_relationships[origin] = images
        for name, root in xml.items():
            if name in skipped or not name.startswith("word/") or name.endswith(".rels"):
                continue
            if any(re.match(r"^\s*(?:PAGE|NUMPAGES|SECTION|SECTIONPAGES|REF|PAGEREF|SEQ|TOC)\b", code, re.I) is None
                   for code in field_instructions(root)):
                raise ValueError("This file has fields that Word preview cannot safely evaluate.")
            content = minidom.parseString(parts[name])
            for item in list(content.getElementsByTagNameNS(W[1:-1], "object")):
                elements = [node for node in item.childNodes if node.nodeType == node.ELEMENT_NODE]
                ole = item.getElementsByTagNameNS(OFFICE, "OLEObject")
                pictures = item.getElementsByTagNameNS(VML, "imagedata")
                images = image_relationships.get(name, {})
                if (len(ole) != 1 or ole[0].getAttribute("Type") != "Embed" or len(pictures) != 1 or
                        pictures[0].getAttributeNS(OFFICE_REL[:-1], "id") not in images or
                        any(node.namespaceURI != VML and node is not ole[0] for node in elements)):
                    raise ValueError("An embedded item lacks a safe saved picture. Use the original copy in Word.")
                picture = content.createElementNS(W[1:-1], (item.prefix + ":" if item.prefix else "") + "pict")
                for child in elements:
                    if child.namespaceURI == VML:
                        if child.hasAttributeNS(OFFICE, "ole"):
                            child.removeAttributeNS(OFFICE, "ole")
                        picture.appendChild(child)
                item.parentNode.replaceChild(picture, item)
                saved_objects += 1
            for item in content.getElementsByTagName("*"):
                if (item.localName in UNSAFE_ELEMENTS - {"updateFields"} or
                        item.namespaceURI == OFFICE and item.localName == "OLEObject" or
                        item.namespaceURI == VML and any(attr.localName in {"src", "href"} for attr in item.attributes.values())):
                    raise ValueError("This file contains active content. Use the original copy in Word.")
                if item.namespaceURI == W[1:-1] and item.localName == "updateFields":
                    item.setAttributeNS(W[1:-1], (item.prefix + ":" if item.prefix else "") + "val", "false")
            parts[name] = content.toxml("utf-8")
        types = minidom.parseString(parts["[Content_Types].xml"])
        for item in list(types.documentElement.childNodes):
            if item.nodeType != item.ELEMENT_NODE:
                continue
            part = item.getAttribute("PartName").lstrip("/")
            if part in skipped or item.getAttribute("Extension") == "bin":
                types.documentElement.removeChild(item)
            elif part == "word/document.xml":
                item.setAttribute("ContentType", DOC_TYPE)
            elif (part and part not in parts or
                  re.search(r"(?:oleObject|activex|macroEnabled|vba)", item.getAttribute("ContentType"), re.I)):
                raise ValueError("The Word preview has an unsupported content type.")
        parts["[Content_Types].xml"] = types.toxml("utf-8")
    target = BytesIO()
    with ZipFile(target, "w", ZIP_DEFLATED) as archive:
        for name, value in parts.items():
            if name not in skipped:
                archive.writestr(name, value)
    preview = target.getvalue()
    if not self_contained_word(preview):
        raise ValueError("This file contains active or external content. Use the original copy in Word.")
    return preview, saved_objects


def word_reference(data):
    parts, xml, _, blockers = word_parts(data)
    if blockers:
        raise ValueError("This template requires the extracted Word design profile.")
    allowed = {name for name in parts if name in REFERENCE_PARTS or HEADER.fullmatch(name) or IMAGE.fullmatch(name)}
    allowed.update(("[Content_Types].xml", "_rels/.rels"))
    for name, root in xml.items():
        if name == "[Content_Types].xml":
            for child in list(root):
                part = child.get("PartName", "").lstrip("/")
                if part and part not in allowed:
                    root.remove(child)
                elif part == "word/document.xml":
                    child.set("ContentType", DOC_TYPE)
        elif name.endswith(".rels"):
            if name != "_rels/.rels":
                path = PurePosixPath(name)
                source = str(path.parent.parent / path.name[:-5])
                if source not in allowed:
                    continue
                allowed.add(name)
            else:
                source = ""
            for child in list(root):
                dest = posixpath.normpath(posixpath.join(posixpath.dirname(source), child.get("Target", "")))
                if dest not in allowed:
                    root.remove(child)
    # The original body, fields and embedded data are never copied into generated output.
    document = xml["word/document.xml"]
    body = document.find(W + "body")
    if body is None:
        raise ValueError("The Word template has no document body.")
    for child in list(body):
        if child.tag != W + "sectPr":
            body.remove(child)
    # Reference documents may contain note/comment text unrelated to the generated content.
    for name in ("word/footnotes.xml", "word/endnotes.xml", "word/comments.xml"):
        if name in xml:
            for node in list(xml[name]):
                if node.get(W + "type") not in {"separator", "continuationSeparator"}:
                    xml[name].remove(node)
    for name in allowed & xml.keys():
        for node in xml[name].iter():
            for key in list(node.attrib):
                if key.startswith("{http://schemas.openxmlformats.org/markup-compatibility/2006}"):
                    del node.attrib[key]
    output = BytesIO()
    with ZipFile(output, "w", ZIP_DEFLATED) as archive:
        for name in sorted(allowed):
            archive.writestr(name, ET.tostring(xml[name], encoding="utf-8", xml_declaration=True) if name in xml else parts[name])
    return output.getvalue()


def native_table_style(data):
    with ZipFile(BytesIO(data)) as package:
        document = parse_xml(package.read("word/document.xml"))
        styles = parse_xml(package.read("word/styles.xml"))
        return referenced_table_style(document, styles)


TEX_COMMAND = re.compile(r"(?m)(?:^|(?<=[{}]))[ \t]*\\(documentclass|usepackage|RequirePackage|setmainfont|setsansfont|setmonofont|geometry|newcommand|renewcommand|DeclareRobustCommand|newenvironment|renewenvironment|title|author|date|titleformat|titlespacing|pagestyle|fancyhead|fancyfoot|tableformat|setlength|numberwithin|bibliographystyle|bibliography|addbibresource|includegraphics|include|input)\*?([^\r\n]*)")


def analyze_latex(tree):
    main, files = validate_tree(tree)
    declarations = {}
    for path, raw in files.items():
        if path.suffix.lower() not in {".tex", ".ltx", ".sty", ".cls", ".cfg", ".def"}:
            continue
        text = re.sub(r"(?<!\\)%[^\r\n]*", "", raw.decode("utf-8-sig"))
        for match in TEX_COMMAND.finditer(text):
            entries = declarations.setdefault(match[1], [])
            if len(entries) < 30:
                entries.append({"path": str(path), "value": match[2].strip()[:240]})
    source = files[main].decode("utf-8-sig")
    geometry = (declarations.get("geometry") or [
        row for row in declarations.get("usepackage", []) if "{geometry}" in row["value"]
    ] or [{"value": ""}])[0]["value"]
    units = {"in": 1, "cm": 1 / 2.54, "mm": 1 / 25.4, "pt": 1 / 72.27}
    raw = {key: round(float(number) * units[unit], 2) for key, number, unit in
           re.findall(r"\b(top|right|bottom|left|margin)\s*=\s*(\d+(?:\.\d+)?)\s*(in|cm|mm|pt)\b", geometry)}
    margins = {key: raw.get(key, raw.get("margin")) for key in MARGINS if .1 <= (raw.get(key, raw.get("margin")) or 0) <= 4}
    return {"version": 1, "kind": "latex", "profile": margins, "design": {
        "declarations": declarations, "main": str(main), "paths": list(map(str, files)),
        "cover": bool(re.search(r"\\(?:maketitle|begin\{titlepage\}|frontmatter)\b", source)),
    }, "capabilities": {"native": True, "profile": bool(margins)},
        "diagnostics": ["Preview uses detected design settings. Compile a copy in LaTeX Studio after reviewing its source and package requirements."]}
