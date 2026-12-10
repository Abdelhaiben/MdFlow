import { createDocumentStorage, workspaceIds } from "../../app/web/document-storage.js";
import { loadDrafts, loadHistory, loadTemplates, openTransaction } from "../../app/web/draft-storage.js";
import { latexStarter } from "../../app/web/latex-templates.js";
import { legacyWordSignature, sha256, syncStatus } from "../../app/web/bridge-family.js";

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
}

async function verifyBulkActions(storage) {
  const temporary = await storage.createProject("Temporary group");
  const destination = await storage.createProject("Temporary destination");
  const first = await storage.create("markdown", { name: "Temporary notes", markdown: "First draft" });
  const second = await storage.create("word", { name: "Temporary report", html: "<p>Second draft</p>" });
  await storage.moveToProject(first.id, temporary.id);
  const expected = [{ ...first, projectId: temporary.id }, { ...second, projectId: null }];
  const stale = [expected[0], { ...expected[1], revision: second.revision + 1 }];
  await rejects(storage.moveDocuments(stale, destination.id), "ConflictError");
  const assignments = (await storage.listProjects()).assignments;
  equal(assignments[first.id], temporary.id, "A stale entry must roll back the entire move");
  assert(!Object.hasOwn(assignments, second.id), "A rejected move must leave unassigned entries unchanged");
  await storage.moveDocuments(expected, destination.id);
  equal(await storage.read(first.id), first, "Batch moves keep the saved document revision and content");
  await rejects(storage.deleteProjects([temporary, { ...destination, name: "Stale title" }]), "ConflictError");
  assert((await storage.listProjects()).projects.some(project => project.id === temporary.id), "A changed project must roll back the entire removal");
  await storage.deleteProjects([temporary, destination]);
  assert(!Object.hasOwn((await storage.listProjects()).assignments, first.id), "Bulk project removal unassigns documents");
  equal(await storage.read(second.id), second, "Bulk project removal keeps member documents intact");
  await rejects(storage.removeDocuments(stale), "ConflictError");
  equal(await storage.read(first.id), first, "A stale entry must roll back the entire draft deletion");
  await storage.removeDocuments(expected);
  assert(!await storage.read(first.id) && !await storage.read(second.id), "A valid deletion removes all selected drafts");
  const project = (await storage.listProjects()).projects[0];
  const original = { version: 1, name: "original.docx", file: new Blob(["original package"]), baseline: "a".repeat(64) };
  await storage.save("original-page-fixture", "word", { html: "<p>Original</p>", imported: true }, 0, false, project.id, null, original);
  equal(await (await storage.readProject(project.id)).wordOriginals.get("original-page-fixture").file.text(),
    "original package", "The archive snapshot includes the native source");
  checks.push("project membership, presets, atomic archive import, rollback, bulk actions, and original Word attachment scope");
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
  try { equal((await storage.list()).length, 3, "An unexpectedly closed connection must reopen"); }
  finally { IDBDatabase.prototype.transaction = transaction; }

  const originalId = "original-page-fixture";
  let fixture = await storage.resolve(originalId);
  equal(await fixture.wordOriginal.file.text(), "original package", "Original Word bytes survive a fresh page");
  let version = await storage.update(originalId, "word", { ...fixture.draft, html: "<p>Edited</p>" }, fixture.metadata.revision);
  fixture = await storage.resolve(originalId);
  equal(fixture.wordOriginal.baseline, "a".repeat(64), "Edits preserve the original Word baseline");
  const native = { ...fixture.wordOriginal, design: "original", edited: new Blob(["edited package"]),
    previous: fixture.wordOriginal.file, baseline: "b".repeat(64) };
  const nativeDraft = { ...fixture.draft, html: "<p>Native edit</p>" };
  await rejects(storage.save(originalId, "word", nativeDraft, version.revision - 1, false, null, null, native, true), "ConflictError");
  assert(!(await storage.resolve(originalId)).wordOriginal.edited, "A stale native edit leaves both sources unchanged");
  version = await storage.save(originalId, "word", nativeDraft, version.revision, false, null, null, native, true);
  const savedNative = await storage.resolve(originalId);
  equal(await savedNative.wordOriginal.file.text(), "original package", "A native edit retains the source file");
  equal(await savedNative.wordOriginal.edited.text(), "edited package", "A native edit stores the matching Word package");
  equal(await savedNative.wordOriginal.previous.text(), "original package", "Native undo survives in the same revision");
  equal(savedNative.wordOriginal.design, "original", "Native design stays distinct from template settings");
  equal(savedNative.draft.html, nativeDraft.html, "The editable draft is updated in the same revision");
  const duplicate = await storage.duplicate(originalId, "Editable copy", version.revision);
  const nativeCopy = await storage.resolve(duplicate.id);
  equal(await nativeCopy.wordOriginal.file.text(), "original package", "The duplicate can restore the imported DOCX");
  equal(await nativeCopy.wordOriginal.edited.text(), "edited package", "The duplicate includes the current native revision");
  equal(nativeCopy.wordOriginal.previous, undefined, "A duplicate starts its own recovery history");
  await storage.save(duplicate.id, "word", { ...nativeCopy.draft, html: "<p>Different copy</p>" },
    duplicate.revision, false, null, null, { ...nativeCopy.wordOriginal, edited: new Blob(["copy package"]) }, true);
  equal(await (await storage.resolve(originalId)).wordOriginal.edited.text(), "edited package", "Changing the duplicate preserves the source revision");
  await storage.remove(originalId, version.revision);
  const originalKey = "word-original:" + originalId;
  const originals = () => openTransaction(["document-state"], "readonly");
  equal(await request((await originals()).objectStore("document-state").get(originalKey)), undefined, "Deleting a draft removes its original Word file");
  const newOriginal = { ...fixture.wordOriginal, baseline: null };
  const add = IDBObjectStore.prototype.add;
  IDBObjectStore.prototype.add = function (value, key) {
    if (key === originalKey) throw new DOMException("Simulated interruption", "AbortError");
    return add.apply(this, arguments);
  };
  try {
    await rejects(storage.save(originalId, "word", fixture.draft, 0, false, null, null, newOriginal), "AbortError");
    equal(await storage.read(originalId), null, "Saving the draft and the original Word file is atomic");
  } finally { IDBObjectStore.prototype.add = add; }
  await storage.save(originalId, "word", fixture.draft, 0, false, null, null, newOriginal);
  await storage.moveToProject(duplicate.id, catalog.projects[0].id);

  const active = await storage.read(workspaceIds.markdown);
  const draft = latexStarter("article");
  const source = await storage.save("latex-integration", "latex", draft, 0, false, catalog.projects[0].id);
  equal((await storage.listMetadata()).find(row => row.id === source.id).kind, "latex", "LaTeX should appear in metadata");
  equal((await storage.listProjects()).assignments[source.id], catalog.projects[0].id, "New LaTeX documents inherit project membership");
  await storage.storeVersions([{ id: "latex-history", date: 5000, reason: "Before moving a TeX file",
    documentId: source.id, workspace: "latex", draft }]);
  const imported = await storage.readProject(catalog.projects[0].id);
  const projectCount = (await storage.listProjects()).projects.length;
  const documentCount = (await storage.listMetadata()).length;
  IDBObjectStore.prototype.add = function (value, key) {
    if (this.name === "document-state" && key?.startsWith("word-original:")) {
      throw new DOMException("Simulated interruption", "AbortError");
    }
    return add.apply(this, arguments);
  };
  try { await rejects(storage.importProject(imported, imported.assets), "AbortError"); }
  finally { IDBObjectStore.prototype.add = add; }
  equal((await storage.listProjects()).projects.length, projectCount, "Native package failure rolls back the new project");
  equal((await storage.listMetadata()).length, documentCount, "Native package failure rolls back the imported documents");
  const copy = await storage.importProject(imported, imported.assets);
  const snapshot = await storage.readProject(copy.id);
  const copiedWord = snapshot.documents.find(row => row.name === "Editable copy");
  assert(copiedWord && copiedWord.id !== duplicate.id, "Native archive import assigns an independent document ID");
  const importedWord = await storage.resolve(copiedWord.id);
  equal(await importedWord.wordOriginal.file.text(), "original package", "Archive import restores the original Word package");
  equal(await importedWord.wordOriginal.edited.text(), "copy package", "Archive import restores the current Word package");
  equal(importedWord.draft.html, "<p>Different copy</p>", "Archive import restores the matching semantic projection");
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
  const familyMember = await verifyBridge(storage);
  await storage.purge();
  equal(await request((await originals()).objectStore("document-state").get(originalKey)), undefined, "Remember Draft purge removes original Word files");
  equal(await request((await originals()).objectStore("document-state").get("word-original:" + copiedWord.id)), undefined, "Remember Draft purge removes archived Word files");
  equal(await storage.familyFor(familyMember), null, "Purge removes Bridge reverse lookups");
  equal((await storage.listStudioTemplates(null)).map(item => item.name), ["Personal paper"], "Purge preserves personal templates");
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

async function verifyBridge(storage) {
  const project = await storage.createProject("Bridge fixture");
  const sourceDraft = { markdown: "# Methods\n\nFirst finding.", name: "Methods", images: {} };
  const source = await storage.save("bridge-source", "markdown", sourceDraft, 0, false, project.id);
  const wordDraft = { html: "<h1>Methods</h1><p>First finding.</p>", name: "Methods Word", header: "Dept." };
  const before = (await storage.listMetadata()).length;
  const write = IDBObjectStore.prototype.put;
  IDBObjectStore.prototype.put = function (value, key) {
    if (this.name === "document-state" && key?.startsWith("bridge-family:")) {
      throw new DOMException("Simulated interruption", "AbortError");
    }
    return write.apply(this, arguments);
  };
  try { await rejects(storage.bridgeReview(source, null, "word", wordDraft), "AbortError"); }
  finally { IDBObjectStore.prototype.put = write; }
  equal((await storage.listMetadata()).length, before, "Failed family creation rolls back document and listing");
  equal(await storage.familyFor(source.id), null, "Failed family creation leaves no family index");
  const word = await storage.bridgeReview(source, null, "word", wordDraft);
  const latexDraft = latexStarter("article");
  const latex = await storage.bridgeReview(source, null, "latex", latexDraft);
  const family = await storage.familyFor(word.id);
  equal(family.members.map(item => item.id), [source.id, word.id, latex.id], "Family links all native IDs");
  equal(syncStatus(family, source.id, word.id), "unchanged", "Approved creation establishes the baseline");
  const renamed = await storage.rename(word.id, "Renamed Word", word.revision);
  equal(syncStatus(await storage.familyFor(word.id), source.id, word.id), "unchanged", "Renaming keeps the same fingerprint");
  const newWord = await storage.update(word.id, "word", { ...wordDraft, html: "<p>Independent finding.</p>" }, renamed.revision);
  const updatedSource = await storage.update(source.id, "markdown", { ...sourceDraft, markdown: "New finding." }, source.revision);
  equal(syncStatus(await storage.familyFor(word.id), source.id, word.id), "both", "Independent content edits produce a two-sided conflict");
  await rejects(storage.bridgeReview(source, newWord, "word", wordDraft), "ConflictError");
  try {
    IDBObjectStore.prototype.put = function (value, key) {
      if (this.name === "document-state" && key?.startsWith("bridge-family:")) throw new DOMException("Interrupted", "AbortError");
      return write.apply(this, arguments);
    };
    await rejects(storage.bridgeReview(updatedSource, newWord, "word", wordDraft), "AbortError");
  } finally { IDBObjectStore.prototype.put = write; }
  equal(await storage.read(word.id), newWord, "Failed update keeps the target unchanged");
  equal(await storage.readVersions(word.id), [], "A failed update rolls back the recovery change");
  const merged = await storage.bridgeReview(updatedSource, newWord, "word", wordDraft);
  equal(merged.settings.header, "Dept.", "An update retains settings");
  equal((await storage.readVersions(word.id))[0].draft.html, "<p>Independent finding.</p>", "Approved update saves the previous target");

  const original = new Blob(["LaTeX template fixture"]);
  const template = { version: 1, name: "Personal paper", kind: "latex", mode: "native", projectId: null,
    sourceFingerprint: await sha256(await original.arrayBuffer()), profile: {}, design: {}, capabilities: { native: true, profile: false },
    createdAt: Date.now(), updatedAt: Date.now(), diagnostics: [], listed: true };
  const resource = { original, filename: "project.zip", tree: latexDraft.latex };
  const personal = await storage.saveStudioTemplate({ ...template, id: "studio-personal" }, resource);
  const scoped = await storage.saveStudioTemplate({ ...template, id: "studio-project", name: "Project paper", projectId: project.id }, resource);
  equal((await storage.listStudioTemplates(project.id)).length, 2, "Project view lists project and personal templates");
  equal((await storage.readStudioTemplate(personal.id)).resource.tree, latexDraft.latex, "Native template resources round-trip");
  await storage.applyStudioSettings(latex.id, "latex", { ...latexDraft, studioMode: "native", studioTemplate: scoped.id }, latex.revision, () => {});
  const exported = await storage.readProject(project.id);
  equal(exported.studioTemplates.length, 1, "Export omits unrelated personal resources");
  const imported = await storage.importProject(exported, exported.assets);
  const restored = await storage.readProject(imported.id);
  assert(restored.families[0].id !== family.id, "Import assigns a new family ID");
  assert(restored.studioTemplates[0].template.id !== scoped.id, "Import assigns a new template ID");
  equal(restored.documents.find(row => row.kind === "latex").settings.studioTemplate, restored.studioTemplates[0].template.id, "Template assignments are remapped");
  await storage.moveToProject(word.id, null);
  const partial = await storage.readProject(project.id);
  assert(!partial.families[0].members.some(item => item.id === word.id), "Partial archives omit outside member IDs");
  assert(!partial.families[0].baselines.some(item => item.source === word.id || item.target === word.id), "Partial archives omit outside baselines");
  await storage.deleteProject(project.id);
  equal((await storage.familyFor(source.id)).members.length, 3, "Project deletion keeps family membership");
  await storage.detachRepresentation(word.id, merged.revision);
  equal(await storage.familyFor(word.id), null, "Detaching clears reverse lookup");
  assert(await storage.read(word.id), "Detaching preserves the draft");
  await storage.remove(source.id, updatedSource.revision);
  assert(await storage.read(latex.id), "Deleting one representation preserves siblings");
  equal((await storage.familyFor(latex.id)).members.length, 1, "Sibling lookup remains valid");
  const earlier = await storage.create("markdown", sourceDraft);
  const legacy = await storage.create("word", { ...wordDraft, sourceDocument: earlier.id, source: await sha256(legacyWordSignature(sourceDraft)) });
  const wrong = await storage.create("word", { ...wordDraft, sourceDocument: earlier.id, source: "unverified" });
  await rejects(storage.linkLegacy(earlier.id, wrong.id), "DataError");
  equal(syncStatus(await storage.linkLegacy(earlier.id, legacy.id), earlier.id, legacy.id), "unreviewed", "Verified provenance can link without a guessed baseline");
  checks.push("Bridge atomic creation, conflict review, rollback, recovery, archive remapping, detachment and template persistence");
  return latex.id;
}

globalThis.documentStorageTests = (async () => {
  const storage = createDocumentStorage();
  if (sessionStorage.getItem("reload")) await verifyReload(storage);
  else {
    await verifyMigration(storage);
    await verifyStorage(storage);
    await verifyProjects(storage);
    await verifyBulkActions(storage);
    sessionStorage.setItem("reload", "true");
  }
  return { checks };
})().catch(error => ({ error: error.stack || String(error) }));
