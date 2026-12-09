import { validateLatexTree } from "./latex-model.js";

export const documentSchema = 2;
export const latexDocumentSchema = 3;
export const documentSchemaFor = kind => kind === "latex" ? latexDocumentSchema : documentSchema;
export const assetLimit = 64 * 1024 * 1024;
const contentLimit = 64 * 1024 * 1024;
const imageLimit = 16 * 1024 * 1024;
const referenceLimit = 512;
const imageURI = /^data:(image\/(?:png|jpeg));base64,([A-Za-z0-9+/]+={0,2})$/;
const base64Alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
const assetURI = /^mdflow-asset:([a-f0-9]{64})$/;
const imageTag = /<img\b(?:[^"'<>]|"[^"]*"|'[^']*')*>/gi;
const attribute = /\s+([^\s"'<>/=]+)\s*=\s*(["'])(.*?)\2/gs;
const layoutFields = ["tableStyle", "paper", "orientation", "header", "footer"];
const layoutFlags = ["toc", "pageNumbers"];
const templateFields = ["studioTemplate", "studioMode", "studioProfile"];
const importFields = ["source", "sourceDocument", "originalName"];
const diagnosticCounts = ["equationFallback", "missingImages"];
const diagnosticFlags = ["trackedChanges", "comments", "wordScanIncomplete"];

function record(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function reject(message) {
  throw new DOMException(message, "DataError");
}

export function documentId(id) {
  if (typeof id !== "string" || !/^[\w:.-]{1,128}$/.test(id)) reject("Invalid document identifier.");
  return id;
}

export function documentName(name) {
  if (typeof name !== "string" || name.length > 1024) reject("Invalid document name.");
  return name;
}

function optionalFields(input, strings, flags) {
  const output = {};
  for (const key of strings) {
    if (input[key] == null) continue;
    if (typeof input[key] !== "string" || input[key].length > 8192) reject("Invalid document settings.");
    output[key] = input[key];
  }
  for (const key of flags) {
    if (input[key] == null) continue;
    if (typeof input[key] !== "boolean") reject("Invalid document settings.");
    output[key] = input[key];
  }
  return output;
}

function diagnostics(value = {}) {
  if (!record(value)) reject("Invalid document diagnostics.");
  const result = optionalFields(value, [], diagnosticFlags);
  for (const key of diagnosticCounts) {
    if (value[key] == null) continue;
    if (!Number.isSafeInteger(value[key]) || value[key] < 0) reject("Invalid document diagnostic count.");
    result[key] = value[key];
  }
  return result;
}

export function isTimestamp(value) {
  return Number.isSafeInteger(value) && value >= 0 && value <= 8.64e15;
}

export function validateDocument(document) {
  if (!record(document) || !(document.kind === "latex" ? document.schema === latexDocumentSchema : [1, documentSchema].includes(document.schema))) {
    reject("Unsupported document schema.");
  }
  if (document.schema >= 2 && typeof document.favorite !== "boolean") reject("Invalid favorite state.");
  documentId(document.id);
  documentName(document.name);
  if (!["markdown", "word", "latex"].includes(document.kind)) reject("Invalid document type.");
  if (typeof document.content !== "string" || document.content.length > contentLimit) reject("Document content exceeds the local storage limit or is invalid.");
  if (!isTimestamp(document.createdAt) || !isTimestamp(document.updatedAt) || document.createdAt > document.updatedAt ||
      !Number.isSafeInteger(document.revision) || document.revision < 1) reject("Invalid document revision.");
  if (!record(document.settings) || !record(document.details)) reject("Invalid document settings.");
  optionalFields(document.settings, ["template", ...layoutFields, ...templateFields], layoutFlags);
  optionalFields(document.details, importFields, ["starter", "dirty", "imported", "autoName"]);
  if (document.details.diagnostics != null) diagnostics(document.details.diagnostics);
  if (!Array.isArray(document.references) || document.references.length > referenceLimit || !Array.isArray(document.assetIds)) reject("Invalid document asset list.");
  const unique = new Set();
  const targets = new Set();
  for (const reference of document.references) {
    if (!Array.isArray(reference) || reference.length !== 2 || typeof reference[0] !== "string" ||
        !reference[0] || reference[0].length > 8192 || typeof reference[1] !== "string" ||
        !/^[a-f0-9]{64}$/.test(reference[1]) || targets.has(reference[0])) reject("Invalid document asset reference.");
    targets.add(reference[0]);
    unique.add(reference[1]);
  }
  if (document.assetIds.length !== unique.size || document.assetIds.some(id => !unique.delete(id))) reject("Inconsistent document asset index.");
  if (document.kind === "latex") {
    if (document.references.length) reject("Invalid LaTeX document record.");
    validateLatexTree(JSON.parse(document.content));
  }
  return document;
}

export function validateArchiveDocument(document) {
  validateDocument(document);
  const settings = optionalFields(document.settings, ["template", ...layoutFields, ...templateFields], layoutFlags);
  const details = optionalFields(document.details, importFields, ["starter", "dirty", "imported", "autoName"]);
  if (document.details.diagnostics != null) details.diagnostics = diagnostics(document.details.diagnostics);
  return { ...document, settings, details };
}

function replaceImageSources(html, replace) {
  return html.replace(imageTag, tag => tag.replace(attribute, (value, name, quote, src) =>
    name.toLowerCase() === "src" ? value.slice(0, -src.length - 1) + replace(src) + quote : value));
}

function assetBytes(uri) {
  if (typeof uri !== "string" || uri.length > Math.ceil(imageLimit / 3) * 4 + 32) reject("Stored image exceeds the local storage limit.");
  const match = imageURI.exec(uri);
  if (!match) reject("Stored image is not a local PNG or JPEG.");
  const encoded = match[2];
  const padding = encoded.endsWith("==") ? 2 : encoded.endsWith("=") ? 1 : 0;
  if (encoded.length % 4 || padding && (base64Alphabet.indexOf(encoded.at(-1 - padding)) & (padding === 2 ? 15 : 3))) {
    reject("Stored image data is not in the supported encoding.");
  }
  let bytes;
  try { bytes = Uint8Array.from(atob(encoded), char => char.charCodeAt(0)); }
  catch { reject("Invalid stored image data."); }
  const png = match[1] === "image/png";
  const signature = png ? [137, 80, 78, 71, 13, 10, 26, 10] : [255, 216, 255];
  if (bytes.length > imageLimit || !signature.every((byte, index) => bytes[index] === byte)) reject("Invalid stored image data.");
  return { bytes, mime: match[1] };
}

export async function prepareImage(uri, filename) {
  const { bytes, mime } = assetBytes(uri);
  const hash = await crypto.subtle.digest("SHA-256", bytes);
  const id = Array.from(new Uint8Array(hash), value => value.toString(16).padStart(2, "0")).join("");
  return { id, mime, filename: filename.slice(0, 255), size: bytes.length, blob: new Blob([bytes], { type: mime }) };
}

export function validateAsset(asset, id) {
  if (!record(asset) || asset.id !== id || !["image/jpeg", "image/png"].includes(asset.mime) ||
      !(asset.blob instanceof Blob) || asset.blob.type !== asset.mime || asset.blob.size !== asset.size ||
      !Number.isSafeInteger(asset.size) || asset.size < 1 || asset.size > imageLimit ||
      typeof asset.filename !== "string" || asset.filename.length > 255) reject("Invalid saved image record.");
  return asset;
}

export async function prepareDocument(kind, draft, id, date = Date.now()) {
  if (!record(draft) || !["markdown", "word", "latex"].includes(kind)) reject("Invalid document draft.");
  let content = kind === "latex" ? JSON.stringify(validateLatexTree(draft.latex)) : draft[kind === "markdown" ? "markdown" : "html"];
  if (typeof content !== "string" || content.length > contentLimit) reject("Document content exceeds the local storage limit or is invalid.");
  const references = [];
  const assets = new Map();
  const byURL = new Map();
  let bytes = 0;
  async function attach(name, uri) {
    if (references.length >= referenceLimit) reject("The document has too many stored image references.");
    if (!byURL.has(uri)) {
      const asset = await prepareImage(uri, name.split("/").at(-1));
      if (!assets.has(asset.id)) {
        bytes += asset.size;
        if (bytes > assetLimit) reject("The document exceeds the local image storage limit.");
        assets.set(asset.id, asset);
      }
      byURL.set(uri, asset.id);
    }
    references.push([name, byURL.get(uri)]);
  }
  if (kind === "markdown" && draft.images != null) {
    if (!record(draft.images)) reject("Invalid Markdown image list.");
    for (const [name, uri] of Object.entries(draft.images)) await attach(name, uri);
  }
  if (kind === "word") {
    const embedded = new Set();
    replaceImageSources(content, uri => {
      if (/^data:image\/(?:png|jpeg);/i.test(uri)) embedded.add(uri);
      return uri;
    });
    for (const uri of embedded) {
      const extension = uri.startsWith("data:image/png") ? "png" : "jpg";
      await attach("image-" + (references.length + 1) + "." + extension, uri);
    }
    if (byURL.size) content = replaceImageSources(content, uri => byURL.has(uri) ? "mdflow-asset:" + byURL.get(uri) : uri);
  }
  const settings = optionalFields(draft, ["template", ...layoutFields, ...templateFields], layoutFlags);
  const details = optionalFields(draft, importFields, ["starter", "dirty", "imported", "autoName"]);
  if (kind === "word" && draft.diagnostics != null) details.diagnostics = diagnostics(draft.diagnostics);
  const document = validateDocument({
    schema: documentSchemaFor(kind), id, kind, name: draft.name == null ? "Document" : draft.name,
    content, settings, details, references, assetIds: [...assets.keys()], createdAt: date, updatedAt: date, revision: 1,
    favorite: false,
  });
  return { document, assets };
}

export async function resolveDocument(document, assets) {
  validateDocument(document);
  const urls = new Map();
  const missingAssets = new Set();
  for (const id of document.assetIds) {
    const asset = assets.get(id);
    if (!asset) { missingAssets.add(id); continue; }
    validateAsset(asset, id);
    const bytes = new Uint8Array(await asset.blob.arrayBuffer());
    // Encode in multiples of three so adjacent Base64 chunks need no padding.
    let base64 = "";
    for (let offset = 0; offset < bytes.length; offset += 24576) {
      base64 += btoa(String.fromCharCode(...bytes.subarray(offset, offset + 24576)));
    }
    urls.set(id, "data:" + asset.mime + ";base64," + base64);
  }
  const draft = { name: document.name, ...document.settings, ...document.details };
  if (document.kind === "markdown") {
    draft.markdown = document.content;
    draft.images = Object.fromEntries(document.references.filter(([, id]) => urls.has(id)).map(([path, id]) => [path, urls.get(id)]));
  } else if (document.kind === "latex") {
    draft.latex = JSON.parse(document.content);
  } else {
    draft.html = replaceImageSources(document.content, uri => {
      const match = assetURI.exec(uri);
      if (!match) return uri;
      if (!urls.has(match[1])) missingAssets.add(match[1]);
      return urls.get(match[1]) || uri;
    });
  }
  return { draft, missingAssets: [...missingAssets] };
}
