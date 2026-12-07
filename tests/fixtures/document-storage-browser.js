import { createDocumentStorage, workspaceIds } from "../../app/web/document-storage.js";
import { loadDrafts, loadHistory, loadTemplates, openTransaction } from "../../app/web/draft-storage.js";
import { latexStarter } from "../../app/web/latex-templates.js";

const png = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLttAAAAABJRU5ErkJggg==";
const jpeg = "data:image/jpeg;base64,/9j/2Q==";
const legacyMarkdown = { markdown: "# Échantillon 结果\r\n\r\n![Plot](images/plot.png)", name: "Research",
  images: { "images/plot.png": png }, template: "custom-thesis", tableStyle: "striped", starter: false };
const legacyWord = { html: '<p>Editable math</p><img alt="Plot" src="' + png + '">', name: "Thesis",
  template: "custom-thesis", originalName: "Thesis.docx", source: "source-id", imported: true, dirty: true,
  paper: "A4", orientation: "landscape", header: "Department", footer: "Draft", pageNumbers: true, toc: true,
  tableStyle: "striped", diagnostics: { comments: true, missingImages: 2 } };
const legacyDrafts = { markdown: legacyMarkdown, word: legacyWord, workspace: "word" };
const legacyHistory = Array.from({ length: 15 }, (_, index) => ({
  id: "historic-" + index, date: 200 - index, workspace: index % 2 ? "word" : "markdown",
  reason: "Before opening a file", draft: index % 2 ? legacyWord : legacyMarkdown,
}));
const templates = { "custom-thesis": { name: "Thesis", header: "Department" } };
const checks = [];

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function equal(actual, expected, message) {
  const stable = value => JSON.stringify(value, (_, entry) => entry && typeof entry === "object" && !Array.isArray(entry)
    ? Object.fromEntries(Object.keys(entry).sort().map(key => [key, entry[key]])) : entry);
  if (stable(actual) !== stable(expected)) throw new Error(message + "\nActual: " + stable(actual));
}

async function rejects(promise, name) {
  try { await promise; }
  catch (error) { assert(error.name === name, "Wanted " + name + ", received " + error); return; }
  throw new Error("Expected " + name);
}

function request(job) {
  return new Promise((resolve, reject) => {
    job.onsuccess = () => resolve(job.result);
    job.onerror = () => reject(job.error);
  });
}

function completion(tx) {
  return new Promise((resolve, reject) => {
    tx.oncomplete = resolve;
    tx.onabort = () => reject(tx.error);
  });
}

async function legacyDatabase() {
  const opening = indexedDB.open("markdown-to-word", 1);
  opening.onupgradeneeded = () => opening.result.createObjectStore("drafts");
  const db = await request(opening);
  const tx = db.transaction("drafts", "readwrite");
  const done = completion(tx);
  const store = tx.objectStore("drafts");
  store.put(legacyDrafts, "current");
  store.put(legacyHistory, "history");
  store.put(templates, "templates");
  await done;
  return db;
}

