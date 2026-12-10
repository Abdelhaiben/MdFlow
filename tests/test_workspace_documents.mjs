import assert from "node:assert/strict";
import { test } from "node:test";
import { createWorkspaceDocuments, selectDocuments } from "../app/web/workspace-documents.js";
import { normalizeSession } from "../app/web/document-storage.js";
import { chooseMarkdownView, effectiveMarkdownView, restoreMarkdownView } from "../app/web/markdown-view.js";
import { defaultWordPageSource, wordPreviewFingerprint } from "../app/web/word-original.js";

test("Word Page View selects Original only when the imported content and layout match", async () => {
  const content = [{ type: "paragraph", text: "Original draft" }];
  const layout = { paper: "A4", orientation: "portrait", name: "Draft" };
  const original = { baseline: await wordPreviewFingerprint(content, layout) };
  assert.equal(await defaultWordPageSource(original, () => wordPreviewFingerprint(content, { ...layout, name: "Renamed" })), "original");
  assert.equal(await defaultWordPageSource(original, () => wordPreviewFingerprint(content, { ...layout, paper: "Letter" })), "draft");
  assert.equal(await defaultWordPageSource(original, () => wordPreviewFingerprint([{ type: "paragraph", text: "Edited" }], layout)), "draft");
  assert.equal(await defaultWordPageSource(original, () => wordPreviewFingerprint(content, layout)), "original");
  assert.equal(await defaultWordPageSource({ baseline: null }, () => { throw new Error("No baseline to compare."); }), "draft");
  assert.equal(await defaultWordPageSource(null, () => { throw new Error("No original."); }), "draft");
});

test("library views sort and search metadata without reading content", () => {
  const rows = [
    { id: "a", kind: "word", name: "Report 10", createdAt: 30, updatedAt: 45, favorite: true },
    { id: "b", kind: "markdown", name: "REPORT 2", createdAt: 35, updatedAt: 70, favorite: false },
    { id: "c", kind: "word", name: "Notes", createdAt: 5, updatedAt: 90, favorite: true },
  ];
  const options = (values) => selectDocuments(rows, values).map(row => row.id);
  assert.deepEqual(options({ view: "all", search: " report ", sort: "name" }), ["b", "a"]);
  assert.deepEqual(options({ view: "all", sort: "created" }), ["b", "a", "c"]);
  assert.deepEqual(options({ view: "favorites" }), ["c", "a"]);
  assert.deepEqual(options({ view: "recent", now: 7 * 86400000 + 60 }), ["c", "b"]);
  assert.deepEqual(options({ kind: "word", search: "report", projectIds: new Set(["a", "b"]) }), ["a"]);
});

test("workspace sessions accept valid IDs and only safe editor positioning", () => {
  assert.equal(normalizeSession({ version: 25 }), null);
  assert.equal(normalizeSession(null), null);
  assert.deepEqual(normalizeSession({ version: 1, open: ["a", "b", "a", false, "bad/id"],
    active: "missing", view: "bogus", sort: "bogus", views: { a: { anchor: 5, head: -1, pane: 1, draft: "private" } } }),
  { version: 1, open: ["a", "b"], active: null, views: { a: { anchor: 5, pane: 1 } }, view: "all", sort: "edited" });
});

test("Markdown defaults to Split on wide windows and preserves it during compact navigation", () => {
  const original = restoreMarkdownView();
  assert.equal(effectiveMarkdownView(original, false), "split");
  assert.equal(effectiveMarkdownView(original, true), "edit");
  const compactPreview = chooseMarkdownView(original, "preview", true);
  assert.equal(effectiveMarkdownView(compactPreview, true), "preview");
  assert.equal(effectiveMarkdownView(compactPreview, false), "split");
  assert.equal(chooseMarkdownView(compactPreview, "split", true), compactPreview);
  const wideEdit = chooseMarkdownView(compactPreview, "edit", false);
  assert.equal(effectiveMarkdownView(wideEdit, true), "edit");
  assert.equal(effectiveMarkdownView(wideEdit, false), "edit");
});

test("Markdown session modes round-trip independently alongside legacy pane state", () => {
  const session = normalizeSession({ version: 1, open: ["alpha", "beta", "legacy", "invalid"], active: "alpha",
    views: { alpha: { mode: "split", pane: 1, sourceTop: 250, previewTop: 320 },
      beta: { mode: "preview", anchor: 5 }, legacy: { pane: 1 }, invalid: { mode: "word", pane: 2 } } });
  assert.deepEqual(session.views.alpha, { mode: "split", pane: 1, sourceTop: 250, previewTop: 320 });
  assert.equal(effectiveMarkdownView(restoreMarkdownView(session.views.alpha), false), "split");
  assert.equal(effectiveMarkdownView(restoreMarkdownView(session.views.beta), false), "preview");
  assert.equal(effectiveMarkdownView(restoreMarkdownView(session.views.legacy), true), "preview");
  assert.deepEqual(session.views.invalid, {});
});

