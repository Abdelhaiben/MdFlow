"""Read and write bounded MdFlow project archives without extracting files."""

import base64
from binascii import Error as Base64Error
from hashlib import sha256
from io import BytesIO
import json
import re
from stat import S_IFMT, S_IFREG
from uuid import uuid4
from xml.etree.ElementTree import ParseError
from zipfile import ZIP_DEFLATED, ZIP_STORED, ZipFile

from export_options import decode_raster
from latex_sources import import_source_zip, source_bytes, source_path, validate_tree
from template_profiles import validate_profile
from template_studio import CT, DOC_TYPE, WORD_LIMIT, analyze_latex, analyze_word, word_parts

LIMIT = 32 * 1024 * 1024
WORD_EXPANDED_LIMIT = 64 * 1024 * 1024
TRANSPORT_LIMIT = LIMIT * 4 // 3 + 1024 * 1024
MANIFEST = "manifest.json"
MIMES = {"image/png", "image/jpeg"}
ID = re.compile(r"[a-zA-Z0-9_.:-]{1,128}")
HASH = re.compile(r"[0-9a-f]{64}")
CUSTOM = re.compile(r"custom-[a-zA-Z0-9_.:-]{1,100}")
TEMPLATES = {"modern", "business", "academic", "classic", "minimal", "none"}


def unique_object(pairs):
    output = {}
    for key, value in pairs:
        if key in output:
            raise ValueError("The archive contains a duplicate field.")
        output[key] = value
    return output


def read_json(data):
    return json.loads(data, object_pairs_hook=unique_object)


def asset_path(digest):
    return "assets/" + digest


def uri(mime, data):
    return f"data:{mime};base64," + base64.b64encode(data).decode("ascii")


def raster(value):
    data, kind, _, _ = decode_raster(value, 16 * 1024 * 1024)
    return data, "image/" + kind


def identifier(value):
    return isinstance(value, str) and bool(ID.fullmatch(value))


def validate_families(families, records):
    if not isinstance(families, list) or len(families) > len(records):
        raise ValueError("Invalid archive families.")
    kinds = {row["id"]: row["kind"] for row in records}
    family_ids, linked = set(), set()
    for family in families:
        if (not isinstance(family, dict) or family.keys() != {"version", "id", "name", "createdAt", "updatedAt", "members", "baselines"}
                or type(family["version"]) is not int or family["version"] != 1 or not identifier(family["id"])
                or family["id"] in family_ids or not isinstance(family["name"], str) or len(family["name"]) > 1024
                or any(type(family[key]) is not int or not 0 <= family[key] <= 8_640_000_000_000_000 for key in ("createdAt", "updatedAt"))
                or family["updatedAt"] < family["createdAt"] or not isinstance(family["members"], list)
                or not 1 <= len(family["members"]) <= 3 or not isinstance(family["baselines"], list) or len(family["baselines"]) > 3):
            raise ValueError("Invalid archive family.")
        family_ids.add(family["id"])
        member_ids, member_kinds, pairs = set(), set(), set()
        for member in family["members"]:
            if (not isinstance(member, dict) or member.keys() != {"id", "kind", "fingerprint"} or not identifier(member["id"])
                    or member["id"] not in kinds or kinds[member["id"]] != member["kind"] or member["kind"] in member_kinds
                    or member["id"] in linked or not isinstance(member["fingerprint"], str) or not HASH.fullmatch(member["fingerprint"])):
                raise ValueError("Invalid archive family member.")
            linked.add(member["id"])
            member_ids.add(member["id"])
            member_kinds.add(member["kind"])
        for pair in family["baselines"]:
            if (not isinstance(pair, dict) or pair.keys() != {"source", "target", "sourceHash", "targetHash", "adapter", "mapping"}
                    or any(not identifier(pair[key]) or pair[key] not in member_ids for key in ("source", "target"))
                    or pair["source"] == pair["target"]
                    or any(not isinstance(pair[key], str) or not HASH.fullmatch(pair[key]) for key in ("sourceHash", "targetHash"))
                    or any(type(pair[key]) is not int or not 1 <= pair[key] <= 2**53-1 for key in ("adapter", "mapping"))):
                raise ValueError("Invalid archive family baseline.")
            key = frozenset((pair["source"], pair["target"]))
            if key in pairs:
                raise ValueError("Duplicate archive family baseline.")
            pairs.add(key)


