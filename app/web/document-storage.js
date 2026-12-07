import { builtInTemplates, customTemplate, projectName, publishingPreset, uniqueProjectName, validateProject } from "./project-model.js";
import { openTransaction } from "./draft-storage.js";
import {
  assetLimit, documentId, documentName, documentSchema, documentSchemaFor, isTimestamp, latexDocumentSchema, prepareDocument, prepareImage, resolveDocument,
  validateAsset, validateDocument,
} from "./document-model.js";
import { validateLatexTree } from "./latex-model.js";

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
    if (["edit", "split", "preview"].includes(source.mode)) view.mode = source.mode;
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

  async function save(id, kind, draft, revision, favorite = false, projectId = null) {
    requirePersistence();
    if (!Number.isSafeInteger(revision) || revision < 0) throw conflict();
    const prepared = await prepareDocument(kind, draft, documentId(id));
    prepared.document.favorite = favorite === true;
    return change(async store => {
      const { previous, next } = await nextRecord(store, prepared, revision);
      if (!previous && projectId) {
        const catalog = await projectCatalog(store);
        if (catalog.projects.some(project => project.id === projectId)) {
          setAssignment(catalog, id, projectId);
          await result(store(state).put(catalog, projectKey));
        }
      }
      await writeDocument(store, next);
      await pruneAssets(store, new Set(previous?.assetIds));
      await insertAssets(store, prepared.assets);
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
      const catalog = await projectCatalog(store);
      if (Object.hasOwn(catalog.assignments, id)) {
        setAssignment(catalog, copy.id, catalog.assignments[id]);
        await result(store(state).put(catalog, projectKey));
      }
      return copy;
    });
  }

  async function remove(id, revision) {
    return change(async store => {
      const current = await result(store(documents).get(documentId(id)));
      if (!current) return false;
      if (current.revision !== revision) throw conflict();
      await result(store(documents).delete(id));
      await result(store(listing).delete(id));
      const catalog = await projectCatalog(store);
      if (Object.hasOwn(catalog.assignments, id)) {
        setAssignment(catalog, id, null);
        await result(store(state).put(catalog, projectKey));
      }
      await pruneAssets(store, new Set(validateDocument(current).assetIds));
      return true;
    });
  }

  async function saveAsset(id, filename, uri, revision) {
    requirePersistence();
    if (typeof filename !== "string" || !filename || filename.length > 8192) throw dataError("Invalid image filename.");
    const asset = await prepareImage(uri, filename);
    return change(async store => {
      const current = await result(store(documents).get(documentId(id)));
      if (!current || current.revision !== revision) throw conflict();
      validateDocument(current);
      const references = new Map(current.references);
      references.set(filename, asset.id);
      const next = { ...current, references: [...references], assetIds: [...new Set(references.values())],
        revision: revision + 1, updatedAt: Math.max(Date.now(), current.updatedAt) };
      await writeDocument(store, next);
      await pruneAssets(store, new Set(current.assetIds));
      const attached = await collectAssets(store, [next]);
      attached.set(asset.id, asset);
      const bytes = [...attached].reduce((total, [id, item]) => total + (item ? validateAsset(item, id).size : 0), 0);
      if (bytes > assetLimit) throw new DOMException("The document exceeds the local image storage limit.", "QuotaExceededError");
      await insertAssets(store, new Map([[asset.id, asset]]));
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
      prepared.push({ kind, revision, ...(await prepareDocument(kind, draft, workspaceIds[kind])) });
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

  function deleteProject(id) {
    return changeProjects(catalog => {
      ownedProject(catalog, id);
      catalog.projects = catalog.projects.filter(project => project.id !== id);
      for (const [document, project] of Object.entries(catalog.assignments)) {
        if (project === id) delete catalog.assignments[document];
      }
      for (const preset of catalog.presets) if (preset.projectId === id) preset.projectId = null;
    });
  }

  function moveToProject(id, projectId) {
    return changeProjects(async (catalog, store) => {
      if (!await result(store(documents).getKey(documentId(id)))) throw dataError("Save the document before moving it.");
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
      const files = await collectAssets(store, records);
      for (const [hash, file] of files) {
        if (!file) throw dataError("An image is missing. Restore it before exporting this project.");
        validateAsset(file, hash);
      }
      const presets = catalog.presets.filter(preset => preset.projectId === id || preset.id === project.defaultPreset);
      const templates = { ...(await result(store(state).get(projectTemplatesKey))), ...(await result(store(legacy).get("templates"))) };
      const references = new Set([...records.map(row => row.settings.template), ...presets.map(preset => preset.template)]);
      return { project, documents: records, presets, assets: files, templates: Object.fromEntries(
        [...references].filter(key => Object.hasOwn(templates, key)).map(key => [key, templates[key]])) };
    });
  }

  function importProject(archive, files) {
    const incoming = validateProject(archive.project);
    const newIds = new Map(archive.documents.map(row => [documentId(row.id), crypto.randomUUID()]));
    const presetIds = new Map(archive.presets.map(row => [documentId(row.id), crypto.randomUUID()]));
    const templateIds = new Map(Object.keys(archive.templates).map(id => {
      if (!customTemplate.test(id)) throw dataError("Invalid archive template.");
      return [id, "custom-" + crypto.randomUUID()];
    }));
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
      return { id: newIds.get(row.id), schema: documentSchemaFor(row.kind), kind: row.kind, name: row.name,
        createdAt: row.createdAt, updatedAt: row.updatedAt, revision: 1, favorite: row.favorite === true,
        content, settings: { ...row.settings, template: templateFor(row.settings.template) },
        details, references: row.references, assetIds: row.assetIds };
    });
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
      await insertAssets(store, files);
      for (const row of copies) {
        await writeDocument(store, row);
        setAssignment(catalog, row.id, project.id);
      }
      return project;
    });
  }

  return {
    createProject, updateProject, deleteProject, moveToProject, storePreset, deletePreset, readProject, importProject,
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
    resolve: id => transact([documents, assets], "readonly", async store => {
      const document = await result(store(documents).get(documentId(id)));
      return document ? { document, assets: await collectAssets(store, [document]) } : null;
    }).then(async value => value && { ...(await resolveDocument(value.document, value.assets)), metadata: metadata(value.document) }),
    migrationStatus: () => transact([state], "readonly", async store =>
      (await result(store(state).get(migrationKey))) ?? { version: migrationVersion, pending: true }),
  };
}
