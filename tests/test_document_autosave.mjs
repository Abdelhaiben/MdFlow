import assert from "node:assert/strict";
import { test } from "node:test";
import { createDocumentAutosave } from "../app/web/document-autosave.js";

test("autosave scopes revisions by document and serializes the latest queued changes", async () => {
  let markdown = "legacy";
  let word = "<p>Original</p>";
  const calls = [];
  const statuses = [];
  let finishOld;
  const firstWrite = new Promise(resolve => { finishOld = resolve; });
  let startOld;
  const started = new Promise(resolve => { startOld = resolve; });
  const autosave = createDocumentAutosave({
    capture: () => ({ markdown: { markdown }, word: { html: word }, workspace: "markdown" }),
    enabled: () => true, onState: status => statuses.push(status),
    async persist(changes) {
      calls.push(changes);
      if (calls.length === 1) { startOld(); await firstWrite; }
      return Object.fromEntries(Object.entries(changes).map(([kind, { revision }]) => [kind, revision + 1]));
    },
  });
  autosave.reset({ drafts: { workspace: "markdown" }, revisions: { markdown: 3, word: 7 } });
  markdown = "slow change";
  autosave.changed();
  const old = autosave.flush();
  await started;
  markdown = "latest change";
  word = "<p>Independent Word edit</p>";
  autosave.changed();
  const next = autosave.flush();
  finishOld();
  assert.equal(await old, true);
  assert.equal(await next, true);
  assert.deepEqual(Object.keys(calls[0]), ["markdown"]);
  assert.equal(calls[0].markdown.revision, 3);
  assert.equal(calls[1].markdown.revision, 4);
  assert.equal(calls[1].markdown.draft.markdown, "latest change");
  assert.equal(calls[1].word.revision, 7);
  assert.equal(await autosave.flush(), true);
  assert.equal(calls.length, 2);
  assert.equal(statuses.at(-1), "saved");
});

test("autosave retries transient errors without claiming a quota failure was saved", async () => {
  let enabled = true;
  let error = "UnknownError";
  const states = [];
  let attempts = 0;
  let markdown = "draft";
  const autosave = createDocumentAutosave({
    capture: () => ({ markdown: { markdown }, workspace: "markdown" }),
    enabled: () => enabled, onState: (state, failure) => states.push([state, failure?.name]),
    async persist() {
      attempts++;
      if (error) {
        const failure = error;
        if (error === "UnknownError") error = null;
        throw new DOMException("Storage unavailable", failure);
      }
      return { markdown: 1 };
    },
  });
  assert.equal(await autosave.flush(), true);
  assert.equal(attempts, 2);
  assert.deepEqual(states.at(-1), ["saved", undefined]);
  markdown = "new draft";
  error = "QuotaExceededError";
  assert.equal(await autosave.flush(), false);
  assert.equal(attempts, 3);
  assert.deepEqual(states.at(-1), ["failed", "QuotaExceededError"]);
  enabled = false;
  assert.equal(await autosave.flush(), false);
  assert.equal(attempts, 3);
});