def validate_studio_rows(rows, records, project):
    if not isinstance(rows, list) or len(rows) > 200:
        raise ValueError("An archive can include up to 200 Template Studio packages.")
    referenced = {row["settings"].get("studioTemplate") for row in records if isinstance(row["settings"].get("studioTemplate"), str)}
    found = set()
    for row in rows:
        if not isinstance(row, dict) or row.keys() != {"template", "filename"}:
            raise ValueError("Invalid Template Studio archive metadata.")
        item, name = row["template"], row["filename"]
        if (not isinstance(item, dict) or type(item.get("version")) is not int or item["version"] != 1
                or not identifier(item.get("id")) or item["id"] in found
                or item.get("kind") not in {"latex", "word"} or item.get("mode") not in {"native", "profile"}
                or not isinstance(name, str) or not 0 < len(name) <= 255 or re.search(r"[/\\:\x00-\x1f]", name)
                or not re.search(r"\.(?:docx|dotx)$" if item["kind"] == "word" else r"\.(?:tex|zip)$", name, re.I)
                or not isinstance(item.get("name"), str) or not 0 < len(item["name"].strip()) <= 100
                or not isinstance(item.get("sourceFingerprint"), str) or not HASH.fullmatch(item["sourceFingerprint"])
                or any(type(item.get(key)) is not int or not 0 <= item[key] <= 8_640_000_000_000_000 for key in ("createdAt", "updatedAt"))
                or item["createdAt"] > item["updatedAt"] or item.get("projectId") not in {None, project["id"]}
                or item["id"] not in referenced and (item.get("projectId") != project["id"] or item.get("listed") is False)):
            raise ValueError("An archive contains invalid or unrelated Template Studio packages.")
        found.add(item["id"])
    if not referenced <= found:
        raise ValueError("A referenced Template Studio package is missing.")


def studio_path(digest):
    return "templates/" + digest


def verify_studio_resource(row, data, *, derive_tree=True):
    item = row["template"]
    if not data or sha256(data).hexdigest() != item["sourceFingerprint"]:
        raise ValueError("A template package failed its checksum.")
    if item["kind"] == "word":
        checked = analyze_word(data)
        profile = validate_profile(item.get("profile"))
        tree = None
    else:
        filename = row["filename"]
        if len(data) > 24 * 1024 * 1024:
            raise ValueError("A LaTeX template exceeds its package size limit.")
        if filename.lower().endswith(".zip"):
            tree = import_source_zip(data)
        else:
            path = source_path(filename)
            file_id = uuid4().hex
            tree = {"version": 1, "imported": True, "main": file_id, "files": [
                {"id": file_id, "path": str(path), "data": source_bytes(path, data)}]}
        checked = analyze_latex(tree)
        supplied = item.get("profile", {})
        if not isinstance(supplied, dict):
            raise ValueError("Invalid LaTeX design profile.")
        profile = {**checked["profile"], **{key: value for key, value in supplied.items()
                    if key in {"top", "right", "bottom", "left"} and type(value) in {int, float} and .1 <= value <= 4}}
    safe = {key: item[key] for key in ("version", "id", "name", "kind", "mode", "sourceFingerprint", "createdAt", "updatedAt")}
    safe.update(projectId=item.get("projectId"), listed=item.get("listed") is not False, default=item.get("default") is True,
                diagnostics=checked["diagnostics"], design=checked["design"], capabilities=checked["capabilities"], profile=profile)
    if not safe["capabilities"][safe["mode"]]:
        safe["mode"] = "profile" if safe["capabilities"]["profile"] else "native"
    row["template"] = safe
    if derive_tree and tree:
        row["tree"] = tree


