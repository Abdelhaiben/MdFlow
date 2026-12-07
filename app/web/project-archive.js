import { prepareDocument, prepareImage, resolveDocument, validateArchiveDocument } from "./document-model.js";
import { archiveLimit, customTemplate, publishingPreset, validateProject } from "./project-model.js";
import { readDiagnostics } from "./conversion-diagnostics.js";
import { sanitizeProjectWord } from "./word-editor.js";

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

export async function exportArchive(request, snapshot) {
  const { project, presets, templates, documents, assets } = snapshot;
  const size = [...assets.values()].reduce((total, file) => total + file.size, 0) +
    new TextEncoder().encode(JSON.stringify({ documents, templates })).length;
  if (size > archiveLimit) throw new Error("A project archive can contain up to 32 MB.");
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
  const version = portable.some(row => row.kind === "latex") ? 2 : 1;
  const response = await request("project/export", { version, project, presets: portablePresets, templates, documents: portable, assets: images });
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

export function archiveSummary({ documents, presets, templates, project }, assetCount) {
  const count = kind => documents.filter(row => row.kind === kind).length;
  const latex = count("latex");
  const counts = [project.name, count("markdown") + " Markdown", count("word") + " Word",
    ...(latex ? [latex + " LaTeX"] : []),
    assetCount + " attachments", Object.keys(templates).length + " templates", presets.length + " presets"].join(" · ");
  const names = documents.slice(0, 4).map(row => row.name.slice(0, 60));
  const unavailable = [...documents.map(row => row.settings.template), ...presets.map(item => item.template)]
    .some(template => missingTemplate(template, templates));
  return counts + (names.length ? ". Includes " + names.join(", ") + (documents.length > 4 ? ", and others" : "") : "") +
    (unavailable ? ". Unavailable templates use Modern in the exported copy." : "");
}