async function verifyMigration(storage) {
  const open = indexedDB.open;
  indexedDB.open = () => { throw new DOMException("Unavailable", "UnknownError"); };
  try { await rejects(storage.migrationStatus(), "UnknownError"); }
  finally { indexedDB.open = open; }

  const old = await legacyDatabase();
  try { await rejects(storage.migrate(), "BlockedError"); }
  finally { old.close(); }
  equal(await storage.migrationStatus(), { version: 1, pending: true }, "Unstarted migration should be retryable");

  const put = IDBObjectStore.prototype.put;
  IDBObjectStore.prototype.put = function (value, key) {
    if (this.name === "document-state" && key === "migration") {
      this.transaction.abort();
      throw new DOMException("Interrupted before commit", "AbortError");
    }
    return put.apply(this, arguments);
  };
  try { await rejects(storage.migrate(), "AbortError"); }
  finally { IDBObjectStore.prototype.put = put; }
  equal(await loadDrafts(), legacyDrafts, "Failed migration must leave both original drafts intact");
  equal(await loadHistory(), legacyHistory, "Failed migration must leave original history intact");
  equal(await loadTemplates(), templates, "Failed migration must leave original templates intact");
  equal(await storage.list(), [], "Interrupted transaction must roll back the document index");
  equal(await storage.readVersions(), [], "Interrupted transaction must roll back snapshots");
  equal(await storage.migrationStatus(), { version: 1, pending: true }, "Interrupted transaction must remain retryable");

  await Promise.all([storage.migrate(), storage.migrate()]);
  const status = await storage.migrationStatus();
  assert(status.version === 1 && Number.isSafeInteger(status.completedAt), "Migration must record completion");
  await storage.migrate();
  equal(await storage.migrationStatus(), status, "Migration status must be stable on replay");
  const restored = await storage.loadWorkspace();
  equal(restored.drafts, legacyDrafts, "Exact legacy workspace must round-trip");
  equal(restored.revisions, { markdown: 1, word: 1 }, "Each legacy draft needs an independent revision");
  equal(restored.missingAssets, [], "Both legacy image workflows must resolve");
  const history = await storage.readVersions();
  equal(history.map(({ documentId, missingAssets, ...entry }) => entry), legacyHistory, "Legacy history data and times must round-trip");
  equal((await storage.list()).length, 2, "Replayed migration must not duplicate documents");
  equal(await loadDrafts(), legacyDrafts, "Successful migration must retain originals");
  equal(await loadTemplates(), templates, "Migration must not move or rewrite templates");
  checks.push("schema upgrade, blocked/unavailable database, interrupted transaction, rollback, exact legacy migration and idempotence");
}

