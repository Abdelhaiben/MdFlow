"""Read and validate document appearance settings."""

from io import BytesIO
import re
from xml.etree import ElementTree as ET
from zipfile import ZipFile
from export_options import LOGO_LIMIT, decode_raster


W = "{http://schemas.openxmlformats.org/wordprocessingml/2006/main}"
A = "{http://schemas.openxmlformats.org/drawingml/2006/main}"
MARGINS = ("top", "right", "bottom", "left")
TABLE_STYLES = ("default", "striped", "accent")
BASE = {"heading": "Calibri", "body": "Calibri", "headingSize": 24, "bodySize": 11,
        "accent": "#184688", "spacing": 1.15, **dict.fromkeys(MARGINS, 1)}
PRESETS = {
    "classic": {**BASE, "heading": "Georgia", "body": "Georgia", "accent": "#333333", "spacing": 1.35},
    "minimal": {**BASE, "headingSize": 20, "accent": "#222222", "spacing": 1.25, **dict.fromkeys(MARGINS, .75)},
}


def validate_profile(profile):
    if not isinstance(profile, dict):
        raise ValueError("Choose valid template settings.")
    fields = {key: str(profile.get(key, "")).strip() for key in ("name", "heading", "body", "accent")}
    if not 0 < len(fields["name"]) <= 60:
        raise ValueError("Enter a template name up to 60 characters.")
    if any(not re.fullmatch(r"[\w .()-]{1,60}", fields[key]) for key in ("heading", "body")):
        raise ValueError("Enter a font family name for the heading and body.")
    if not re.fullmatch(r"#[0-9a-fA-F]{6}", fields["accent"]):
        raise ValueError("Choose a valid accent color.")
    for key, minimum, maximum in [("headingSize", 12, 48), ("bodySize", 8, 24), ("spacing", 1, 2.5),
                                  *((name, .25, 2) for name in MARGINS)]:
        try:
            value = float(profile[key])
        except (KeyError, TypeError, ValueError):
            raise ValueError("Choose valid font sizes, line spacing, and margins.") from None
        if not minimum <= value <= maximum:
            raise ValueError("Choose valid font sizes, line spacing, and margins.")
        fields[key] = round(value, 2)
    for key in ("header", "footer"):
        value = profile.get(key, "")
        if not isinstance(value, str) or len(value) > 100 or any(not character.isprintable() for character in value):
            raise ValueError("Use a single line of up to 100 characters for the header and footer.")
        fields[key] = value
    table_style = profile.get("tableStyle", "default")
    if table_style not in TABLE_STYLES:
        raise ValueError("Choose a valid table style.")
    fields["tableStyle"] = table_style
    if not isinstance(profile.get("pageNumbers", False), bool):
        raise ValueError("Choose whether to show page numbers.")
    fields["pageNumbers"] = profile.get("pageNumbers", False)
    logo = profile.get("logo", "")
    if logo != "":
        decode_raster(logo, LOGO_LIMIT)
    fields["logo"] = logo
    return fields


def extract_profile(data):
    with ZipFile(BytesIO(data)) as package:
        root = ET.fromstring(package.read("word/styles.xml"))
        doc = ET.fromstring(package.read("word/document.xml"))
        theme = ET.fromstring(package.read("word/theme/theme1.xml")) if "word/theme/theme1.xml" in package.namelist() else None
    styles = {item.get(W + "styleId"): item for item in root.findall(W + "style")}

    def property_for(style, path, default_path):
        visited = set()
        while style in styles and style not in visited:
            visited.add(style)
            element = styles[style]
            value = element.find(path)
            if value is not None:
                return value.attrib
            based = element.find(W + "basedOn")
            style = based.get(W + "val") if based is not None else None
        value = root.find(default_path)
        return {} if value is None else value.attrib

    result = {**BASE, "name": "Reference template"}
    for style, key in [("Normal", "body"), ("Heading1", "heading")]:
        font = property_for(style, f"{W}rPr/{W}rFonts", f"{W}docDefaults/{W}rPrDefault/{W}rPr/{W}rFonts")
        family = font.get(W+"ascii") or font.get(W+"hAnsi")
        if not family and theme is not None:
            kind = "majorFont" if "major" in font.get(W+"asciiTheme", "") else "minorFont"
            latin = theme.find(f".//{A}{kind}/{A}latin")
            if latin is not None:
                family = latin.get("typeface")
        if family and re.fullmatch(r"[\w .()-]{1,60}", family):
            result[key] = family
        size = property_for(style, f"{W}rPr/{W}sz", f"{W}docDefaults/{W}rPrDefault/{W}rPr/{W}sz").get(W+"val", "")
        if size.isdigit():
            minimum, maximum = (12, 48) if key == "heading" else (8, 24)
            result[key+"Size"] = min(maximum, max(minimum, int(size)/2))
    color = property_for("Heading1", f"{W}rPr/{W}color", f"{W}docDefaults/{W}rPrDefault/{W}rPr/{W}color").get(W+"val", "")
    if re.fullmatch(r"[a-fA-F0-9]{6}", color):
        result["accent"] = "#"+color
    paragraph = property_for("Normal", f"{W}pPr/{W}spacing", f"{W}docDefaults/{W}pPrDefault/{W}pPr/{W}spacing")
    if paragraph.get(W+"lineRule", "auto") == "auto" and paragraph.get(W+"line", "").isdigit():
        result["spacing"] = min(2.5, max(1, int(paragraph[W+"line"])/240))
    margins = doc.find(f".//{W}sectPr/{W}pgMar")
    if margins is not None:
        result.update({key: min(2, max(.25, int(margins.get(W+key, "1440"))/1440)) for key in MARGINS})
    return validate_profile(result)
