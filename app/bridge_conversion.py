"""Bounded, review-only adapters. Native documents remain authoritative."""

import base64
from collections import Counter
from hashlib import sha256
from html.parser import HTMLParser
import json
from pathlib import PurePosixPath
import re
import subprocess
from tempfile import TemporaryDirectory
from uuid import uuid4

from export_options import collect_images, rich_images
from latex_sources import validate_tree
from markdown_math import normalize_math

ADAPTER_VERSION = 1
MAPPING_VERSION = 1
MARKDOWN_READER = "markdown+task_lists+tex_math_single_backslash+raw_html+raw_tex"
MARKDOWN_WRITER = "markdown+task_lists+pipe_tables+tex_math_dollars"
FORMATS = {"markdown": MARKDOWN_READER, "word": "html+native_spans+native_divs", "latex": "latex+raw_tex-latex_macros"}
WRITERS = {"markdown": MARKDOWN_WRITER, "word": "html5", "latex": "latex"}
INCLUDE = re.compile(r"\\(?:input|include|subfile)\s*\{([^{}\r\n]+)\}")
TEX_TOKENS = re.compile(
    r"\\(?:begin\{(?:verbatim\*?|lstlisting|minted)\}).*?\\end\{(?:verbatim\*?|lstlisting|minted)\}"
    r"|\\[\\%]|%[^\r\n]*|" + INCLUDE.pattern, re.S,
)
GRAPHIC = re.compile(r"\\includegraphics\*?(?:\s*\[[^\]\r\n]*\])?\s*\{([^{}\r\n]+)\}")
CITATION_KEY = re.compile(r"[\w:./+-]{1,120}")
SOURCE_LIMIT = 2 * 1024 * 1024
WORD_LIMIT = 22 * 1024 * 1024
NODE_LIMIT = 100_000


def digest(data):
    return sha256(data.encode("utf-8")).hexdigest()


def walk(value):
    if isinstance(value, dict):
        if "t" in value:
            yield value
        for child in value.values():
            yield from walk(child)
    elif isinstance(value, list):
        for child in value:
            yield from walk(child)


def read_pandoc(source, reader, pandoc):
    with TemporaryDirectory(prefix="mdflow-bridge-") as temporary:
        process = subprocess.run(
            [pandoc, f"--from={reader}", "--to=json", "--sandbox"], input=source.encode("utf-8"),
            capture_output=True, check=True, timeout=25, cwd=temporary,
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
        )
    if len(process.stdout) > 48 * 1024 * 1024:
        raise ValueError("The conversion contains too much structure to review.")
    return json.loads(process.stdout), process.stderr.decode("utf-8", "replace").count("[WARNING]")


def source_excerpt(node):
    contents = []
    for part in walk(node):
        kind = part["t"]
        if kind in {"Str", "Code", "Math"}:
            contents.append(part["c"] if kind == "Str" else part["c"][-1])
        elif kind in {"Space", "SoftBreak", "LineBreak"}:
            contents.append(" ")
    return "".join(contents)


