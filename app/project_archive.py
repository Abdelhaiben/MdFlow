"""Read and write bounded MdFlow project archives without extracting files."""

import base64
from hashlib import sha256
from io import BytesIO
import json
import re
from stat import S_IFMT, S_IFREG
from zipfile import ZIP_DEFLATED, ZIP_STORED, ZipFile

from export_options import decode_raster
from latex_sources import validate_tree
from template_profiles import validate_profile

LIMIT = 32 * 1024 * 1024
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


def validate_manifest(value):
    if (not isinstance(value, dict) or value.keys() != {"version", "project", "documents", "presets", "templates", "assets"}
            or type(value["version"]) is not int or value["version"] not in (1, 2)):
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
    supported = ("markdown", "word", "latex") if value["version"] == 2 else ("markdown", "word")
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
    manifest = {**payload, "templates": templates, "assets": {digest: mime for digest, (_, mime) in files.items()}}
    validate_manifest(manifest)
    body = json.dumps(manifest, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    if len(body) + sum(len(data) for data, _ in files.values()) > LIMIT:
        raise ValueError("A project archive can contain up to 32 MB of expanded data.")
    target = BytesIO()
    with ZipFile(target, "w", ZIP_DEFLATED, compresslevel=3) as archive:
        archive.writestr(MANIFEST, body)
        for digest, (data, _) in sorted(files.items()):
            archive.writestr(asset_path(digest), data, compress_type=ZIP_STORED)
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
        if len(entries) > 513:
            raise ValueError("The archive has too many entries.")
        for entry in entries:
            name = entry.orig_filename
            if (name in names or name != entry.filename
                    or name != MANIFEST and not re.fullmatch(r"assets/[0-9a-f]{64}", name)
                    or S_IFMT(entry.external_attr >> 16) not in (0, S_IFREG)
                    or entry.flag_bits & 1 or entry.compress_type not in (ZIP_DEFLATED, ZIP_STORED)):
                raise ValueError("The archive contains an unsafe or unexpected entry.")
            names.add(name)
            expanded += entry.file_size
            if expanded > LIMIT or name != MANIFEST and entry.file_size > 16 * 1024 * 1024:
                raise ValueError("The archive exceeds its expanded size limit.")
        if MANIFEST not in names:
            raise ValueError("The archive has no manifest.")
        manifest = read_json(archive.read(MANIFEST))
        validate_manifest(manifest)
        if names != {MANIFEST, *(asset_path(digest) for digest in manifest["assets"])}:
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
        return manifest
