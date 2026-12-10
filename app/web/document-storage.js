import { builtInTemplates, customTemplate, projectName, publishingPreset, uniqueProjectName, validateProject } from "./project-model.js";
import { openTransaction } from "./draft-storage.js";
import {
  assetLimit, documentId, documentName, documentSchema, documentSchemaFor, isTimestamp, latexDocumentSchema, prepareDocument, prepareImage, resolveDocument,
  validateAsset, validateDocument,
} from "./document-model.js";
import { validateLatexTree } from "./latex-model.js";
import { contentFingerprint, legacyWordSignature, restrictFamily, setBaseline, sha256, validateFamily } from "./bridge-family.js";
import { validateStudioResource, validateStudioTemplate } from "./template-studio-model.js";
import { validWordOriginal } from "./word-original.js";

const documents = "documents";
const listing = "document-list";
const assets = "document-assets";
const snapshots = "document-snapshots";
const state = "document-state";
const legacy = "drafts";
const currentStores = [documents, listing, assets, snapshots, state];
const migrationVersion = 1;
const historyLimit = 15;
const profileAssetLimit = 256 * 1024 * 1024;
const migrationKey = "migration";
const workspaceKey = "workspace";
const sessionKey = "workspace-session";
const usageKey = "assetBytes";
const projectKey = "projects-v1";
const projectTemplatesKey = "project-templates-v1";
const familyKey = id => "bridge-family:" + id;
const familyLookup = id => "bridge-document:" + id;
const studioKey = "template-studio-v1";
const studioResource = id => "template-package:" + id;
const wordOriginalKey = id => "word-original:" + id;

async function projectCatalog(store) {
  const catalog = await result(store(state).get(projectKey));
  if (!catalog) return { version: 1, projects: [], assignments: {}, presets: [] };
  if (catalog.version !== 1 || !Array.isArray(catalog.projects) || !Array.isArray(catalog.presets) || !catalog.assignments) {
    throw dataError("The saved project catalog is unavailable.");
  }
  return catalog;
}

function ownedProject(catalog, id) {
  const project = catalog.projects.find(row => row.id === id);
  if (!project) throw dataError("This project is no longer available.");
  return project;
}

function setAssignment(catalog, id, projectId) {
  if (projectId) catalog.assignments[id] = ownedProject(catalog, projectId).id;
  else delete catalog.assignments[id];
}

const kinds = ["markdown", "word"];
export const workspaceIds = { markdown: "workspace:markdown", word: "workspace:word" };

const dataError = message => new DOMException(message, "DataError");
const conflict = () => new DOMException("This document changed in another window.", "ConflictError");
const workspaceName = value => value === "word" || value === "converter" ? value : "markdown";

function result(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function transact(names, mode, execute) {
  const tx = await openTransaction(names, mode);
  const done = new Promise((resolve, reject) => {
    tx.oncomplete = resolve;
    tx.onabort = () => reject(tx.error || new DOMException("The storage transaction was interrupted.", "AbortError"));
  });
  done.catch(() => {});
  try {
    const value = await execute(name => tx.objectStore(name));
    await done;
    return value;
  } catch (error) {
    try { tx.abort(); } catch { /* Already settled. */ }
    await done.catch(() => {});
    throw error;
  }
}

function metadata(document) {
  const { id, schema, name, kind, createdAt, updatedAt, revision } = document;
  return { id, schema, name, kind, createdAt, updatedAt, revision, favorite: document.favorite === true };
}

function validateMetadata(row) {
  if (!row || !(row.kind === "latex" ? row.schema === latexDocumentSchema : kinds.includes(row.kind) && [1, documentSchema].includes(row.schema)) ||
      !isTimestamp(row.createdAt) || !isTimestamp(row.updatedAt) || row.updatedAt < row.createdAt ||
      !Number.isSafeInteger(row.revision) || row.revision < 1) throw dataError("Invalid saved document listing.");
  documentId(row.id);
  documentName(row.name);
  return { ...row, favorite: row.favorite === true };
}

export function normalizeSession(value) {
  if (value?.version !== 1) return null;
  const validId = id => typeof id === "string" && /^[\w:.-]{1,128}$/.test(id);
  const open = Array.isArray(value.open) ? [...new Set(value.open.filter(validId))].slice(0, 200) : [];
  const views = Object.fromEntries(open.flatMap(id => {
    const source = Object.hasOwn(value.views || {}, id) ? value.views[id] : null;
    if (!source || typeof source !== "object") return [];
    const offsets = ["anchor", "head", "sourceTop", "sourceLeft", "previewTop", "wordAnchor", "wordHead", "wordTop", "pageTop"];
    const view = Object.fromEntries(offsets.filter(key => Number.isSafeInteger(source[key]) && source[key] >= 0)
      .map(key => [key, Math.min(64 * 1024 * 1024, source[key])]));
    if (source.pane === 0 || source.pane === 1) view.pane = source.pane;
    if (["edit", "split", "preview", "visual"].includes(source.mode)) view.mode = source.mode;
    if (typeof source.paged === "boolean") view.paged = source.paged;
    if (typeof source.latexFile === "string" && /^[a-zA-Z0-9_-]{1,128}$/.test(source.latexFile)) view.latexFile = source.latexFile;
    if (typeof source.latexOutline === "boolean") view.latexOutline = source.latexOutline;
    return [[id, view]];
  }));
  return { version: 1, open, active: open.includes(value.active) ? value.active : null, views,
    view: ["editor", "all", "recent", "favorites", "converter", "project"].includes(value.view) ? value.view : "all",
    sort: ["edited", "name", "created"].includes(value.sort) ? value.sort : "edited",
    ...(value.view === "project" && validId(value.projectId) ? { projectId: value.projectId } : {}) };
}

function snapshotRecord(entry, document) {
  validateDocument(document);
  if (!entry || !isTimestamp(entry.date) || typeof entry.reason !== "string" || entry.reason.length > 1024) {
    throw dataError("Invalid recovery version.");
  }
  return { id: documentId(entry.id), date: entry.date, reason: entry.reason, document };
}

async function writeDocument(store, document) {
  validateDocument(document);
  await result(store(documents).put(document));
  await result(store(listing).put(metadata(document)));
  return document;
}

async function assetUsage(store) {
  const count = await result(store(state).get(usageKey));
  if (count == null) return 0;
  if (!Number.isSafeInteger(count) || count < 0) throw dataError("Invalid image storage usage.");
  return count;
}

async function insertAssets(store, additions) {
  if (!additions.size) return;
  let total = await assetUsage(store);
  for (const [id, asset] of additions) {
    const existing = await result(store(assets).get(id));
    if (existing) { validateAsset(existing, id); continue; }
    total += asset.size;
    if (total > profileAssetLimit) throw new DOMException("Local image storage has reached its limit.", "QuotaExceededError");
    await result(store(assets).add(validateAsset(asset, id)));
  }
  await result(store(state).put(total, usageKey));
}

async function pruneAssets(store, candidates) {
  if (!candidates.size) return;
  let total = await assetUsage(store);
  for (const id of candidates) {
    const [usedByDocument, usedBySnapshot] = await Promise.all([
      result(store(documents).index("assets").count(id)), result(store(snapshots).index("assets").count(id)),
    ]);
    if (usedByDocument || usedBySnapshot) continue;
    const asset = await result(store(assets).get(id));
    if (!asset) continue;
    total -= validateAsset(asset, id).size;
    await result(store(assets).delete(id));
  }
  if (total < 0) throw dataError("Invalid image storage usage.");
  await result(store(state).put(total, usageKey));
}

async function collectAssets(store, records) {
  const ids = new Set(records.flatMap(document => validateDocument(document).assetIds));
  return new Map(await Promise.all([...ids].map(async id => [id, await result(store(assets).get(id))])));
}

function addPreparedAssets(target, prepared) {
  for (const [id, asset] of prepared.assets) if (!target.has(id)) target.set(id, asset);
}

async function appendSnapshots(store, items) {
  const candidates = new Set();
  const additions = new Map();
  for (const { entry, prepared } of items) {
    if (await result(store(snapshots).getKey(entry.id)) !== undefined) continue;
    addPreparedAssets(additions, prepared);
    await result(store(snapshots).add(snapshotRecord(entry, prepared.document)));
  }
  const count = await result(store(snapshots).count());
  if (count > historyLimit) {
    const oldest = await result(store(snapshots).index("date").getAll(null, count - historyLimit));
    for (const entry of oldest) {
      for (const id of validateDocument(entry.document).assetIds) candidates.add(id);
      await result(store(snapshots).delete(entry.id));
    }
  }
  await pruneAssets(store, candidates);
  for (const id of candidates) {
    if (additions.has(id) && !await result(store(snapshots).index("assets").count(id))) additions.delete(id);
  }
  await insertAssets(store, additions);
}

async function newest(storeIndex, limit) {
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 1000) throw dataError("Invalid listing limit.");
  const request = storeIndex.openCursor(null, "prev");
  return new Promise((resolve, reject) => {
    const rows = [];
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const cursor = request.result;
      if (!cursor) { resolve(rows); return; }
      rows.push(cursor.value);
      if (rows.length < limit) cursor.continue();
      else resolve(rows);
    };
  });
}