def native_index(kind, original, tree=None):
    """Index literal anchors and only report a location when it is unique within the source."""
    candidates = {}

    def add(label, owner, raw, start, end, **extra):
        candidates.setdefault(label.strip(), []).append({
            **owner, "start": start, "end": end, "sourceHash": digest(raw), **extra,
        })

    if kind == "word":
        class WordBlocks(HTMLParser):
            block = None
            node = -1
            depth = 0
            parts = None
            skip = {"img", "br", "input", "hr", "col", "meta", "link"}

            def handle_starttag(self, tag, attrs):
                if not self.depth:
                    self.node += 1
                if not self.depth and re.fullmatch(r"p|h[1-6]", tag):
                    self.block = starts[self.getpos()[0] - 1] + self.getpos()[1]
                    self.parts = []
                if tag not in self.skip:
                    self.depth += 1

            def handle_endtag(self, tag):
                self.depth = max(0, self.depth - 1)
                if not self.depth and self.block is not None:
                    start = self.block
                    stop = starts[self.getpos()[0] - 1] + self.getpos()[1] + len(tag) + 3
                    add("".join(self.parts), owner, original[start:stop], start, stop, nodePath=[self.node])
                    self.block = self.parts = None

            def handle_startendtag(self, tag, attrs):
                if not self.depth:
                    self.node += 1

            def handle_data(self, data):
                if self.parts is not None:
                    self.parts.append(data)

        starts = [0, *(match.end() for match in re.finditer("\n", original))]
        owner = {"kind": "word", "documentHash": digest(original)}
        WordBlocks().feed(original)
    else:
        files = tree["files"] if kind == "latex" else [{"data": original}]
        for file in files:
            if kind == "latex" and not file["path"].lower().endswith((".tex", ".ltx")):
                continue
            source = file["data"]
            owner = {"kind": kind, "documentHash": digest(source)}
            if kind == "latex":
                owner.update(fileId=file["id"], path=file["path"])
            pattern = (r"(?m)^[ \t]*(?:#{1,6}[ \t]+)?([^\r\n\\#<>$|[\]{}*_%][^\r\n\\#<>$|[\]{}*_%]*)[ \t]*$"
                       if kind == "markdown" else r"(?m)^[ \t]*(?:\\(?:chapter|section|subsection|subsubsection)\{([^{}\r\n\\%]+)\}|([^{}\r\n\\%$]+))[ \t]*$")
            for match in re.finditer(pattern, source):
                label = next((group for group in match.groups() if group is not None), "")
                add(label, owner, match[0], match.start(), match.end())
    return candidates


def interchange(parsed, kind, fingerprint, extensions, resources, native):
    counts = Counter()
    occurrences = Counter()
    blocks = []
    for block in parsed["blocks"]:
        signature = digest(json.dumps(block, ensure_ascii=False, sort_keys=True))
        occurrences[signature] += 1
        excerpt = source_excerpt(block)
        owned = native.get(excerpt.strip(), []) if block["t"] in {"Para", "Plain", "Header"} else []
        blocks.append({"id": f"{signature[:24]}-{occurrences[signature]}", "kind": block["t"],
                       "content": block.get("c"), "excerpt": excerpt[:600], **({"mapping": owned[0]} if len(owned) == 1 else {})})
    for node in walk([parsed["meta"], parsed["blocks"]]):
        counts[node["t"]] += 1
        if counts.total() > NODE_LIMIT:
            raise ValueError("The conversion contains too many elements to review.")
    return {"version": MAPPING_VERSION, "source": {"kind": kind, "fingerprint": fingerprint},
            "metadata": parsed["meta"], "blocks": blocks, "extensions": extensions,
            "assets": resources, "features": dict(counts)}


def latex_input(tree):
    main, files = validate_tree(tree)
    missing, active, visited = set(), set(), set()
    images = {}
    remaining = SOURCE_LIMIT

    def match_path(path, name, extensions):
        if re.search(r"[\x00-\x1f\\:*?\"<>|]", name) or any(part in {"", ".", ".."} for part in name.split("/")):
            return None
        plain = PurePosixPath(name)
        candidates = [plain] if plain.suffix else [plain.with_suffix(ext) for ext in extensions]
        return next((parent / item for parent in (path.parent, PurePosixPath(".")) for item in candidates
                     if parent / item in files and item.suffix.lower() in extensions), None)

    def expand(path, depth=0):
        nonlocal remaining
        if depth > 16 or path in active:
            missing.add(str(path) + " (cyclic or deeply nested include)")
            return ""
        active.add(path)
        visited.add(path)
        data = files[path]
        remaining -= len(data)
        if remaining < 0:
            raise ValueError("Expanded LaTeX source exceeds 2 MB.")

        def token(match):
            name = match[1]
            if name is None:
                return match[0]
            child = match_path(path, name.strip(), (".tex", ".ltx"))
            if child is None:
                missing.add(name[:200])
                return ""
            return "\n" + expand(child, depth + 1) + "\n"

        def graphic(match):
            name = match[1].strip()
            image = match_path(path, name, (".png", ".jpg", ".jpeg"))
            if image is None:
                missing.add(name[:200])
                return match[0]
            mime = "png" if image.suffix.lower() == ".png" else "jpeg"
            images[str(image)] = f"data:image/{mime};base64," + base64.b64encode(files[image]).decode("ascii")
            return match[0][:match.start(1) - match.start()] + str(image) + "}"

        # Resolve figures before following includes so nested files retain their own paths.
        original = data.decode("utf-8-sig")
        fragments = []
        offset = 0
        for match in TEX_TOKENS.finditer(original):
            fragments.append(GRAPHIC.sub(graphic, original[offset:match.start()]))
            fragments.append(token(match))
            offset = match.end()
        fragments.append(GRAPHIC.sub(graphic, original[offset:]))
        active.remove(path)
        return "".join(fragments)

    source = expand(main)
    declarations = re.findall(
        r"(?m)^[ \t]*(\\(?:documentclass|usepackage|RequirePackage|geometry|newcommand|renewcommand|newenvironment|bibliography|addbibresource)\b[^\r\n]*)",
        source,
    )
    resources = [str(path) for path in files if path not in visited and str(path) not in images]
    return source, images, sorted(missing), {"main": str(main), "resources": resources,
                                               "declarations": [line[:240] for line in declarations[:100]]}


