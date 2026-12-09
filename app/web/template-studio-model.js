import { documentId, isTimestamp } from "./document-model.js";
import { changeLatexFile, latexMain, validateLatexTree } from "./latex-model.js";
import { latexBody, latexVisualDocument } from "./latex-visual-model.js";

export const studioVersion = 1;
export const studioArchiveLimit = 24 * 1024 * 1024;
const wordLimit = 10 * 1024 * 1024;
const margins = ["top", "right", "bottom", "left"];

export function validateStudioTemplate(value) {
  if (!value || value.version !== studioVersion || !["word", "latex"].includes(value.kind) ||
      !["native", "profile"].includes(value.mode) || typeof value.name !== "string" || !value.name.trim() || value.name.length > 100 ||
      !/^[a-f0-9]{64}$/.test(value.sourceFingerprint) || !isTimestamp(value.createdAt) || !isTimestamp(value.updatedAt) ||
      value.createdAt > value.updatedAt || !Array.isArray(value.diagnostics) || value.diagnostics.length > 100 ||
      value.diagnostics.some(item => typeof item !== "string" || item.length > 1024) ||
      !value.profile || !value.design || !value.capabilities || typeof value.capabilities.native !== "boolean" ||
      typeof value.capabilities.profile !== "boolean" || JSON.stringify(value).length > 1024 * 1024) {
    throw new Error("Invalid template package metadata.");
  }
  documentId(value.id);
  if (value.projectId != null) documentId(value.projectId);
  return value;
}

export function validateStudioResource(resource, kind) {
  if (!resource || !(resource.original instanceof Blob) || !resource.original.size ||
      resource.original.size > (kind === "word" ? wordLimit : studioArchiveLimit) ||
      typeof resource.filename !== "string" || !resource.filename || resource.filename.length > 255 ||
      ! (kind === "word" ? /\.(?:docx|dotx)$/i : /\.(?:tex|zip)$/i).test(resource.filename)) {
    throw new Error("The original template package is unavailable or invalid.");
  }
  if (kind === "latex") validateLatexTree(resource.tree);
  return resource;
}

const font = /^[\p{L}\p{N} .()-]{1,60}$/u;
export function profileTokens(kind, profile, design) {
  if (kind === "word") {
    const title = design.styles?.Title;
    const last = design.sections?.at(-1);
    return {
      body: profile.body, bodySize: profile.bodySize, heading: profile.heading, headingSize: profile.headingSize,
      title: title?.rFonts?.ascii || profile.heading, titleSize: Number(title?.sz?.val) / 2 || profile.headingSize,
      accent: profile.accent, spacing: profile.spacing, ...Object.fromEntries(margins.map(key => [key, profile[key]])),
      paper: Number(last?.page?.width) * Number(last?.page?.height) >= 198000000 ? "A4" : "Letter",
      orientation: last?.page?.orientation === "landscape" ? "landscape" : "portrait",
      tableStyle: profile.tableStyle || "default", header: profile.header, footer: profile.footer, pageNumbers: profile.pageNumbers,
    };
  }
  const declarations = design.declarations || {};
  const geometry = (declarations.geometry?.[0]?.value || declarations.usepackage?.find(row => row.value.includes("{geometry}"))?.value || "");
  const classOptions = declarations.documentclass?.[0]?.value || "";
  const matchedFont = /^\{([^{}]+)\}/.exec(declarations.setmainfont?.[0]?.value || "")?.[1];
  const dimensions = {};
  const units = { in: 1, cm: 1 / 2.54, mm: 1 / 25.4, pt: 1 / 72.27 };
  function measure(key) {
    const match = new RegExp("\\b" + key + "\\s*=\\s*(\\d+(?:\\.\\d+)?)\\s*(in|cm|mm|pt)\\b").exec(geometry);
    return match ? Math.round(Number(match[1]) * units[match[2]] * 100) / 100 : undefined;
  }
  for (const key of margins) dimensions[key] = Number.isFinite(profile[key]) ? profile[key] : measure(key) ?? measure("margin");
  return { body: font.test(matchedFont || "") ? matchedFont : undefined,
    bodySize: Number(/\b(10|11|12)pt\b/.exec(classOptions)?.[1]) || undefined,
    ...dimensions, paper: /\ba4paper\b/.test(classOptions + geometry) ? "A4" : "Letter",
    orientation: /\blandscape\b/.test(classOptions + geometry) ? "landscape" : "portrait" };
}