test("duplicate opens reuse one tab and switching never cancels an older save", async () => {
  const durable = new Map();
  const make = (id, kind) => ({ id, kind, name: id, revision: 1, createdAt: 1, updatedAt: 1, favorite: false });
  durable.set("alpha", { metadata: make("alpha", "markdown"), draft: { markdown: "alpha" }, missingAssets: [] });
  durable.set("beta", { metadata: make("beta", "word"), draft: { html: "<p>beta</p>" }, missingAssets: [] });
  let release;
  let started;
  const waiting = new Promise(resolve => { started = resolve; });
  const gate = new Promise(resolve => { release = resolve; });
  let reads = 0;
  const writes = [];
  let enabled = true;
  const storage = {
    async listMetadata() { return [...durable.values()].map(item => item.metadata); },
    async resolve(id) { reads++; return durable.get(id); },
    async save(id, kind, draft, revision) {
      writes.push([id, draft, revision]);
      if (writes.length === 1) { started(); await gate; }
      if (draft.markdown === "quota") throw new DOMException("Disk full", "QuotaExceededError");
      const metadata = { ...durable.get(id).metadata, revision: revision + 1 };
      durable.set(id, { metadata, draft, missingAssets: [] });
      return metadata;
    },
  };
  const model = createWorkspaceDocuments({ storage, enabled: () => enabled, capture: tab => tab.draft, changed() {}, delay: 60000 });
  await model.refresh();
  model.restore(["alpha", "gone", "beta"]);
  const [one, same, two] = await Promise.all([model.open("alpha"), model.open("alpha"), model.open("beta")]);
  assert.equal(one, same);
  assert.equal(reads, 2);
  assert.deepEqual(model.order(), ["alpha", "beta"]);
  one.draft = { markdown: "older pending change" };
  model.mark(one);
  const older = model.flush(one);
  await waiting;
  two.draft = { html: "<p>Independent edit</p>" };
  model.mark(two);
  assert.equal(await model.flush(two), true);
  one.draft = { markdown: "latest" };
  model.mark(one);
  const newer = model.flush(one);
  release();
  await older;
  assert.equal(await newer, true);
  assert.equal(writes[2][2], 2);
  assert.equal(durable.get("alpha").draft.markdown, "latest");
  assert.equal(durable.get("beta").draft.html, "<p>Independent edit</p>");
  one.draft = { markdown: "quota" };
  model.mark(one);
  assert.equal(await model.flush(one), false);
  assert.equal(one.status, "failed");
  assert.equal(model.dirty(one), true);
  model.drop("alpha");
  assert.equal((await model.open("alpha")).draft.markdown, "latest");
  enabled = false;
  model.forget();
  assert.equal(model.get("beta").revision, 0);
  assert.equal(await model.flushAll(), false);
});

test("a failed native preparation never saves HTML alone and a retry commits both", async () => {
  const metadata = { id: "native", kind: "word", name: "Native", revision: 1, createdAt: 1, updatedAt: 1, favorite: false };
  const previous = { file: new Blob(["base"]), design: "original" };
  const edited = { ...previous, edited: new Blob(["native revision"]) };
  const writes = [];
  let available = false;
  const workspace = createWorkspaceDocuments({
    storage: {
      resolve: async () => ({ metadata, draft: { html: "<p>Before</p>" }, wordOriginal: previous }),
      async save(...args) { writes.push(args); return { ...metadata, revision: metadata.revision + 1 }; },
    },
    enabled: () => true, capture: tab => tab.draft, changed() {}, delay: 60000,
    async prepareSave() {
      if (!available) throw new Error("The Word patcher is unavailable");
      return { draft: { html: "<p>Verified Word text</p>" }, wordOriginal: edited, replace: true };
    },
  });
  const tab = await workspace.open("native");
  tab.draft = { html: "<p>Pending edit</p>" };
  workspace.mark(tab);
  assert.equal(await workspace.flush(tab), false);
  assert.equal(writes.length, 0);
  assert.equal(tab.wordOriginal, previous);
  assert.equal(tab.status, "failed");
  assert.equal(workspace.dirty(tab), true);
  available = true;
  assert.equal(await workspace.flush(tab), true);
  assert.equal(writes[0][2].html, "<p>Verified Word text</p>");
  assert.equal(writes[0][7], edited);
  assert.equal(writes[0][8], true);
  assert.equal(tab.status, "saved");
});