def restore_html_citations(parsed):
    for node in walk(parsed):
        if node["t"] != "Span":
            continue
        (identifier, classes, attributes), contents = node["c"]
        attr = dict(attributes)
        keys = (attr.get("data-cites") or attr.get("cites") or "").split()
        if "citation" in classes and keys and all(CITATION_KEY.fullmatch(key) for key in keys):
            node.update(t="Cite", c=[
                [{"citationId": key, "citationPrefix": [], "citationSuffix": [], "citationMode": {"t": "NormalCitation"},
                  "citationNoteNum": 0, "citationHash": 0} for key in keys], contents,
            ])


def convert_bridge(payload, pandoc, write):
    if not isinstance(payload, dict):
        raise ValueError("Choose two document formats.")
    kind, target = payload.get("source"), payload.get("target")
    if kind not in FORMATS or target not in WRITERS or kind == target:
        raise ValueError("Choose two different document formats.")
    warnings, missing, unsupported = [], [], []
    extensions = {}
    if kind == "latex":
        tree = payload.get("tree")
        source, attachments, missing, extensions = latex_input(tree)
        original = json.dumps(tree, ensure_ascii=False, sort_keys=True)
        if extensions["declarations"] or extensions["resources"]:
            warnings.append("LaTeX layout, packages and project resources remain in the original LaTeX document.")
    else:
        source = payload.get("content")
        if not isinstance(source, str) or len(source.encode("utf-8")) > (WORD_LIMIT if kind == "word" else SOURCE_LIMIT):
            raise ValueError("The source exceeds the conversion size limit.")
        original = source
        if kind == "word":
            attachments = rich_images(source)
            if re.search(r"mdword-(?:paragraph|page-break|shade|fill|color|align)|<colgroup", source):
                warnings.append("Review Word-specific page breaks, paragraph formatting and table design in the target.")
        else:
            attachments = payload.get("images", {})
            if not isinstance(attachments, dict):
                raise ValueError("Choose valid image attachments.")
            attachments = {**rich_images(source), **attachments}
            source = normalize_math(source)
    images, archive = collect_images(attachments)
    parsed, reader_warnings = read_pandoc(source, FORMATS[kind], pandoc)
    if kind == "word":
        restore_html_citations(parsed)
    if kind == "markdown":
        extensions["frontMatterKeys"] = list(parsed["meta"])
    elif kind == "word":
        layout = payload.get("layout", {})
        if not isinstance(layout, dict):
            raise ValueError("Choose valid Word layout settings.")
        extensions["layout"] = {key: value for key, value in layout.items()
                                if key in {"template", "tableStyle", "paper", "orientation", "header", "footer", "pageNumbers", "toc"}
                                and (isinstance(value, bool) or isinstance(value, str) and len(value) <= 8192)}
    fingerprint = digest(json.dumps([kind, original, sorted((name, item["path"]) for name, item in images.items())], ensure_ascii=False))
    model = interchange(parsed, kind, fingerprint, extensions, list(archive),
                        native_index(kind, original, tree if kind == "latex" else None))
    features = model["features"]
    for node in walk(parsed):
        if node["t"] in {"RawInline", "RawBlock"}:
            format_name, raw = node["c"]
            if len(unsupported) < 40:
                unsupported.append({"format": format_name, "excerpt": raw[:200]})
        if node["t"] == "Image":
            path = node["c"][2][0]
            if path not in images:
                missing.append(path[:200])
        if node["t"] == "Link":
            path = node["c"][2][0]
            if not re.match(r"^(?:https?://|mailto:|#)", path, re.I):
                warnings.append("Some links lost their local or unsupported destination. Their labels were kept.")
    if unsupported:
        warnings.append("Review native markup omitted from the conversion. It remains in the source document.")
    if missing:
        warnings.append("Some resources were unavailable or unsupported. Review the listed paths.")
    if reader_warnings:
        warnings.append("Pandoc reported source parsing warnings. Review the converted content.")
    if features.get("Cite"):
        warnings.append("Citation keys are carried where supported. Bibliography files and citation formatting require review.")
    blocks = [{"t": block["kind"], **({"c": block["content"]} if block["content"] is not None else {})} for block in model["blocks"]]
    if model["metadata"] and target == "word":
        warnings.append("Word editing does not carry all source metadata. Review title and front matter.")
        # A fragment writer does not render metadata. Preserve visible title and subtitle explicitly.
        headings = []
        for key in ("title", "subtitle", "author", "date"):
            item = model["metadata"].get(key)
            if item and item["t"] == "MetaInlines":
                headings.append({"t": "Para", "c": item["c"]})
            elif key == "author" and item and item["t"] == "MetaList":
                headings.extend({"t": "Para", "c": entry["c"]} for entry in item["c"] if entry["t"] == "MetaInlines")
        blocks = headings + blocks
    if target == "latex" and features.get("BulletList"):
        warnings.append("Review task markers and list styling in the LaTeX source.")
    diagnostics = {}
    ast = {"pandoc-api-version": parsed["pandoc-api-version"], "meta": model["metadata"], "blocks": blocks}
    output = write(json.dumps(ast, ensure_ascii=False), WRITERS[target], pandoc, input_format="json", images=images,
                   image_mode="embed" if target == "word" else "archive", diagnostics=diagnostics).decode("utf-8")
    if diagnostics.get("equationFallback"):
        warnings.append("An equation could not be rendered in the target. Review the original source.")
    used = {path for path in archive if path in output}
    converted = {"html": output, "dirty": True} if target == "word" else {"markdown": output, "images": {
        item["path"]: item["uri"] for item in images.values() if item["path"] in used
    }}
    if target == "latex":
        main = uuid4().hex
        resources = [{"id": uuid4().hex, "path": path, "data": base64.b64encode(archive[path]).decode("ascii")}
                     for path in sorted(used)]
        if features.get("Cite"):
            output = output.replace(r"\end{document}", "\\bibliography{references}\n\\end{document}", 1)
            resources.append({"id": uuid4().hex, "path": "references.bib", "data": "% Add entries for the cited keys.\n"})
        tree = {"version": 1, "imported": True, "main": main,
                "files": [{"id": main, "path": "main.tex", "data": output}, *resources]}
        validate_tree(tree)
        converted = {"latex": tree}
    return {"converted": converted, "sourceFingerprint": fingerprint, "adapterVersion": ADAPTER_VERSION,
            "mappingVersion": MAPPING_VERSION, "warnings": list(dict.fromkeys(warnings)),
            "unsupported": unsupported, "preservedNative": extensions.get("resources", []),
            "missingResources": sorted(set(missing))[:100], "fidelity": {
                "sourceFeatures": features, "omittedMarkup": features.get("RawInline", 0) + features.get("RawBlock", 0),
                **diagnostics,
            }, "interchange": {**model, "blocks": [{key: value for key, value in block.items() if key != "content"}
                                                       for block in model["blocks"]]}}