async function verifyStorage(storage) {
  const old = await storage.read(workspaceIds.markdown);
  const phase2a = await openTransaction(["documents", "document-list"], "readwrite");
  const done = completion(phase2a);
  const { favorite, ...oldShape } = old;
  phase2a.objectStore("documents").put({ ...oldShape, schema: 1 });
  const { content, references, assetIds, settings, details, ...oldMetadata } = oldShape;
  phase2a.objectStore("document-list").put({ ...oldMetadata, schema: 1 });
  await done;
  equal((await storage.listMetadata()).find(row => row.id === old.id).favorite, false, "Existing Phase 2A metadata defaults to unfavorited");
  const upgraded = await storage.favorite(old.id, true, old.revision);
  equal(upgraded.schema, 2, "Editing a Phase 2A favorite upgrades just that document");
  equal((await storage.resolve(old.id)).draft, legacyMarkdown, "Upgrading Phase 2A metadata preserves text and attachments");
  const md = await storage.create("markdown", { markdown: "# New", name: "Two", images: { "plot.png": png } });
  const word = await storage.create("word", { html: legacyWord.html, name: "Independent" });
  const shared = md.assetIds[0];
  equal(word.assetIds, [shared], "A binary asset must be shared across document types");
  equal((await storage.getAsset(shared)).mime, "image/png", "An asset keeps its MIME type");
  assert((await storage.getAsset(shared)).size > 0, "An asset stores its size");
  equal(await storage.read(md.id), md, "Document must be retrievable");
  assert(!("content" in (await storage.list())[0]), "Listing metadata must omit document content");
  const transaction = IDBDatabase.prototype.transaction;
  IDBDatabase.prototype.transaction = function (stores, mode) {
    equal(stores, ["document-list"], "The library must query its metadata store alone");
    return transaction.call(this, stores, mode);
  };
  try { assert((await storage.listMetadata()).some(row => row.id === md.id), "Library listing needs saved document metadata."); }
  finally { IDBDatabase.prototype.transaction = transaction; }

  const renamed = await storage.rename(md.id, "Named", md.revision);
  equal((await storage.resolve(renamed.id)).draft.markdown, "# New", "Renaming must preserve content");
  const updated = await storage.update(renamed.id, "markdown", { markdown: "# Updated", name: "Named",
    images: { "plot.png": png } }, renamed.revision);
  await rejects(storage.update(updated.id, "markdown", { markdown: "Stale" }, renamed.revision), "ConflictError");
  const results = await Promise.allSettled([
    storage.rename(updated.id, "One concurrent winner", updated.revision),
    storage.rename(updated.id, "Another concurrent attempt", updated.revision),
  ]);
  equal(results.filter(result => result.status === "fulfilled").length, 1, "Only one concurrent writer may advance a revision");
  assert(results.some(result => result.reason?.name === "ConflictError"), "The stale write must be rejected");
  const beforeFavorite = await storage.read(updated.id);
  const last = await storage.favorite(beforeFavorite.id, true, beforeFavorite.revision);
  equal(last.updatedAt, beforeFavorite.updatedAt, "Favoriting does not bump edited time");
  equal((await storage.listMetadata()).find(row => row.id === last.id).favorite, true, "Favorite persists in the library");
  const copy = await storage.duplicate(last.id, "Independent copy", last.revision);
  assert(copy.id !== last.id && copy.favorite === false, "Duplicate needs an independent ID and favorite state");
  equal(copy.assetIds, last.assetIds, "A duplicate may share immutable image data");
  const changedCopy = await storage.update(copy.id, "markdown", { name: "Independent copy", markdown: "Separate content" }, copy.revision);
  equal((await storage.resolve(last.id)).draft.markdown, "# Updated", "Updating the copy never changes its original");
  await storage.remove(copy.id, changedCopy.revision);
  equal((await storage.read(word.id)).name, "Independent", "Updating Markdown must leave Word unchanged");
  assert((await storage.list()).some(row => row.id === last.id && row.revision === last.revision), "The recent index must reflect the saved revision");

  const add = IDBObjectStore.prototype.add;
  IDBObjectStore.prototype.add = function () {
    if (this.name === "document-assets") throw new DOMException("Simulated quota limit", "QuotaExceededError");
    return add.apply(this, arguments);
  };
  try { await rejects(storage.saveAsset(last.id, "new.jpg", jpeg, last.revision), "QuotaExceededError"); }
  finally { IDBObjectStore.prototype.add = add; }
  equal(await storage.read(last.id), last, "A failed asset write must leave the document and its revision intact");
  const attached = await storage.saveAsset(last.id, "new.jpg", jpeg, last.revision);
  equal((await storage.resolve(last.id)).draft.images["new.jpg"], jpeg, "A saved asset resolves through its document reference");
  equal((await storage.getAsset(attached.assetIds[1])).filename, "new.jpg", "Stored asset preserves a filename");

  await storage.storeVersions([{ id: "snapshot-shared", date: 301, reason: "Before removal", documentId: word.id,
    workspace: "word", draft: { html: legacyWord.html, name: "Deleted document" } }]);
  await storage.remove(word.id, word.revision);
  assert(await storage.getAsset(shared), "Deleting Word must not remove an asset also used by Markdown and history");
  await storage.remove(last.id, attached.revision);
  equal(await storage.getAsset(attached.assetIds[1]), null, "An image without any owner must be cleaned up");
  assert(await storage.getAsset(shared), "Deletion must preserve the shared historical image");
  equal((await storage.readVersions(word.id)).map(row => row.id), ["snapshot-shared"], "Deleted documents keep their recovery versions");
  await storage.storeVersions(Array.from({ length: 16 }, (_, index) => ({
    id: "retained-" + index, date: 400 + index, workspace: "word", reason: "Retention",
    draft: { html: "<p>Version</p>" },
  })));
  equal((await storage.readVersions()).length, 15, "History must remain bounded");
  equal(await storage.readVersions(word.id), [], "Evicted snapshots leave the per-document index");
  assert(await storage.getAsset(shared), "Evicting history must keep images used by live documents");
  await storage.saveSession({ version: 1, open: [workspaceIds.markdown, "missing-id", workspaceIds.word, workspaceIds.markdown],
    active: workspaceIds.word, view: "editor", sort: "created",
    views: { [workspaceIds.markdown]: { mode: "preview", previewTop: 324 },
      [workspaceIds.word]: { paged: true, wordAnchor: 5, wordHead: 8, draft: "excluded" } } });
  checks.push("document CRUD, sparse recent index, independent documents, revision conflicts, asset quota rollback and history retention");
}