def validate_manifest(value):
    fields = {"version", "project", "documents", "presets", "templates", "assets"}
    if (not isinstance(value, dict) or type(value.get("version")) is not int or value["version"] not in (1, 2, 3, 4)
            or (value.keys() - {"studioTemplates"} if value["version"] >= 3 else value.keys()) !=
            (fields | {"families", "wordDocuments"} if value["version"] == 4 else
             fields | {"families"} if value["version"] == 3 else fields)):
        raise ValueError("This MdFlow archive format or version is unsupported.")
    project, records, presets, templates, assets = (value[key] for key in ("project", "documents", "presets", "templates", "assets"))
    if (not isinstance(project, dict) or project.keys() != {"id", "name", "defaultPreset"}
            or not identifier(project["id"]) or not isinstance(project["name"], str)
            or not 0 < len(project["name"].strip()) <= 100):
        raise ValueError("Invalid project information.")
    if (not isinstance(records, list) or len(records) > 200 or not isinstance(presets, list) or len(presets) > 200
            or not isinstance(templates, dict) or len(templates) > 200 or not isinstance(assets, dict) or len(assets) > 512):
        raise ValueError("The project archive exceeds its document, preset, or asset limit.")
    for digest, mime in assets.items():
        if not HASH.fullmatch(digest) or not isinstance(mime, str) or mime not in MIMES:
            raise ValueError("Invalid image entry in the manifest.")
    used = set()
    template_used = set()

    def use_template(name):
        if name is None or isinstance(name, str) and name in TEMPLATES:
            return
        if not isinstance(name, str) or name not in templates:
            raise ValueError("A referenced template is missing from the archive.")
        template_used.add(name)

    doc_ids = set()
    supported = ("markdown", "word", "latex") if value["version"] >= 2 else ("markdown", "word")
    has_latex = False
    for row in records:
        if (not isinstance(row, dict) or not identifier(row.get("id")) or row["id"] in doc_ids
                or row.get("kind") not in supported or not isinstance(row.get("name"), str)
                or not isinstance(row.get("content"), str) or not isinstance(row.get("settings"), dict)
                or not isinstance(row.get("details"), dict) or not isinstance(row.get("references"), list)
                or not isinstance(row.get("assetIds"), list) or len(row["references"]) > 512):
            raise ValueError("Invalid document in the archive.")
        doc_ids.add(row["id"])
        if row["kind"] == "latex":
            has_latex = True
            if row.get("schema") != 3 or row["references"] or row["assetIds"]:
                raise ValueError("Invalid archived LaTeX document.")
            validate_tree(read_json(row["content"]))
            continue
        if len(row["content"].encode("utf-8")) > (2 if row["kind"] == "markdown" else 22) * 1024 * 1024:
            raise ValueError("An archive document exceeds the size limit.")
        refs = set()
        names = set()
        for reference in row["references"]:
            if (not isinstance(reference, list) or len(reference) != 2 or not isinstance(reference[0], str)
                    or not 0 < len(reference[0]) <= 8192 or reference[0] in names
                    or not isinstance(reference[1], str) or reference[1] not in assets):
                raise ValueError("Invalid document attachment.")
            names.add(reference[0])
            refs.add(reference[1])
        if any(not isinstance(digest, str) for digest in row["assetIds"]) or len(row["assetIds"]) != len(refs) or set(row["assetIds"]) != refs:
            raise ValueError("The archive has inconsistent document attachments.")
        used.update(refs)
        use_template(row["settings"].get("template"))

    if value["version"] == 2 and not has_latex:
        raise ValueError("This MdFlow archive version requires a LaTeX document.")
    if value["version"] >= 3:
        validate_families(value["families"], records)
        validate_studio_rows(value.get("studioTemplates", []), records, project)
    if value["version"] == 4:
        word_hashes(value)
    preset_ids = set()
    for preset in presets:
        if (not isinstance(preset, dict) or not identifier(preset.get("id")) or preset["id"] in preset_ids
                or not isinstance(preset.get("template"), str)):
            raise ValueError("Invalid publishing preset.")
        preset_ids.add(preset["id"])
        use_template(preset["template"])
    default = project["defaultPreset"]
    if default is not None and (not identifier(default) or default not in preset_ids):
        raise ValueError("The project's default preset is missing.")

    if template_used != templates.keys():
        raise ValueError("The archive contains unrelated templates.")
    for key, profile in templates.items():
        if not CUSTOM.fullmatch(key) or not isinstance(profile, dict) or "logo" in profile:
            raise ValueError("Invalid archived template.")
        logo = profile.get("logoAsset")
        if logo is not None:
            if not isinstance(logo, str) or logo not in assets:
                raise ValueError("A template logo is missing.")
            used.add(logo)
    if used != assets.keys():
        raise ValueError("The archive contains unrelated images.")