export function toWordProfile(template) {
  const tokens = profileTokens(template.kind, template.profile, template.design);
  return {
    name: template.name.slice(0, 60), body: font.test(tokens.body || "") ? tokens.body : "Calibri",
    heading: font.test(tokens.heading || "") ? tokens.heading : "Calibri", bodySize: tokens.bodySize || 11,
    headingSize: tokens.headingSize || 24, accent: tokens.accent || "#184688", spacing: tokens.spacing || 1.15,
    ...Object.fromEntries(margins.map(key => [key, Math.max(.25, Math.min(2, tokens[key] || 1))])),
    tableStyle: tokens.tableStyle || "default", header: tokens.header || "", footer: tokens.footer || "",
    pageNumbers: Boolean(tokens.pageNumbers), logo: "",
  };
}

export function applyLatexProfile(tree, tokens) {
  const main = latexMain(tree);
  const bounds = latexBody(main.data);
  if (!bounds) throw new Error("Open Source to apply settings to a document without a verified body.");
  const option = margins.flatMap(key => Number.isFinite(tokens[key]) && tokens[key] >= .1 && tokens[key] <= 4
    ? [key + "=" + tokens[key] + "in"] : []);
  if (!option.length) throw new Error("This profile has no portable LaTeX margin values.");
  const before = main.data.slice(0, bounds.from - "\\begin{document}".length);
  const rest = main.data.slice(before.length);
  const declaration = /^([ \t]*\\usepackage)(?:\[([^\]\r\n]*)\])?\{geometry\}([ \t]*(?:%[^\r\n]*)?)$/gm;
  const matches = [...before.matchAll(declaration)];
  if (matches.length > 1 || /\\geometry\s*\{/.test(before) ||
      !matches.length && /\\(?:usepackage|RequirePackage)(?:\[[^\]]*\])?\{[^}]*\bgeometry\b/.test(before)) {
    throw new Error("The current geometry setup needs a manual edit in Source.");
  }
  let updated;
  if (!matches.length) updated = before + "\\usepackage[" + option.join(",") + "]{geometry}\n";
  else {
    const existing = (matches[0][2] || "").split(",").map(value => value.trim()).filter(Boolean);
    if (existing.some(value => /[{}\\]/.test(value))) throw new Error("The current geometry options need a manual edit in Source.");
    const kept = existing.filter(value => !margins.includes(value.split("=")[0].trim()) && !/^(?:margin|hmargin|vmargin)\s*=/.test(value));
    updated = before.replace(declaration, (_, command, _options, comment) => command + "[" + [...kept, ...option].join(",") + "]{geometry}" + comment);
  }
  return changeLatexFile(tree, main.id, { data: updated + rest });
}

const marker = /^([ \t]*%+\s*MDFLOW CONTENT (START|END)[ \t]*\r?)$/gm;
function bodyRegion(source) {
  const bounds = latexBody(source);
  if (!bounds) throw new Error("The main file needs a verified document body.");
  const body = source.slice(bounds.from, bounds.to);
  const marks = [...body.matchAll(marker)];
  if (marks.length) {
    if (marks.length !== 2 || marks[0][2] !== "START" || marks[1][2] !== "END") {
      throw new Error("Use one matched pair of MDFLOW CONTENT START and MDFLOW CONTENT END markers.");
    }
    return { from: bounds.from + marks[0].index + marks[0][0].length, to: bounds.from + marks[1].index, marked: true };
  }
  return { ...bounds, marked: false };
}

export function instantiateLatex(templateTree, content, keepExample = false) {
  validateLatexTree(templateTree);
  if (keepExample) return validateLatexTree({ ...templateTree, imported: true });
  const main = latexMain(templateTree);
  const region = bodyRegion(main.data);
  if (!region.marked && latexVisualDocument(main, true).blocks.some(block => block.kind === "opaque" && block.from >= region.from)) {
    throw new Error("Keep the example content, or add content markers in Source before importing a template with source-only body blocks.");
  }
  return changeLatexFile({ ...templateTree, imported: true }, main.id, {
    data: main.data.slice(0, region.from) + "\n" + content + "\n" + main.data.slice(region.to),
  });
}

