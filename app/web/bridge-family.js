import { documentId, documentName, isTimestamp } from "./document-model.js";
import { latexMain } from "./latex-model.js";

export const bridgeKinds = ["markdown", "word", "latex"];
export const adapterVersion = 1;
export const mappingVersion = 1;
const hash = /^[a-f0-9]{64}$/;

export async function sha256(text) {
  const bytes = typeof text === "string" ? new TextEncoder().encode(text) : text;
  return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)), byte => byte.toString(16).padStart(2, "0")).join("");
}

export function contentFingerprint(document) {
  let content = document.content;
  if (document.kind === "latex") {
    const tree = JSON.parse(content);
    content = [latexMain(tree).path, tree.files.map(file => [file.path, file.data]).sort()];
  }
  return sha256(JSON.stringify([document.kind, content, [...document.references].sort()]));
}

export function legacyWordSignature(draft, profile = null) {
  const { markdown, name, images, template, tableStyle, paper, orientation, header, footer, pageNumbers, toc } = draft;
  const fields = [markdown, name, template, tableStyle, profile,
    Object.keys(images || {}).sort().map(key => [key, images[key]])];
  const publishing = [paper, orientation, header, footer, pageNumbers, toc];
  if (publishing.some(value => value !== undefined)) fields.push(publishing);
  return JSON.stringify(fields);
}

export function validateFamily(family, records) {
  if (!family || family.version !== 1 || !Array.isArray(family.members) || !family.members.length ||
      family.members.length > bridgeKinds.length || !Array.isArray(family.baselines) || family.baselines.length > 3 ||
      !isTimestamp(family.createdAt) || !isTimestamp(family.updatedAt) || family.updatedAt < family.createdAt) {
    throw new Error("Invalid document family.");
  }
  const ids = new Set(), kinds = new Set(), pairs = new Set();
  for (const { id, kind, fingerprint } of family.members) {
    if (!bridgeKinds.includes(kind) || kinds.has(kind) || ids.has(id) || !hash.test(fingerprint) ||
        records && records.get(id)?.kind !== kind) throw new Error("Invalid family member.");
    ids.add(documentId(id));
    kinds.add(kind);
  }
  for (const baseline of family.baselines) {
    const { source, target, sourceHash, targetHash, adapter, mapping } = baseline;
    const key = [source, target].sort().join("/");
    if (!ids.has(source) || !ids.has(target) || source === target || pairs.has(key) || !hash.test(sourceHash) ||
        !hash.test(targetHash) || !Number.isSafeInteger(adapter) || adapter < 1 || !Number.isSafeInteger(mapping) || mapping < 1) {
      throw new Error("Invalid family baseline.");
    }
    pairs.add(key);
  }
  documentId(family.id);
  documentName(family.name);
  return family;
}

export function syncStatus(family, source, target) {
  const pair = family?.baselines.find(row => row.source === source && row.target === target || row.source === target && row.target === source);
  if (!pair || pair.adapter !== adapterVersion || pair.mapping !== mappingVersion) return "unreviewed";
  const first = family.members.find(row => row.id === source)?.fingerprint;
  const second = family.members.find(row => row.id === target)?.fingerprint;
  const changed = first !== (pair.source === source ? pair.sourceHash : pair.targetHash);
  const other = second !== (pair.source === source ? pair.targetHash : pair.sourceHash);
  return changed ? (other ? "both" : "source") : (other ? "target" : "unchanged");
}

export function setBaseline(family, source, target, adapter = adapterVersion, mapping = mappingVersion) {
  family.baselines = family.baselines.filter(row => ![row.source, row.target].includes(source.id) ||
    ![row.source, row.target].includes(target.id));
  family.baselines.push({ source: source.id, target: target.id, sourceHash: source.fingerprint, targetHash: target.fingerprint, adapter, mapping });
}

export function restrictFamily(family, ids) {
  return { ...family, members: family.members.filter(member => ids.has(member.id)),
    baselines: family.baselines.filter(pair => ids.has(pair.source) && ids.has(pair.target)) };
}