def word_hashes(manifest):
    rows = manifest["wordDocuments"]
    if not isinstance(rows, list) or not 1 <= len(rows) <= 200:
        raise ValueError("Invalid native Word document list.")
    eligible = {row["id"] for row in manifest["documents"] if row["kind"] == "word"}
    seen, hashes = set(), set()
    for row in rows:
        if (not isinstance(row, dict) or row.keys() != {"id", "filename", "original", "current", "baseline", "design"}
                or not identifier(row["id"]) or row["id"] not in eligible or row["id"] in seen
                or not isinstance(row["filename"], str) or not re.fullmatch(r'[^/\\:\x00-\x1f]{1,250}\.docx', row["filename"], re.I)
                or row["design"] not in (None, "original")
                or not all(isinstance(row[key], str) and HASH.fullmatch(row[key]) for key in ("original", "current"))
                or row["baseline"] is not None and (not isinstance(row["baseline"], str) or not HASH.fullmatch(row["baseline"]))):
            raise ValueError("Invalid native Word document metadata.")
        seen.add(row["id"])
        hashes.update((row["original"], row["current"]))
    return hashes


def verify_word_resource(blob, digest, expanded):
    if len(blob) > WORD_LIMIT or sha256(blob).hexdigest() != digest:
        raise ValueError("A native Word package exceeds 10 MB or failed its checksum.")
    with ZipFile(BytesIO(blob)) as package:
        expanded += sum(entry.file_size for entry in package.infolist())
    if expanded > WORD_EXPANDED_LIMIT:
        raise ValueError("The native Word packages exceed 64 MB after unpacking. Export the documents as DOCX files.")
    try:
        _, xml, _, _ = word_parts(blob)
    except ParseError as error:
        raise ValueError("A native Word package contains malformed XML.") from error
    if not any(row.get("PartName") == "/word/document.xml" and row.get("ContentType") == DOC_TYPE
               for row in xml["[Content_Types].xml"] if row.tag == CT + "Override"):
        raise ValueError("A native Word archive entry must be a regular DOCX.")
    return expanded


