import { prepareDocument, prepareImage, resolveDocument, validateArchiveDocument } from "./document-model.js";
import { archiveLimit, customTemplate, publishingPreset, validateProject } from "./project-model.js";
import { readDiagnostics } from "./conversion-diagnostics.js";
import { sanitizeProjectWord } from "./word-editor.js";
import { sha256, validateFamily } from "./bridge-family.js";
import { validateStudioResource, validateStudioTemplate } from "./template-studio-model.js";
import { validWordOriginal, wordCurrentFile, wordOriginalLimit } from "./word-original.js";

function missingTemplate(id, templates) {
  return typeof id === "string" && customTemplate.test(id) && !Object.hasOwn(templates, id);
}

function dataURL(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(new Error("A project image could not be read."));
    reader.readAsDataURL(blob);
  });
}

function decodePackage(encoded) {
  const parts = [];
  for (let offset = 0; offset < encoded.length; offset += 32768) {
    parts.push(Uint8Array.from(atob(encoded.slice(offset, offset + 32768)), char => char.charCodeAt(0)));
  }
  return new Blob(parts, { type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" });
}

export async function exportArchive(request, snapshot) {
  const { project, presets, templates, documents, assets, families = [], studioTemplates = [], wordOriginals = new Map() } = snapshot;
  let size = [...assets.values()].reduce((total, file) => total + file.size, 0) +
    studioTemplates.reduce((total, row) => total + row.resource.original.size, 0) +
    new TextEncoder().encode(JSON.stringify({ documents, templates })).length;
  const packages = new Map();
  async function nativePackage(blob) {
    const hash = await sha256(await blob.arrayBuffer());
    if (!packages.has(hash)) {
      size += blob.size;
      if (size > archiveLimit) throw new Error("This archive exceeds 32 MB. Export large Word documents as DOCX files.");
      packages.set(hash, blob);
    }
    return hash;
  }
  if (size > archiveLimit) throw new Error("A project archive can contain up to 32 MB.");
  const wordDocuments = [];
  for (const [id, resource] of wordOriginals) {
    if (!validWordOriginal(resource)) throw new Error("A saved native Word package is unavailable.");
    const original = await nativePackage(resource.file);
    const current = resource.edited ? await nativePackage(wordCurrentFile(resource)) : original;
    wordDocuments.push({ id, filename: resource.name, original, current, baseline: resource.baseline, design: resource.design ?? null });
  }
  const ids = new Set(documents.map(row => row.id));
  const portable = documents.map(row => {
    const settings = { ...row.settings };
    if (missingTemplate(settings.template, templates)) settings.template = "modern";
    const details = { ...row.details };
    if (details.sourceDocument && !ids.has(details.sourceDocument)) {
      delete details.sourceDocument;
      delete details.source;
    }
    return { ...row, settings, details };
  });
  const portablePresets = presets.map(preset => missingTemplate(preset.template, templates) ? { ...preset, template: "modern" } : preset);
  const images = Object.fromEntries(await Promise.all([...assets].map(async ([id, asset]) => [id, await dataURL(asset.blob)])));
  for (const row of portable) {
    if (row.kind !== "markdown" || !row.content.includes("![")) continue;
    const attachments = Object.fromEntries(row.references.map(([path, hash]) => [path, images[hash]]));
    const preview = await request("preview", { markdown: row.content, images: attachments });
    if (readDiagnostics(preview).missingImages) throw new Error("Attach the missing images in “" + row.name + "” before exporting.");
    await preview.body?.cancel();
  }
  const native = await Promise.all(studioTemplates.map(async ({ template, resource }) => ({
    template, filename: resource.filename, original: (await dataURL(resource.original)).split(",")[1],
  })));
  const version = wordDocuments.length ? 4 : families.length || native.length ? 3 : portable.some(row => row.kind === "latex") ? 2 : 1;
  const wordPackages = Object.fromEntries(await Promise.all([...packages].map(async ([hash, blob]) =>
    [hash, (await dataURL(blob)).split(",")[1]])));
  const response = await request("project/export", { version, project, presets: portablePresets, templates, documents: portable,
    assets: images, ...(version >= 3 ? { families, ...(native.length ? { studioTemplates: native } : {}) } : {}),
    ...(version === 4 ? { wordDocuments, wordPackages } : {}) });
  return response.blob();
}

export async function inspectArchive(request, file) {
  if (file.size > archiveLimit) throw new Error("Choose an MdFlow archive up to 32 MB.");
  const response = await request("project/import", file, undefined, "application/zip");
  const archive = await response.json();
  validateProject(archive.project);
  for (const preset of archive.presets) publishingPreset(preset);
  const files = new Map();
  for (const [id, data] of Object.entries(archive.assets)) {
    const image = await prepareImage(data, "image");
    if (id !== image.id) throw new Error("An archive image failed its checksum.");
    files.set(id, image);
  }
  archive.documents = archive.documents.map(validateArchiveDocument);
  const records = new Map(archive.documents.map(row => [row.id, row]));
  if (archive.version === 4) {
    const referenced = new Set(archive.wordDocuments.flatMap(row => [row.original, row.current]));
    const packages = new Map();
    let size = 0;
    for (const hash of referenced) {
      const encoded = archive.wordPackages?.[hash];
      if (typeof encoded !== "string" || encoded.length > Math.ceil(wordOriginalLimit / 3) * 4) throw new Error("A native Word package is missing or too large.");
      const blob = decodePackage(encoded);
      size += blob.size;
      if (size > archiveLimit || await sha256(await blob.arrayBuffer()) !== hash) throw new Error("A native Word package failed its size or checksum check.");
      packages.set(hash, blob);
    }
    if (Object.keys(archive.wordPackages).length !== referenced.size) throw new Error("The archive has unrelated native Word packages.");
    archive.wordOriginals = new Map();
    for (const row of archive.wordDocuments) {
      const resource = { version: 1, name: row.filename, file: packages.get(row.original),
        ...(row.current !== row.original ? { edited: packages.get(row.current) } : {}),
        baseline: row.baseline, ...(row.design ? { design: row.design } : {}) };
      if (records.get(row.id)?.kind !== "word" || archive.wordOriginals.has(row.id) || !validWordOriginal(resource))
        throw new Error("Invalid native Word entry in the archive.");
      archive.wordOriginals.set(row.id, resource);
    }
    delete archive.wordPackages;
  }
  for (const family of archive.families ?? []) validateFamily(family, records);
  if (archive.studioTemplates) archive.studioTemplates = archive.studioTemplates.map(({ template, filename, original, tree }) => {
    const parts = [];
    for (let offset = 0; offset < original.length; offset += 32768) {
      parts.push(Uint8Array.from(atob(original.slice(offset, offset + 32768)), char => char.charCodeAt(0)));
    }
    return { template: validateStudioTemplate(template),
      resource: validateStudioResource({ filename, original: new Blob(parts), tree }, template.kind) };
  });
  for (const row of archive.documents) {
    if (row.kind === "word") {
      const template = document.createElement("template");
      template.innerHTML = row.content;
      for (const image of template.content.querySelectorAll("img[src]")) {
        const source = image.getAttribute("src");
        if (source && (!source.startsWith("mdflow-asset:") || !row.assetIds.includes(source.slice("mdflow-asset:".length)))) {
          throw new Error("A Word image is not declared in the archive.");
        }
      }
    }
    const { draft, missingAssets } = await resolveDocument(row, files);
    if (missingAssets.length) throw new Error("The archive is missing a document attachment.");
    if (row.kind !== "word") continue;
    const safeHTML = sanitizeProjectWord(draft.html);
    const { document: prepared, assets } = await prepareDocument("word", { ...draft, html: safeHTML }, row.id);
    row.content = prepared.content;
    row.references = prepared.references;
    row.assetIds = prepared.assetIds;
    for (const [id, file] of assets) if (!files.has(id)) files.set(id, file);
  }
  const referenced = new Set(archive.documents.flatMap(row => row.assetIds));
  for (const id of files.keys()) if (!referenced.has(id)) files.delete(id);
  return { archive, files };
}

export function archiveSummary({ documents, presets, templates, project, families = [], studioTemplates = [], wordOriginals = new Map() }, assetCount) {
  const count = kind => documents.filter(row => row.kind === kind).length;
  const latex = count("latex");
  const counts = [project.name, count("markdown") + " Markdown", count("word") + " Word",
    ...(latex ? [latex + " LaTeX"] : []),
    assetCount + " attachments", (Object.keys(templates).length + studioTemplates.length) + " templates", presets.length + " presets",
    ...(families.length ? [families.length + " document families"] : [])].join(" · ");
  const names = documents.slice(0, 4).map(row => row.name.slice(0, 60));
  const unavailable = [...documents.map(row => row.settings.template), ...presets.map(item => item.template)]
    .some(template => missingTemplate(template, templates));
  return counts + (names.length ? ". Includes " + names.join(", ") + (documents.length > 4 ? ", and others" : "") : "") +
    (unavailable ? ". Unavailable templates use Modern in the exported copy." : "") +
    (wordOriginals.size ? ". Includes " + wordOriginals.size + " native Word packages and their imported originals." : "") +
    (studioTemplates.length ? ". Includes original Word or LaTeX template files and their example content." : "");
}
