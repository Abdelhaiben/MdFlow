import { sha256 } from "./bridge-family.js";

export const wordOriginalLimit = 10 * 1024 * 1024;
const layoutKeys = ["template", "paper", "orientation", "header", "footer", "tableStyle", "pageNumbers", "toc"];
const validFile = file => file instanceof Blob && file.size > 0 && file.size <= wordOriginalLimit;

export function validWordOriginal(value) {
  return value?.version === 1 && validFile(value.file) && (value.edited === undefined || validFile(value.edited)) &&
    (value.previous === undefined || validFile(value.previous)) &&
    (value.design === undefined || value.design === "original") &&
    typeof value.name === "string" && value.name.length <= 255 && /\.docx$/i.test(value.name) &&
    (value.baseline === null || typeof value.baseline === "string" && /^[a-f0-9]{64}$/.test(value.baseline));
}

export const wordCurrentFile = record => record.edited ?? record.file;

export function wordPreviewFingerprint(content, layout, profile) {
  return sha256(JSON.stringify([content, layoutKeys.map(key => layout[key]), profile ?? null]));
}

export async function defaultWordPageSource(original, fingerprint) {
  return original?.baseline && original.baseline === await fingerprint() ? "original" : "draft";
}