def pack_project(payload):
    if not isinstance(payload, dict) or not isinstance(payload.get("assets"), dict) or not isinstance(payload.get("templates"), dict):
        raise ValueError("The project could not be read.")
    files = {}
    for digest, image in payload["assets"].items():
        data, mime = raster(image)
        if sha256(data).hexdigest() != digest:
            raise ValueError("A project image failed its checksum.")
        files[digest] = (data, mime)

    templates = {}
    for key, profile in payload["templates"].items():
        profile = validate_profile(profile)
        logo = profile.pop("logo")
        if logo:
            data, mime = raster(logo)
            digest = sha256(data).hexdigest()
            files[digest] = (data, mime)
            profile["logoAsset"] = digest
        templates[key] = profile
    native = {}
    studio = []
    if "studioTemplates" in payload:
        if not isinstance(payload["studioTemplates"], list) or len(payload["studioTemplates"]) > 200:
            raise ValueError("Invalid Template Studio packages.")
        for item in payload["studioTemplates"]:
            if not isinstance(item, dict) or set(item) != {"template", "filename", "original"} or not isinstance(item["original"], str):
                raise ValueError("Invalid Template Studio package.")
            studio.append({key: item[key] for key in ("template", "filename")})
    manifest = {**payload, "templates": templates, "assets": {digest: mime for digest, (_, mime) in files.items()}}
    word_payload = manifest.pop("wordPackages", {})
    if "studioTemplates" in payload:
        manifest["studioTemplates"] = studio
    validate_manifest(manifest)
    expected = word_hashes(manifest) if manifest["version"] == 4 else set()
    if not isinstance(word_payload, dict) or word_payload.keys() != expected:
        raise ValueError("The native Word packages do not match the archive.")
    word, expanded = {}, 0
    total = 0
    for digest, encoded in word_payload.items():
        if not isinstance(encoded, str) or len(encoded) > (WORD_LIMIT + 2) // 3 * 4:
            raise ValueError("A native Word package exceeds 10 MB.")
        try:
            blob = base64.b64decode(encoded, validate=True)
        except Base64Error as error:
            raise ValueError("Invalid native Word package.") from error
        total += len(blob)
        if total > LIMIT:
            raise ValueError("The project archive exceeds 32 MB. Export its native Word documents as DOCX files.")
        expanded = verify_word_resource(blob, digest, expanded)
        word[digest] = blob
    for row, item in zip(studio, payload.get("studioTemplates", [])):
        try:
            blob = base64.b64decode(item["original"], validate=True)
        except Base64Error as error:
            raise ValueError("Invalid original template package.") from error
        key = row["template"]["sourceFingerprint"]
        if key not in native:
            total += len(blob)
        if total > LIMIT:
            raise ValueError("The template packages exceed the archive size limit.")
        verify_studio_resource(row, blob, derive_tree=False)
        native[key] = blob
    body = json.dumps(manifest, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    if len(body) + total + sum(len(data) for data, _ in files.values()) > LIMIT:
        raise ValueError("A project archive can contain up to 32 MB. Export large native Word documents as DOCX files.")
    target = BytesIO()
    with ZipFile(target, "w", ZIP_DEFLATED, compresslevel=3) as archive:
        archive.writestr(MANIFEST, body)
        for digest, (data, _) in sorted(files.items()):
            archive.writestr(asset_path(digest), data, compress_type=ZIP_STORED)
        for digest, blob in sorted(native.items()):
            archive.writestr(studio_path(digest), blob, compress_type=ZIP_STORED)
        for digest, blob in sorted(word.items()):
            archive.writestr("word/" + digest, blob, compress_type=ZIP_STORED)
    if target.tell() > LIMIT:
        raise ValueError("The project archive exceeds the 32 MB file limit.")
    return target.getvalue()


def unpack_project(data):
    if len(data) > LIMIT:
        raise ValueError("Choose an MdFlow archive up to 32 MB.")
    with ZipFile(BytesIO(data)) as archive:
        entries = archive.infolist()
        names = set()
        expanded = 0
        if len(entries) > 1113:
            raise ValueError("The archive has too many entries.")
        for entry in entries:
            name = entry.orig_filename
            if (name in names or name != entry.filename
                    or name != MANIFEST and not re.fullmatch(r"(?:assets|templates|word)/[0-9a-f]{64}", name)
                    or S_IFMT(entry.external_attr >> 16) not in (0, S_IFREG)
                    or entry.flag_bits & 1 or entry.compress_type not in (ZIP_DEFLATED, ZIP_STORED)):
                raise ValueError("The archive contains an unsafe or unexpected entry.")
            names.add(name)
            expanded += entry.file_size
            if (expanded > LIMIT or name.startswith("assets/") and entry.file_size > 16 * 1024 * 1024
                    or name.startswith("templates/") and entry.file_size > 24 * 1024 * 1024
                    or name.startswith("word/") and entry.file_size > WORD_LIMIT):
                raise ValueError("The archive exceeds its expanded size limit.")
        if MANIFEST not in names:
            raise ValueError("The archive has no manifest.")
        manifest = read_json(archive.read(MANIFEST))
        validate_manifest(manifest)
        word = word_hashes(manifest) if manifest["version"] == 4 else set()
        studio = manifest.get("studioTemplates", [])
        if names != {MANIFEST, *(asset_path(digest) for digest in manifest["assets"]),
                     *(studio_path(row["template"]["sourceFingerprint"]) for row in studio),
                     *("word/" + digest for digest in word)}:
            raise ValueError("The archive does not match its manifest.")
        assets = {}
        for digest, mime in manifest["assets"].items():
            image = archive.read(asset_path(digest))
            if sha256(image).hexdigest() != digest:
                raise ValueError("An archive image failed its checksum.")
            value = uri(mime, image)
            raster(value)
            assets[digest] = value
        for key, profile in manifest["templates"].items():
            logo = profile.pop("logoAsset", None)
            manifest["templates"][key] = validate_profile({**profile, "logo": assets[logo] if logo else ""})
        manifest["assets"] = {digest: assets[digest] for row in manifest["documents"] for digest in row["assetIds"]}
        output_budget = 0
        for row in studio:
            blob = archive.read(studio_path(row["template"]["sourceFingerprint"]))
            verify_studio_resource(row, blob)
            row["original"] = base64.b64encode(blob).decode("ascii")
            output_budget += len(row["original"]) + len(json.dumps(row.get("tree", {}), ensure_ascii=False).encode("utf-8"))
            if output_budget > 64 * 1024 * 1024:
                raise ValueError("The decoded project template sources exceed their import limit.")
        if word:
            expanded = 0
            packages = {}
            for digest in sorted(word):
                blob = archive.read("word/" + digest)
                expanded = verify_word_resource(blob, digest, expanded)
                packages[digest] = base64.b64encode(blob).decode("ascii")
            manifest["wordPackages"] = packages
        return manifest