async function verifyProjects(storage) {
  const legacy = await storage.read(workspaceIds.markdown);
  equal((await storage.listProjects()).assignments, {}, "Existing documents must begin unassigned");
  const first = await storage.createProject("Field notes");
  const second = await storage.createProject("Field notes");
  equal(second.name, "Field notes (2)", "Duplicate project names receive a suffix");
  const preset = await storage.storePreset({ name: "Proof", template: "modern", paper: "A4", orientation: "landscape",
    tableStyle: "striped", header: "Field notes", footer: "", pageNumbers: true, toc: false }, null, first.id);
  await storage.updateProject(first.id, { name: "Field report", defaultPreset: preset.id });
  await storage.moveToProject(legacy.id, first.id);
  equal(await storage.read(legacy.id), legacy, "Moving must preserve the exact saved document and revision");
  const snapshot = await storage.readProject(first.id);
  equal(snapshot.project.defaultPreset, preset.id, "Project defaults survive storage");
  equal(snapshot.documents.map(row => row.id), [legacy.id], "Project export contains just members");
  const imported = await storage.importProject(snapshot, snapshot.assets);
  const roundTrip = await storage.readProject(imported.id);
  equal(roundTrip.project.name, "Field report (2)", "Import must make a new project");
  assert(roundTrip.documents[0].id !== legacy.id, "Imported documents receive new IDs");
  assert(roundTrip.project.defaultPreset !== preset.id, "Imported presets receive new IDs");
  equal(roundTrip.documents[0].assetIds, legacy.assetIds, "Import must preserve referenced image hashes");
  await storage.deleteProject(imported.id);
  assert(await storage.read(roundTrip.documents[0].id), "Deleting a project keeps its documents");
  await storage.remove(roundTrip.documents[0].id, 1);
  const write = IDBObjectStore.prototype.put;
  IDBObjectStore.prototype.put = function (...args) {
    if (this.name === "document-list") throw new DOMException("Simulated quota", "QuotaExceededError");
    return write.apply(this, args);
  };
  try { await rejects(storage.importProject(snapshot, snapshot.assets), "QuotaExceededError"); }
  finally { IDBObjectStore.prototype.put = write; }
  equal((await storage.listProjects()).projects.map(row => row.id), [first.id, second.id], "Failed imports must roll back projects");
  equal((await storage.list()).length, 2, "Failed imports must roll back documents");
  await storage.moveToProject(legacy.id, second.id);
  await storage.deleteProject(second.id);
  equal((await storage.listProjects()).assignments, {}, "Deleting a project returns its members to the library");
  await storage.moveToProject(legacy.id, first.id);
  checks.push("project membership, presets, atomic archive import, rollback and safe deletion");
}