export function createDocumentStorage({ canPersist = () => true } = {}) {
  function requirePersistence() {
    if (!canPersist()) throw new DOMException("Remember draft is off.", "NotAllowedError");
  }

  async function change(execute) {
    requirePersistence();
    return transact(currentStores, "readwrite", store => {
      requirePersistence();
      return execute(store);
    });
  }

  async function nextRecord(store, prepared, revision) {
    const id = prepared.document.id;
    const found = await result(store(documents).get(id));
    if (found) validateDocument(found);
    if ((found?.revision ?? 0) !== revision || found && found.kind !== prepared.document.kind) throw conflict();
    return { previous: found, next: { ...prepared.document, revision: revision + 1,
      favorite: found ? found.favorite === true : prepared.document.favorite,
      createdAt: found?.createdAt ?? prepared.document.createdAt,
      updatedAt: Math.max(found?.updatedAt ?? 0, prepared.document.updatedAt) } };
  }

  async function familyFor(store, id) {
    const kv = store(state);
    const familyId = await result(kv.get(familyLookup(id)));
    return familyId ? validateFamily(await result(kv.get(familyKey(familyId)))) : null;
  }

  async function refreshFamilyContent(store, id, fingerprint) {
    const family = await familyFor(store, id);
    if (!family) return;
    const member = family.members.find(row => row.id === id);
    if (member.fingerprint === fingerprint) return;
    member.fingerprint = fingerprint;
    family.updatedAt = Math.max(Date.now(), family.updatedAt);
    await result(store(state).put(family, familyKey(family.id)));
  }

  async function detachMember(store, id) {
    const family = await familyFor(store, id);
    if (!family) return false;
    const next = restrictFamily(family, new Set(family.members.map(row => row.id).filter(member => member !== id)));
    const kv = store(state);
    await result(kv.delete(familyLookup(id)));
    if (next.members.length) {
      next.updatedAt = Math.max(Date.now(), next.updatedAt);
      await result(kv.put(next, familyKey(family.id)));
    } else await result(kv.delete(familyKey(family.id)));
    return true;
  }

  async function expectedDocument(store, expected) {
    const record = await result(store(documents).get(documentId(expected.id)));
    if (!record || record.revision !== expected.revision) throw conflict();
    return validateDocument(record);
  }

  function newFamily(source, fingerprint, id) {
    const now = Date.now();
    return { version: 1, id, name: source.name, createdAt: now, updatedAt: now, baselines: [],
      members: [{ id: source.id, kind: source.kind, fingerprint }] };
  }

  async function writeFamily(store, family) {
    validateFamily(family);
    const kv = store(state);
    await result(kv.put(family, familyKey(family.id)));
    for (const member of family.members) await result(kv.put(family.id, familyLookup(member.id)));
  }

  async function bridgeReview(source, target, kind, draft, { independent = false, guard } = {}) {
    requirePersistence();
    if (!source || target?.id === source.id) throw conflict();
    const current = await read(source.id);
    if (!current || current.revision !== source.revision || current.kind === kind) throw conflict();
    const sourceHash = await contentFingerprint(current);
    const prepared = await prepareDocument(kind, draft, target?.id ?? crypto.randomUUID());
    const fingerprint = await contentFingerprint(prepared.document);
    const familyId = crypto.randomUUID();
    const checkpointId = target ? crypto.randomUUID() : null;
    guard?.();
    return change(async store => {
      await expectedDocument(store, source);
      const family = await familyFor(store, source.id) ?? newFamily(current, sourceHash, familyId);
      const existing = family.members.find(member => member.kind === kind);
      if (!independent && (target ? existing?.id !== target.id : existing)) throw conflict();
      const { previous, next } = await nextRecord(store, prepared, target?.revision ?? 0);
      guard?.();
      if (previous) {
        next.settings = previous.settings;
        next.details = { ...previous.details, dirty: true };
        await appendSnapshots(store, [{
          entry: { id: checkpointId, date: Date.now(), reason: "Before updating from a linked document" },
          prepared: { document: previous, assets: new Map() },
        }]);
      } else {
        const catalog = await projectCatalog(store);
        const projectId = catalog.assignments[source.id];
        if (projectId) {
          setAssignment(catalog, next.id, projectId);
          await result(store(state).put(catalog, projectKey));
        }
      }
      await writeDocument(store, next);
      await pruneAssets(store, new Set(previous?.assetIds));
      await insertAssets(store, prepared.assets);
      if (!independent) {
        const member = existing ?? { id: next.id, kind };
        member.fingerprint = fingerprint;
        if (!existing) family.members.push(member);
        const sourceMember = family.members.find(row => row.id === source.id);
        sourceMember.fingerprint = sourceHash;
        setBaseline(family, sourceMember, member);
        family.updatedAt = Math.max(Date.now(), family.updatedAt);
        await writeFamily(store, family);
      }
      guard?.();
      return next;
    });
  }

  async function legacyOrigin(sourceId) {
    const data = await transact([documents, assets, legacy, state], "readonly", async store => {
      const source = await result(store(documents).get(documentId(sourceId)));
      if (source?.kind !== "markdown") return null;
      const profiles = { ...(await result(store(state).get(projectTemplatesKey))), ...(await result(store(legacy).get("templates"))) };
      return { source, assets: await collectAssets(store, [source]), profile: Object.hasOwn(profiles, source.settings.template) ? profiles[source.settings.template] : null };
    });
    if (!data) return null;
    const { draft, missingAssets } = await resolveDocument(data.source, data.assets);
    if (missingAssets.length) return null;
    return { source: data.source, hash: await sha256(legacyWordSignature(draft, data.profile)) };
  }

  async function linkLegacy(sourceId, wordId) {
    const [origin, word] = await Promise.all([legacyOrigin(sourceId), read(wordId)]);
    const source = origin?.source;
    if (source?.kind !== "markdown" || word?.kind !== "word" || word.details.sourceDocument !== sourceId ||
        word.details.source !== origin.hash) throw dataError("The saved Word conversion provenance could not be verified.");
    const [sourceHash, wordHash] = await Promise.all([contentFingerprint(source), contentFingerprint(word)]);
    const familyId = crypto.randomUUID();
    return change(async store => {
      await expectedDocument(store, source);
      await expectedDocument(store, word);
      const family = await familyFor(store, sourceId) ?? newFamily(source, sourceHash, familyId);
      if (family.members.some(member => member.kind === "word") || await familyFor(store, wordId)) throw conflict();
      family.members.push({ id: wordId, kind: "word", fingerprint: wordHash });
      family.updatedAt = Math.max(Date.now(), family.updatedAt);
      // The legacy record proves the origin, but cannot prove the Word copy is still unchanged.
      await writeFamily(store, family);
      return family;
    });
  }

  async function acknowledgeFamily(source, target, guard) {
    return change(async store => {
      await expectedDocument(store, source);
      await expectedDocument(store, target);
      const family = await familyFor(store, source.id);
      const first = family?.members.find(row => row.id === source.id);
      const second = family?.members.find(row => row.id === target.id);
      if (!first || !second) throw conflict();
      guard();
      setBaseline(family, first, second);
      family.updatedAt = Math.max(Date.now(), family.updatedAt);
      await writeFamily(store, family);
      guard();
      return family;
    });
  }

  async function studioEntries(kv) {
    return (await result(kv.get(studioKey))) ?? [];
  }

  async function listStudioTemplates(projectId) {
    return transact([legacy, state], "readonly", async store => {
      const personal = await studioEntries(store(legacy));
      const scoped = projectId && canPersist() ? await studioEntries(store(state)) : [];
      return [...scoped.filter(item => item.projectId === projectId), ...personal].filter(item => item.listed !== false).map(validateStudioTemplate);
    });
  }

  async function readStudioTemplate(id) {
    documentId(id);
    return transact([legacy, state], "readonly", async store => {
      for (const key of canPersist() ? [legacy, state] : [legacy]) {
        const kv = store(key);
        const template = (await studioEntries(kv)).find(item => item.id === id);
        if (template) return { template: validateStudioTemplate(template),
          resource: validateStudioResource(await result(kv.get(studioResource(id))), template.kind) };
      }
      return null;
    });
  }

  async function saveStudioTemplate(template, resource = null, expected = null) {
    validateStudioTemplate(template);
    if (resource && (await sha256(await validateStudioResource(resource, template.kind).original.arrayBuffer())) !== template.sourceFingerprint) {
      throw dataError("The template package failed its checksum.");
    }
    return transact([legacy, state], "readwrite", async store => {
      const project = template.projectId;
      if (project || template.documentOwned) requirePersistence();
      if (project) ownedProject(await projectCatalog(store), project);
      const kv = store(project || template.documentOwned ? state : legacy);
      const rows = await studioEntries(kv);
      const index = rows.findIndex(item => item.id === template.id);
      const previous = rows[index];
      if ((previous?.updatedAt ?? null) !== expected || !previous && !resource ||
          previous && (resource || previous.kind !== template.kind || previous.sourceFingerprint !== template.sourceFingerprint)) throw conflict();
      if (index < 0 && rows.length >= 200) throw dataError("This template library is full.");
      if (template.default) {
        for (const row of rows) if (row.projectId === project && row.kind === template.kind && row.default) {
          row.default = false;
          row.updatedAt = Math.max(row.updatedAt + 1, Date.now());
        }
      }
      const saved = { ...template, updatedAt: Math.max(Date.now(), template.createdAt, (previous?.updatedAt ?? 0) + 1) };
      if (index < 0) rows.push(saved);
      else rows[index] = saved;
      if (resource) await result(kv.add(resource, studioResource(template.id)));
      await result(kv.put(rows, studioKey));
      return saved;
    });
  }

  async function applyStudioSettings(id, kind, draft, revision, guard) {
    const prepared = await prepareDocument(kind, draft, documentId(id));
    const fingerprint = await contentFingerprint(prepared.document);
    const checkpointId = crypto.randomUUID();
    return change(async store => {
      const { previous, next } = await nextRecord(store, prepared, revision);
      guard();
      if (!previous) throw conflict();
      await appendSnapshots(store, [{ entry: { id: checkpointId, date: Date.now(), reason: "Before applying a template" },
        prepared: { document: previous, assets: new Map() } }]);
      await writeDocument(store, next);
      await pruneAssets(store, new Set(previous.assetIds));
      await insertAssets(store, prepared.assets);
      await refreshFamilyContent(store, id, fingerprint);
      guard();
      return next;
    });
  }

  async function savedAssets(document, store) {
    const [found, records] = await Promise.all([
      result(store(documents).get(document.id)), collectAssets(store, [document]),
    ]);
    if (JSON.stringify(found) !== JSON.stringify(document)) throw dataError("The migrated document could not be verified.");
    for (const [id, asset] of records) validateAsset(asset, id);
    const listed = await result(store(listing).get(document.id));
    if (JSON.stringify(listed) !== JSON.stringify(metadata(document))) throw dataError("The migrated document listing could not be verified.");
  }

  async function migrationData(store) {
    const [marker, drafts, history] = await Promise.all([
      result(store(state).get(migrationKey)), result(store(legacy).get("current")), result(store(legacy).get("history")),
    ]);
    if (marker && marker.version !== migrationVersion) throw dataError("Unsupported document migration version.");
    return { marker, drafts, history };
  }

  async function migrate(fallback = {}) {
    requirePersistence();
    const marker = await transact([state], "readonly", store => result(store(state).get(migrationKey)));
    if (marker) {
      if (marker.version !== migrationVersion || !isTimestamp(marker.completedAt)) throw dataError("Unsupported document migration marker.");
      return;
    }
    const original = await transact([state, legacy], "readonly", migrationData);
    if (original.marker) return;
    const { drafts, history } = original;
    if (drafts != null && (typeof drafts !== "object" || Array.isArray(drafts))) throw dataError("Invalid saved draft record.");
    if (history != null && (!Array.isArray(history) || history.length > historyLimit)) throw dataError("Invalid recovery history.");
    const prepared = [];
    const migrationAssets = new Map();
    for (const kind of kinds) {
      const draft = drafts?.[kind] ?? fallback[kind];
      if (draft != null) {
        const item = await prepareDocument(kind, draft, workspaceIds[kind]);
        prepared.push(item);
        addPreparedAssets(migrationAssets, item);
      }
    }
    const versions = [];
    let migrationText = prepared.reduce((size, item) => size + item.document.content.length, 0);
    for (const entry of history ?? []) {
      if (!entry || !kinds.includes(entry.workspace)) throw dataError("Invalid recovery workspace.");
      const version = await prepareDocument(entry.workspace, entry.draft, workspaceIds[entry.workspace], entry.date);
      snapshotRecord(entry, version.document);
      migrationText += version.document.content.length;
      addPreparedAssets(migrationAssets, version);
      const imageBytes = [...migrationAssets.values()].reduce((size, asset) => size + asset.size, 0);
      if (migrationText > 128 * 1024 * 1024 || imageBytes > profileAssetLimit) throw dataError("Saved drafts exceed the migration storage limit.");
      versions.push({ entry, prepared: version });
    }
    return transact([...currentStores, legacy], "readwrite", async store => {
      requirePersistence();
      const live = await migrationData(store);
      if (live.marker) return;
      if (JSON.stringify(live.drafts) !== JSON.stringify(drafts) || JSON.stringify(live.history) !== JSON.stringify(history)) throw conflict();
      const additions = new Map();
      for (const item of prepared) {
        const id = item.document.id;
        if (await result(store(documents).getKey(id)) !== undefined) throw conflict();
        addPreparedAssets(additions, item);
        await writeDocument(store, item.document);
      }
      await insertAssets(store, additions);
      await appendSnapshots(store, versions);
      const wantedWorkspace = workspaceName(drafts?.workspace);
      await result(store(state).put(wantedWorkspace, workspaceKey));
      for (const { document } of prepared) await savedAssets(document, store);
      for (const { entry, prepared: item } of versions) {
        const expected = snapshotRecord(entry, item.document);
        if (JSON.stringify(await result(store(snapshots).get(entry.id))) !== JSON.stringify(expected)) {
          throw dataError("The migrated recovery history could not be verified.");
        }
        for (const [id, asset] of await collectAssets(store, [item.document])) validateAsset(asset, id);
      }
      if (await result(store(state).get(workspaceKey)) !== wantedWorkspace) throw dataError("The migrated workspace could not be verified.");
      requirePersistence();
      await result(store(state).put({ version: migrationVersion, completedAt: Date.now() }, migrationKey));
    });
  }

  async function read(id) {
    documentId(id);
    return transact([documents], "readonly", async store => {
      const document = await result(store(documents).get(id));
      return document ? validateDocument(document) : null;
    });
  }

  async function create(kind, draft) {
    requirePersistence();
    const prepared = await prepareDocument(kind, draft, crypto.randomUUID());
    return change(async store => {
      await insertAssets(store, prepared.assets);
      await result(store(documents).add(prepared.document));
      await result(store(listing).add(metadata(prepared.document)));
      return prepared.document;
    });
  }

  async function update(id, kind, draft, revision) {
    if (!Number.isSafeInteger(revision) || revision < 1) throw conflict();
    return save(id, kind, draft, revision);
  }

  async function save(id, kind, draft, revision, favorite = false, projectId = null, guard = null, wordOriginal = null,
    replaceWordOriginal = false) {
    requirePersistence();
    if (!Number.isSafeInteger(revision) || revision < 0) throw conflict();
    if ((wordOriginal || replaceWordOriginal) && (kind !== "word" || !validWordOriginal(wordOriginal))) {
      throw dataError("The original Word file could not be saved.");
    }
    const prepared = await prepareDocument(kind, draft, documentId(id));
    const fingerprint = await contentFingerprint(prepared.document);
    guard?.();
    prepared.document.favorite = favorite === true;
    return change(async store => {
      const { previous, next } = await nextRecord(store, prepared, revision);
      guard?.();
      if (!previous && projectId) {
        const catalog = await projectCatalog(store);
        guard?.();
        if (catalog.projects.some(project => project.id === projectId)) {
          setAssignment(catalog, id, projectId);
          await result(store(state).put(catalog, projectKey));
        } else if (guard) throw conflict();
      }
      guard?.();
      await writeDocument(store, next);
      await pruneAssets(store, new Set(previous?.assetIds));
      await insertAssets(store, prepared.assets);
      await refreshFamilyContent(store, id, fingerprint);
      if (wordOriginal) {
        const kv = store(state);
        const key = wordOriginalKey(id);
        if (replaceWordOriginal) {
          if (await result(kv.getKey(key)) === undefined) throw conflict();
          await result(kv.put(wordOriginal, key));
        } else if (await result(kv.getKey(key)) === undefined) await result(kv.add(wordOriginal, key));
      }
      return next;
    });
  }

  async function rename(id, name, revision) {
    documentName(name);
    return changeMetadata(id, revision, { name }, true);
  }

  async function changeMetadata(id, revision, fields, edited = false) {
    return change(async store => {
      const current = await result(store(documents).get(documentId(id)));
      if (!current || current.revision !== revision) throw conflict();
      return writeDocument(store, { ...validateDocument(current), schema: documentSchemaFor(current.kind),
        favorite: current.favorite === true, ...fields, revision: revision + 1,
        updatedAt: edited ? Math.max(Date.now(), current.updatedAt) : current.updatedAt });
    });
  }

  async function duplicate(id, name, revision) {
    documentName(name);
    return change(async store => {
      const current = await result(store(documents).get(documentId(id)));
      if (!current || current.revision !== revision) throw conflict();
      const date = Date.now();
      const copy = await writeDocument(store, { ...validateDocument(current), schema: documentSchemaFor(current.kind), favorite: false,
        id: crypto.randomUUID(), name, revision: 1, createdAt: date, updatedAt: date });
      if (current.kind === "word") {
        const native = await result(store(state).get(wordOriginalKey(id)));
        if (native !== undefined) {
          if (!validWordOriginal(native)) throw dataError("The native Word document could not be copied.");
          const { previous, ...source } = native;
          await result(store(state).add(source, wordOriginalKey(copy.id)));
        }
      }
      const catalog = await projectCatalog(store);
      if (Object.hasOwn(catalog.assignments, id)) {
        setAssignment(catalog, copy.id, catalog.assignments[id]);
        await result(store(state).put(catalog, projectKey));
      }
      return copy;
    });
  }

  async function removeDocuments(entries, requireAll = true) {
    return change(async store => {
      const records = await Promise.all(entries.map(({ id }) => result(store(documents).get(documentId(id)))));
      if (records.some((record, i) => record ? record.revision !== entries[i].revision : requireAll)) throw conflict();
      const catalog = await projectCatalog(store);
      const affectedAssets = new Set();
      for (const record of records.filter(Boolean)) {
        await detachMember(store, record.id);
        await result(store(documents).delete(record.id));
        await result(store(listing).delete(record.id));
        if (record.kind === "word") await result(store(state).delete(wordOriginalKey(record.id)));
        delete catalog.assignments[record.id];
        for (const asset of validateDocument(record).assetIds) affectedAssets.add(asset);
      }
      if (!records.some(Boolean)) return false;
      await result(store(state).put(catalog, projectKey));
      await pruneAssets(store, affectedAssets);
      return true;
    });
  }

  const remove = (id, revision) => removeDocuments([{ id, revision }], false);

  async function saveAsset(id, filename, uri, revision) {
    requirePersistence();
    if (typeof filename !== "string" || !filename || filename.length > 8192) throw dataError("Invalid image filename.");
    const asset = await prepareImage(uri, filename);
    const current = await read(id);
    if (!current || current.revision !== revision) throw conflict();
    const references = new Map(current.references);
    references.set(filename, asset.id);
    const next = { ...current, references: [...references], assetIds: [...new Set(references.values())],
      revision: revision + 1, updatedAt: Math.max(Date.now(), current.updatedAt) };
    const fingerprint = await contentFingerprint(next);
    return change(async store => {
      await expectedDocument(store, current);
      await writeDocument(store, next);
      await pruneAssets(store, new Set(current.assetIds));
      const attached = await collectAssets(store, [next]);
      attached.set(asset.id, asset);
      const bytes = [...attached].reduce((total, [id, item]) => total + (item ? validateAsset(item, id).size : 0), 0);
      if (bytes > assetLimit) throw new DOMException("The document exceeds the local image storage limit.", "QuotaExceededError");
      await insertAssets(store, new Map([[asset.id, asset]]));
      await refreshFamilyContent(store, id, fingerprint);
      return next;
    });
  }

  async function storeVersions(entries) {
    requirePersistence();
    if (!Array.isArray(entries) || entries.length > 1000) throw dataError("Invalid recovery version list.");
    const prepared = [];
    const recent = new Map();
    for (const item of entries) {
      if (!item || !isTimestamp(item.date) || !(kinds.includes(item.workspace) || item.workspace === "latex" && item.documentId)) {
        throw dataError("Invalid recovery version.");
      }
      recent.set(documentId(item.id), item);
    }
    for (const entry of [...recent.values()].sort((a, b) => b.date - a.date).slice(0, historyLimit)) {
      const version = await prepareDocument(entry.workspace, entry.draft, entry.documentId ?? workspaceIds[entry.workspace], entry.date);
      snapshotRecord(entry, version.document);
      prepared.push({ entry, prepared: version });
    }
    await change(store => appendSnapshots(store, prepared));
  }

  async function readVersions(id) {
    const { rows, savedAssets } = await transact([snapshots, assets], "readonly", async store => {
      const index = store(snapshots);
      const rows = id ? (await result(index.index("document").getAll(documentId(id))))
        .sort((a, b) => b.date - a.date) : await newest(index.index("date"), historyLimit);
      for (const row of rows) snapshotRecord(row, row.document);
      return { rows, savedAssets: await collectAssets(store, rows.map(row => row.document)) };
    });
    return Promise.all(rows.map(async row => {
      const { draft, missingAssets } = await resolveDocument(row.document, savedAssets);
      return { id: row.id, date: row.date, reason: row.reason, workspace: row.document.kind,
        documentId: row.document.id, draft, missingAssets };
    }));
  }

  async function loadWorkspace() {
    const { rows, workspace, savedAssets } = await transact([documents, assets, state], "readonly", async store => {
      const [workspace, ...rows] = await Promise.all([
        result(store(state).get(workspaceKey)), ...kinds.map(kind => result(store(documents).get(workspaceIds[kind]))),
      ]);
      return { rows, workspace, savedAssets: await collectAssets(store, rows.filter(Boolean)) };
    });
    const drafts = { workspace: workspaceName(workspace) };
    const revisions = {};
    const missingAssets = [];
    for (const [index, document] of rows.entries()) {
      if (!document) continue;
      if (document.kind !== kinds[index]) throw dataError("Invalid workspace document type.");
      const resolved = await resolveDocument(document, savedAssets);
      drafts[document.kind] = resolved.draft;
      revisions[document.kind] = document.revision;
      missingAssets.push(...resolved.missingAssets);
    }
    return { drafts, revisions, missingAssets };
  }

  async function saveWorkspace(changes, workspace) {
    requirePersistence();
    const prepared = [];
    for (const kind of kinds) {
      if (!changes[kind]) continue;
      const { draft, revision } = changes[kind];
      const item = await prepareDocument(kind, draft, workspaceIds[kind]);
      prepared.push({ kind, revision, ...item, fingerprint: await contentFingerprint(item.document) });
    }
    return change(async store => {
      const revisions = {};
      const candidates = new Set();
      const additions = new Map();
      for (const item of prepared) {
        const { previous, next } = await nextRecord(store, item, item.revision);
        for (const id of previous?.assetIds ?? []) candidates.add(id);
        addPreparedAssets(additions, item);
        revisions[item.kind] = (await writeDocument(store, next)).revision;
        await refreshFamilyContent(store, next.id, item.fingerprint);
      }
      await result(store(state).put(workspaceName(workspace), workspaceKey));
      await pruneAssets(store, candidates);
      await insertAssets(store, additions);
      return revisions;
    });
  }

  function purge() {
    return transact([...currentStores, legacy], "readwrite", async store => {
      for (const name of currentStores) await result(store(name).clear());
      await result(store(legacy).delete("current"));
      await result(store(legacy).delete("history"));
    });
  }

  function changeProjects(action) {
    return change(async store => {
      const catalog = await projectCatalog(store);
      const value = await action(catalog, store);
      await result(store(state).put(catalog, projectKey));
      return value;
    });
  }

  function createProject(name) {
    return changeProjects(catalog => {
      const project = { id: crypto.randomUUID(), name: uniqueProjectName(projectName(name), catalog.projects), defaultPreset: null };
      catalog.projects.push(project);
      return project;
    });
  }

  function updateProject(id, { name, defaultPreset }) {
    return changeProjects(catalog => {
      const project = ownedProject(catalog, id);
      if (name !== undefined) project.name = uniqueProjectName(projectName(name), catalog.projects.filter(row => row.id !== id));
      if (defaultPreset !== undefined) {
        if (defaultPreset !== null && !catalog.presets.some(preset => preset.id === defaultPreset)) throw dataError("This preset is no longer available.");
        project.defaultPreset = defaultPreset;
      }
      return project;
    });
  }

  function deleteProjects(entries) {
    return changeProjects(catalog => {
      const ids = new Set(entries.map(({ id, name }) => {
        const project = ownedProject(catalog, id);
        if (name != null && name !== project.name) throw conflict();
        return id;
      }));
      catalog.projects = catalog.projects.filter(project => !ids.has(project.id));
      for (const [document, project] of Object.entries(catalog.assignments)) {
        if (ids.has(project)) delete catalog.assignments[document];
      }
      for (const preset of catalog.presets) if (ids.has(preset.projectId)) preset.projectId = null;
    });
  }

  const deleteProject = id => deleteProjects([{ id }]);

  function moveDocuments(entries, projectId) {
    return changeProjects(async (catalog, store) => {
      const records = await Promise.all(entries.map(({ id }) => result(store(documents).get(documentId(id)))));
      if (records.some((record, i) => !record || record.revision !== entries[i].revision ||
          (catalog.assignments[record.id] ?? null) !== entries[i].projectId)) throw conflict();
      for (const record of records) setAssignment(catalog, record.id, projectId);
    });
  }

  function moveToProject(id, projectId, expected = null) {
    return changeProjects(async (catalog, store) => {
      const row = await result(store(documents).get(documentId(id)));
      if (!row) throw dataError("Save the document before moving it.");
      if (expected && (row.revision !== expected.revision || (catalog.assignments[id] ?? null) !== expected.projectId))
        throw new DOMException("The document or its project changed.", "ConflictError");
      expected?.guard();
      setAssignment(catalog, id, projectId);
    });
  }

  function storePreset(input, id = null, projectId = null) {
    return changeProjects(catalog => {
      const prior = id && catalog.presets.find(preset => preset.id === id);
      if (id && !prior) throw dataError("This preset is no longer available.");
      const preset = { ...publishingPreset(input), id: id || crypto.randomUUID(),
        projectId: prior ? prior.projectId : projectId ? ownedProject(catalog, projectId).id : null };
      if (prior) catalog.presets[catalog.presets.indexOf(prior)] = preset;
      else catalog.presets.push(preset);
      return preset;
    });
  }

  function deletePreset(id) {
    return changeProjects(catalog => {
      catalog.presets = catalog.presets.filter(preset => preset.id !== id);
      for (const project of catalog.projects) if (project.defaultPreset === id) project.defaultPreset = null;
    });
  }

  function readProject(id) {
    requirePersistence();
    return transact([state, documents, assets, legacy], "readonly", async store => {
      const catalog = await projectCatalog(store);
      const project = ownedProject(catalog, id);
      const members = Object.entries(catalog.assignments).filter(([, projectId]) => projectId === id);
      if (members.length > 200) throw dataError("An archive can include up to 200 documents.");
      const records = await Promise.all(members.map(([document]) => result(store(documents).get(document))));
      const wordOriginals = new Map();
      for (const row of records) {
        if (row.kind !== "word") continue;
        const native = await result(store(state).get(wordOriginalKey(row.id)));
        if (native === undefined) continue;
        if (!validWordOriginal(native)) throw dataError("A native Word package could not be read.");
        wordOriginals.set(row.id, native);
      }
      const files = await collectAssets(store, records);
      for (const [hash, file] of files) {
        if (!file) throw dataError("An image is missing. Restore it before exporting this project.");
        validateAsset(file, hash);
      }
      const presets = catalog.presets.filter(preset => preset.projectId === id || preset.id === project.defaultPreset);
      const templates = { ...(await result(store(state).get(projectTemplatesKey))), ...(await result(store(legacy).get("templates"))) };
      const references = new Set([...records.map(row => row.settings.template), ...presets.map(preset => preset.template)]);
      const ids = new Set(records.map(row => row.id));
      const families = new Map();
      for (const row of records) {
        const family = await familyFor(store, row.id);
        if (family && !families.has(family.id)) {
          const included = restrictFamily(family, ids);
          if (included.members.length !== family.members.length) included.name = row.name;
          families.set(family.id, included);
        }
      }
      const selected = new Set(records.map(row => row.settings.studioTemplate).filter(Boolean));
      const studioTemplates = [];
      for (const key of [legacy, state]) {
        const kv = store(key);
        for (const template of await studioEntries(kv)) {
          const scoped = template.projectId === id;
          if (selected.has(template.id) || scoped && template.listed !== false) {
            const resource = validateStudioResource(await result(kv.get(studioResource(template.id))), template.kind);
            studioTemplates.push({ template: { ...template, projectId: scoped ? id : null, default: scoped && template.default === true }, resource });
            selected.delete(template.id);
          }
        }
      }
      if (selected.size) throw dataError("A document's template package is unavailable.");
      return { project, documents: records, presets, assets: files, families: [...families.values()], studioTemplates, wordOriginals, templates: Object.fromEntries(
        [...references].filter(key => Object.hasOwn(templates, key)).map(key => [key, templates[key]])) };
    });
  }

  async function importProject(archive, files) {
    const incoming = validateProject(archive.project);
    const newIds = new Map(archive.documents.map(row => [documentId(row.id), crypto.randomUUID()]));
    const presetIds = new Map(archive.presets.map(row => [documentId(row.id), crypto.randomUUID()]));
    const templateIds = new Map(Object.keys(archive.templates).map(id => {
      if (!customTemplate.test(id)) throw dataError("Invalid archive template.");
      return [id, "custom-" + crypto.randomUUID()];
    }));
    const studioPackages = archive.studioTemplates ?? [];
    const studioIds = new Map();
    for (const { template, resource } of studioPackages) {
      validateStudioTemplate(template);
      if (studioIds.has(template.id) || await sha256(await validateStudioResource(resource, template.kind).original.arrayBuffer()) !== template.sourceFingerprint) {
        throw dataError("Invalid archive template package.");
      }
      studioIds.set(template.id, crypto.randomUUID());
    }
    if (newIds.size !== archive.documents.length || presetIds.size !== archive.presets.length ||
        incoming.defaultPreset && !presetIds.has(incoming.defaultPreset)) throw dataError("Invalid archive identifiers.");
    function templateFor(id) {
      if (id == null || builtInTemplates.includes(id)) return id;
      if (!templateIds.has(id)) throw dataError("A referenced template is missing.");
      return templateIds.get(id);
    }
    const copies = archive.documents.map(row => {
      validateDocument(row);
      for (const id of row.assetIds) {
        if (!files.has(id)) throw dataError("A referenced image is missing.");
      }
      const { sourceDocument, ...details } = row.details;
      if (newIds.has(sourceDocument)) details.sourceDocument = newIds.get(sourceDocument);
      const content = row.kind === "latex"
        ? JSON.stringify({ ...validateLatexTree(JSON.parse(row.content)), imported: true })
        : row.content;
      const studioTemplate = studioIds.get(row.settings.studioTemplate);
      if (row.settings.studioTemplate && !studioTemplate) throw dataError("A referenced template package is missing.");
      return { id: newIds.get(row.id), schema: documentSchemaFor(row.kind), kind: row.kind, name: row.name,
        createdAt: row.createdAt, updatedAt: row.updatedAt, revision: 1, favorite: row.favorite === true,
        content, settings: { ...row.settings, template: templateFor(row.settings.template), ...(studioTemplate ? { studioTemplate } : {}) },
        details, references: row.references, assetIds: row.assetIds };
    });
    const originalRecords = new Map(archive.documents.map(row => [row.id, row]));
    const wordOriginals = archive.wordOriginals ?? new Map();
    for (const [id, source] of wordOriginals) {
      if (originalRecords.get(id)?.kind !== "word" || !validWordOriginal(source)) throw dataError("Invalid native Word archive entry.");
    }
    const mappedRecords = new Map(copies.map(row => [row.id, row]));
    const importedMembers = new Set(), familyIds = new Set(), families = [];
    for (const family of archive.families ?? []) {
      validateFamily(family, originalRecords);
      if (familyIds.has(family.id)) throw dataError("Duplicate archive family identifier.");
      familyIds.add(family.id);
      const members = await Promise.all(family.members.map(async member => {
        if (importedMembers.has(member.id)) throw dataError("A document occurs in multiple archive families.");
        importedMembers.add(member.id);
        const id = newIds.get(member.id);
        return { id, kind: member.kind, fingerprint: await contentFingerprint(mappedRecords.get(id)) };
      }));
      families.push({ ...family, id: crypto.randomUUID(), members, baselines: family.baselines.map(pair => ({
        ...pair, source: newIds.get(pair.source), target: newIds.get(pair.target),
      })) });
    }
    return changeProjects(async (catalog, store) => {
      const project = { id: crypto.randomUUID(), name: uniqueProjectName(incoming.name, catalog.projects),
        defaultPreset: presetIds.get(incoming.defaultPreset) || null };
      catalog.projects.push(project);
      for (const row of archive.presets) {
        const preset = publishingPreset(row);
        catalog.presets.push({ ...preset, template: templateFor(preset.template), id: presetIds.get(row.id), projectId: project.id });
      }
      const templates = (await result(store(state).get(projectTemplatesKey))) || {};
      for (const [source, id] of templateIds) templates[id] = archive.templates[source];
      await result(store(state).put(templates, projectTemplatesKey));
      if (studioPackages.length) {
        const rows = await studioEntries(store(state));
        for (const { template, resource } of studioPackages) {
          const id = studioIds.get(template.id);
          rows.push({ ...template, id, projectId: project.id });
          await result(store(state).add(resource, studioResource(id)));
        }
        await result(store(state).put(rows, studioKey));
      }
      await insertAssets(store, files);
      for (const row of copies) {
        await writeDocument(store, row);
        setAssignment(catalog, row.id, project.id);
      }
      for (const [id, source] of wordOriginals) await result(store(state).add(source, wordOriginalKey(newIds.get(id))));
      for (const family of families) await writeFamily(store, family);
      return project;
    });
  }

  return {
    familyFor: id => canPersist() ? transact([state], "readonly", store => familyFor(store, documentId(id))) : Promise.resolve(null),
    bridgeReview, linkLegacy, legacyOrigin, acknowledgeFamily,
    listStudioTemplates, readStudioTemplate, saveStudioTemplate, applyStudioSettings,
    detachRepresentation: (id, revision) => change(async store => {
      await expectedDocument(store, { id, revision });
      return detachMember(store, id);
    }),
    createProject, updateProject, deleteProject, deleteProjects, moveToProject, moveDocuments, removeDocuments,
    storePreset, deletePreset, readProject, importProject,
    listProjects: () => transact([state], "readonly", projectCatalog),
    projectTemplates: () => canPersist() ? transact([state], "readonly", store => result(store(state).get(projectTemplatesKey))) : Promise.resolve({}),
    create, read, update, save, rename, duplicate, remove, saveAsset, storeVersions, readVersions, migrate, loadWorkspace, saveWorkspace, purge,
    favorite(id, favorite, revision) {
      if (typeof favorite !== "boolean") throw dataError("Invalid favorite state.");
      return changeMetadata(id, revision, { favorite });
    },
    listMetadata: () => transact([listing], "readonly", async store =>
      (await result(store(listing).getAll())).map(validateMetadata)),
    readSession: () => transact([state], "readonly", async store => ({
      session: normalizeSession(await result(store(state).get(sessionKey))),
      legacyWorkspace: workspaceName(await result(store(state).get(workspaceKey))),
    })),
    saveSession: session => {
      requirePersistence();
      const next = normalizeSession(session);
      if (!next) throw dataError("Invalid workspace session.");
      return transact([state], "readwrite", store => {
        requirePersistence();
        return result(store(state).put(next, sessionKey));
      });
    },
    list: (limit = 100) => transact([listing], "readonly", async store =>
      (await newest(store(listing).index("updated"), limit)).map(validateMetadata)),
    getAsset: id => transact([assets], "readonly", async store => {
      if (typeof id !== "string" || !/^[a-f0-9]{64}$/.test(id)) throw dataError("Invalid image identifier.");
      const asset = await result(store(assets).get(id));
      return asset ? validateAsset(asset, id) : null;
    }),
    resolve: id => transact([documents, assets, state], "readonly", async store => {
      const document = await result(store(documents).get(documentId(id)));
      if (!document) return null;
      const original = document.kind === "word" ? await result(store(state).get(wordOriginalKey(id))) : null;
      return { document, original, assets: await collectAssets(store, [document]) };
    }).then(async value => value && { ...(await resolveDocument(value.document, value.assets)), metadata: metadata(value.document),
      ...(validWordOriginal(value.original) ? { wordOriginal: value.original } : {}) }),
    migrationStatus: () => transact([state], "readonly", async store =>
      (await result(store(state).get(migrationKey))) ?? { version: migrationVersion, pending: true }),
  };
}