const cover = /^(\s*(?:\\maketitle\b|\\begin\{titlepage\}[\s\S]*?\\end\{titlepage\}))(?=\s|$)/;
export function applyLatexNative(current, template, replaceCover) {
  const previous = latexMain(current), templateMain = latexMain(template);
  const currentBounds = latexBody(previous.data), templateBounds = latexBody(templateMain.data);
  if (!currentBounds || !templateBounds || previous.path.split("/").slice(0, -1).join("/") !==
      templateMain.path.split("/").slice(0, -1).join("/")) {
    throw new Error("Review the main file locations and document boundaries in Source before combining the template and document.");
  }
  const begin = "\\begin{document}".length;
  const preamble = templateMain.data.slice(0, templateBounds.from - begin);
  const native = previous.data.slice(0, currentBounds.from - begin);
  const currentPackages = [...native.matchAll(/^\\(?:usepackage|RequirePackage)(?:\[([^\]\n]*)\])?\{([^{}\n]+)\}\s*$/gm)];
  const templatePackages = [...preamble.matchAll(/^\\(?:usepackage|RequirePackage)(?:\[([^\]\n]*)\])?\{([^{}\n]+)\}\s*$/gm)];
  if (currentPackages.some(row => templatePackages.some(peer =>
    row[2].split(",").some(name => peer[2].split(",").includes(name)) && !(row[1] === peer[1] && row[2] === peer[2])))) {
    throw new Error("The current document and template configure a package differently. Review in Source or use extracted margins.");
  }
  let priorPreamble = (native.startsWith(preamble + "\n") ? native.slice(preamble.length + 1) : native)
    .replace(/^[ \t]*\\documentclass(?:\[[^\]\r\n]*\])?\{[^{}\r\n]*\}[ \t]*(?:\r?\n|$)/m, "")
    .replace(/^\\(?:usepackage|RequirePackage)(?:\[([^\]\n]*)\])?\{([^{}\n]+)\}\s*$/gm,
      (whole, options, names) => templatePackages.some(row => options === row[1] && names === row[2]) ? "" : whole);
  const templateRegion = bodyRegion(templateMain.data);
  let body = previous.data.slice(currentBounds.from, currentBounds.to);
  const templateBody = templateMain.data.slice(templateBounds.from, templateBounds.to);
  const templateCover = cover.exec(templateBody)?.[1] || "";
  if (replaceCover && !templateCover && !templateRegion.marked) throw new Error("The template has no verified cover to replace.");
  if (replaceCover) {
    body = body.replace(cover, "");
    priorPreamble = priorPreamble.replace(/^[ \t]*\\(title|author|date)\{[^{}%\r\n]*\}[ \t]*(?:\r?\n|$)/gm,
      (whole, key) => new RegExp("^[ \\t]*\\\\" + key + "\\{", "m").test(preamble) ? "" : whole);
  }
  const keptFront = templateRegion.marked && replaceCover ? templateMain.data.slice(templateBounds.from, templateRegion.from) :
    replaceCover ? templateCover : "";
  const keptBack = templateRegion.marked && replaceCover ? templateMain.data.slice(templateRegion.to, templateBounds.to) : "";
  const data = preamble + "\n" + priorPreamble + "\\begin{document}\n" + keptFront + "\n" + body + "\n" + keptBack +
    previous.data.slice(currentBounds.to);
  const files = [...current.files];
  for (const candidate of template.files.filter(file => file.id !== template.main)) {
    const found = files.find(file => file.path.toLowerCase() === candidate.path.toLowerCase());
    if (found && (found.path !== candidate.path || found.data !== candidate.data)) throw new Error("Both projects contain different files at " + candidate.path + ".");
    if (!found) files.push({ ...candidate, id: crypto.randomUUID() });
  }
  return changeLatexFile(validateLatexTree({ ...current, imported: true, files }), previous.id, { data });
}