async function verifyReload(storage) {
  const { session } = await storage.readSession();
  equal(session, { version: 1, open: [workspaceIds.markdown, "missing-id", workspaceIds.word], active: workspaceIds.word,
    view: "editor", sort: "created", views: { [workspaceIds.markdown]: { mode: "preview", previewTop: 324 },
      [workspaceIds.word]: { paged: true, wordAnchor: 5, wordHead: 8 } } },
    "Session order and editor state must survive browser reload");
  equal((await storage.loadWorkspace()).drafts, legacyDrafts, "Committed documents and assets must survive a fresh page");
  const catalog = await storage.listProjects();
  equal(catalog.projects[0].name, "Field report", "Project metadata survives a fresh page");
  equal(catalog.assignments[workspaceIds.markdown], catalog.projects[0].id, "Membership survives reload");
  equal((await storage.listMetadata()).find(row => row.id === workspaceIds.markdown).favorite, true, "Favorites survive a fresh page");
  const transaction = IDBDatabase.prototype.transaction;
  let closed = false;
  IDBDatabase.prototype.transaction = function () {
    if (!closed) { closed = true; this.close(); }
    return transaction.apply(this, arguments);
  };
  try { equal((await storage.list()).length, 2, "An unexpectedly closed connection must reopen"); }
  finally { IDBDatabase.prototype.transaction = transaction; }

  const active = await storage.read(workspaceIds.markdown);
  const draft = latexStarter("article");
  const source = await storage.save("latex-integration", "latex", draft, 0, false, catalog.projects[0].id);
  equal((await storage.listMetadata()).find(row => row.id === source.id).kind, "latex", "LaTeX should appear in metadata");
  equal((await storage.listProjects()).assignments[source.id], catalog.projects[0].id, "New LaTeX documents inherit project membership");
  await storage.storeVersions([{ id: "latex-history", date: 5000, reason: "Before moving a TeX file",
    documentId: source.id, workspace: "latex", draft }]);
  const imported = await storage.readProject(catalog.projects[0].id);
  const copy = await storage.importProject(imported, imported.assets);
  const snapshot = await storage.readProject(copy.id);
  const copied = snapshot.documents.find(row => row.kind === "latex");
  const copiedDraft = (await storage.resolve(copied.id)).draft;
  equal(copiedDraft.latex, { ...draft.latex, imported: true }, "The archive must preserve the source tree and require trust on compile");
  assert(copied.id !== source.id, "Archive export must preserve the original document");
  equal((await storage.readVersions(source.id))[0].draft, draft, "Recovery must preserve all source files");
  await storage.update(source.id, "latex", draft, 1);
  await rejects(storage.update(source.id, "latex", draft, 1), "ConflictError");
  const tx = await openTransaction(["document-assets"], "readwrite");
  const done = completion(tx);
  tx.objectStore("document-assets").delete(active.assetIds[0]);
  await done;
  equal((await storage.resolve(active.id)).missingAssets, active.assetIds, "A missing document asset must be reported");
  await storage.purge();
  const disabled = createDocumentStorage({ canPersist: () => false });
  await rejects(disabled.migrate({ markdown: legacyMarkdown }), "NotAllowedError");
  await rejects(disabled.create("word", legacyWord), "NotAllowedError");
  await rejects(disabled.create("latex", draft), "NotAllowedError");
  await rejects(disabled.createProject("Private project"), "NotAllowedError");
  equal((await disabled.listProjects()).projects, [], "Turning off Remember draft purges saved projects");
  await rejects(disabled.saveWorkspace({ markdown: { draft: legacyMarkdown, revision: 0 } }, "markdown"), "NotAllowedError");
  await rejects(disabled.storeVersions([legacyHistory[0]]), "NotAllowedError");
  equal(await disabled.list(), [], "Remember draft off must write no document records");
  equal(await disabled.readVersions(), [], "Remember draft off must write no snapshots");
  equal(await loadDrafts(), undefined, "Purging must remove old drafts as requested");
  equal(await loadTemplates(), templates, "Purging drafts must preserve templates");
  const fallback = { markdown: { markdown: "Legacy localStorage draft", name: "Fallback" }, word: legacyWord };
  await storage.migrate(fallback);
  equal((await storage.loadWorkspace()).drafts.markdown.markdown, fallback.markdown.markdown, "Older localStorage-only draft must migrate");
  await storage.purge();
  const legacy = await openTransaction(["drafts"], "readwrite");
  const finished = completion(legacy);
  legacy.objectStore("drafts").put({ markdown: { markdown: 12 } }, "current");
  await finished;
  await rejects(storage.migrate(), "DataError");
  equal(await loadDrafts(), { markdown: { markdown: 12 } }, "Malformed legacy drafts must be retained for recovery");
  equal(await storage.list(), [], "Malformed input must never leave a partial migration");
  checks.push("reload, closed connection recovery, missing assets, opt-out purge, localStorage fallback and malformed legacy data");
}

globalThis.documentStorageTests = (async () => {
  const storage = createDocumentStorage();
  if (sessionStorage.getItem("reload")) await verifyReload(storage);
  else {
    await verifyMigration(storage);
    await verifyStorage(storage);
    await verifyProjects(storage);
    sessionStorage.setItem("reload", "true");
  }
  return { checks };
})().catch(error => ({ error: error.stack || String(error) }));
