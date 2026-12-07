import { documentId } from "./document-model.js";

export const builtInTemplates = ["modern", "business", "academic", "classic", "minimal", "none"];
export const customTemplate = /^custom-[a-zA-Z0-9_.:-]{1,100}$/;
export const archiveLimit = 32 * 1024 * 1024;

export function projectName(value) {
  if (typeof value !== "string" || !value.trim() || value.length > 100 || /[\u0000-\u001f\u007f]/.test(value)) {
    throw new Error("Enter a name of up to 100 characters.");
  }
  return value.trim();
}

export function publishingPreset(input) {
  if (!input || typeof input !== "object") throw new Error("Invalid publishing preset.");
  const { template, paper, orientation, tableStyle, header, footer, pageNumbers, toc } = input;
  if (typeof template !== "string" || (!builtInTemplates.includes(template) && !customTemplate.test(template)) ||
      !["Letter", "A4"].includes(paper) || !["portrait", "landscape"].includes(orientation) ||
      !["", "default", "striped", "accent"].includes(tableStyle) ||
      [header, footer].some(value => typeof value !== "string" || value.length > 100 || /[\u0000-\u001f\u007f]/.test(value)) ||
      typeof pageNumbers !== "boolean" || typeof toc !== "boolean") throw new Error("Invalid publishing settings.");
  return { name: projectName(input.name), template, paper, orientation, tableStyle, header, footer, pageNumbers, toc };
}

export function validateProject(project) {
  if (!project || typeof project !== "object") throw new Error("Invalid project.");
  const { id, name, defaultPreset } = project;
  return { id: documentId(id), name: projectName(name), defaultPreset: defaultPreset == null ? null : documentId(defaultPreset) };
}

export function uniqueProjectName(name, projects) {
  const used = new Set(projects.map(project => project.name.toLowerCase()));
  if (!used.has(name.toLowerCase())) return name;
  for (let i = 2; ; i++) {
    const suffix = " (" + i + ")";
    const candidate = name.slice(0, 100 - suffix.length).trimEnd() + suffix;
    if (!used.has(candidate.toLowerCase())) return candidate;
  }
}

export function presetSettings(preset, available) {
  const { name, template, ...layout } = publishingPreset(preset);
  const missing = customTemplate.test(template) && !available(template);
  return { settings: { ...layout, template: missing ? "modern" : template }, missing };
}
