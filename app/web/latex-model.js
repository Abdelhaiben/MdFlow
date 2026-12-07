export const latexLimit = 24 * 1024 * 1024;
export const latexTextLimit = 2 * 1024 * 1024;
const figureLimit = 16 * 1024 * 1024;
const encoder = new TextEncoder();
const fileId = /^[a-zA-Z0-9_-]{1,128}$/;
const textExtensions = /\.(?:tex|bib|sty|cls|bst|def|cfg|ltx|tikz|clo)$/i;
const figureExtensions = /\.(?:png|jpe?g|pdf)$/i;
const windowsDevice = /^(?:con|prn|aux|nul|conin\$|conout\$|com[1-9¹²³]|lpt[1-9¹²³]) *(?:\.|$)/i;
const validatedFiles = new WeakMap();

export const isLatexText = path => textExtensions.test(path);
export const latexMain = tree => tree.files.find(file => file.id === tree.main);
export const documentKindName = kind => ({ markdown: "Markdown", word: "Word", latex: "LaTeX" })[kind];

export function latexPath(path) {
  if (typeof path !== "string" || !path || path.length > 240 || path !== path.normalize("NFC") ||
      /[\\:*?"<>|\x00-\x1f\x7f]/.test(path) || path.split("/").some(part => !part || part.length > 128 ||
        part.startsWith(".") || part.trim() !== part || part.endsWith(".") || windowsDevice.test(part))) {
    throw new Error("Use a relative, portable path such as chapters/introduction.tex.");
  }
  return path;
}

export function encodeLatexBytes(bytes) {
  let encoded = "";
  for (let offset = 0; offset < bytes.length; offset += 24576) {
    encoded += btoa(String.fromCharCode(...bytes.subarray(offset, offset + 24576)));
  }
  return encoded;
}

function figureSize(path, data) {
  const size = data.length / 4 * 3 - (data.endsWith("==") ? 2 : data.endsWith("=") ? 1 : 0);
  if (data.length % 4 || size <= 0 || size > figureLimit || /[^A-Za-z0-9+/]/.test(data.replace(/={1,2}$/, ""))) {
    throw new Error("A figure has invalid data or exceeds 16 MB.");
  }
  const header = atob(data.slice(0, 12));
  if (!(/\.png$/i.test(path) ? header.startsWith("\x89PNG\r\n\x1a\n") :
    /\.pdf$/i.test(path) ? header.startsWith("%PDF-") : header.startsWith("\xff\xd8\xff"))) {
    throw new Error("A figure does not match its file extension.");
  }
  return size;
}

export function validateLatexTree(tree) {
  if (!tree || tree.version !== 1 || typeof tree.imported !== "boolean" || !Array.isArray(tree.files) ||
      !tree.files.length || tree.files.length > 256 || Object.keys(tree).some(key => !["version", "imported", "main", "files"].includes(key))) {
    throw new Error("A LaTeX project must contain 1 to 256 files.");
  }
  const ids = new Set(), paths = new Map(), folders = new Map();
  let size = 0;
  for (const file of tree.files) {
    if (!file || typeof file.id !== "string" || !fileId.test(file.id) || ids.has(file.id) || typeof file.data !== "string" ||
        Object.keys(file).some(key => !["id", "path", "data"].includes(key))) throw new Error("Invalid LaTeX project file.");
    const path = latexPath(file.path);
    const key = path.toLowerCase();
    if (paths.has(key) || folders.has(key)) throw new Error("A file or folder already uses that path.");
    ids.add(file.id);
    paths.set(key, path);
    const parts = path.split("/");
    for (let depth = 1; depth < parts.length; depth++) {
      const folder = parts.slice(0, depth).join("/");
      const normalized = folder.toLowerCase();
      if (paths.has(normalized) || folders.has(normalized) && folders.get(normalized) !== folder) {
        throw new Error("Conflicting LaTeX folder paths.");
      }
      folders.set(normalized, folder);
    }
    let bytes = validatedFiles.get(file);
    if (bytes !== undefined) {
      size += bytes;
    } else if (isLatexText(path)) {
      bytes = encoder.encode(file.data).length;
      if (bytes > latexTextLimit || file.data.includes("\0")) throw new Error("Use UTF-8 source files up to 2 MB each.");
      size += bytes;
    } else if (figureExtensions.test(path)) {
      bytes = figureSize(path, file.data);
      size += bytes;
    }
    else throw new Error("Unsupported LaTeX file type: " + path);
    if (size > latexLimit) throw new Error("A LaTeX project can contain up to 24 MB.");
    if (!validatedFiles.has(file)) validatedFiles.set(Object.freeze(file), bytes);
  }
  if (!/\.tex$/i.test(latexMain(tree)?.path || "")) throw new Error("Choose a .tex file as the main document.");
  return tree;
}

export function createLatexTree(files, mainPath, imported = false) {
  const records = files.map(({ path, data }) => ({ id: crypto.randomUUID(), path, data }));
  return validateLatexTree({ version: 1, imported, main: records.find(file => file.path === mainPath)?.id, files: records });
}

export function changeLatexFile(tree, id, change) {
  if (id && !tree.files.some(file => file.id === id)) throw new Error("The source file is unavailable.");
  if (change === null && tree.main === id) throw new Error("Set another main file before deleting this one.");
  const files = id ? tree.files.flatMap(file => file.id !== id ? [file] : change ? [{ ...file, ...change }] : []) :
    [...tree.files, { ...change, id: crypto.randomUUID() }];
  return validateLatexTree({ ...tree, files });
}

// Strip real comments while retaining escaped percent signs and source line numbers.
export const texLine = text => text.replace(/(^|[^\\])((?:\\\\)*)%.*$/, "$1$2");

export function latexOutline(tree) {
  const levels = ["part", "chapter", "section", "subsection", "subsubsection"];
  return tree.files.filter(file => /\.(?:tex|ltx)$/i.test(file.path)).flatMap(file =>
    file.data.split("\n").flatMap((line, index) => [...texLine(line).matchAll(
      /\\(part|chapter|section|subsection|subsubsection)\*?(?:\s*\[[^\]]*\])?\s*\{((?:\\.|[^{}]|\{[^{}]*\})*)\}/g,
    )].map(match => ({ id: file.id, path: file.path, line: index + 1, level: levels.indexOf(match[1]), title: match[2] }))));
}

export function latexKeys(tree) {
  const labels = new Set(), citations = new Set();
  for (const { path, data } of tree.files) {
    if (!isLatexText(path)) continue;
    const text = data.split("\n").map(texLine).join("\n");
    if (/\.bib$/i.test(path)) {
      for (const match of text.matchAll(/@(?!string\b|preamble\b|comment\b)[a-z]+\s*[{(]\s*([^,\s]+)\s*,/gi)) citations.add(match[1]);
    } else {
      for (const match of text.matchAll(/\\label\s*\{([^{}\s]+)\}/g)) labels.add(match[1]);
    }
  }
  return { labels: [...labels], citations: [...citations] };
}
