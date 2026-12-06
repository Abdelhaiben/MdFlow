import assert from "node:assert/strict";
import { test } from "node:test";

async function fixture(name) {
  const requests = [];
  const values = new Map([
    ["current", { markdown: { markdown: "# Saved" } }],
    ["history", [{ id: "older", date: 1 }]],
    ["templates", { thesis: { name: "Thesis" } }],
  ]);
  globalThis.indexedDB = {
    open(database) {
      assert.equal(database, "markdown-to-word");
      const request = {};
      requests.push(request);
      return request;
    },
  };
  const storage = await import("../app/web/draft-storage.js?" + name);
  function finish(index) {
    const db = {
      closed: false,
      close() { this.closed = true; },
      transaction(store) {
        assert.equal(store, "drafts");
        if (this.closed) throw new DOMException("Closed", "InvalidStateError");
        const transaction = { objectStore: () => ({
          get(key) {
            const request = {};
            queueMicrotask(() => {
              request.result = values.get(key);
              request.onsuccess?.();
            });
            return request;
          },
          put(value, key) { values.set(key, value); return {}; },
        }) };
        setImmediate(() => transaction.oncomplete());
        return transaction;
      },
    };
    requests[index].result = db;
    requests[index].onsuccess();
    return db;
  }
  return { storage, requests, finish, values };
}

test("a failed open is shared and retryable", async () => {
  const { storage, requests, finish } = await fixture("failure");
  const first = storage.loadDrafts();
  const second = storage.loadHistory();
  assert.equal(requests.length, 1);
  requests[0].error = new Error("Temporary failure");
  requests[0].onerror();
  await Promise.all([assert.rejects(first, /Temporary/), assert.rejects(second, /Temporary/)]);
  const retry = storage.loadDrafts();
  finish(1);
  assert.deepEqual(await retry, { markdown: { markdown: "# Saved" } });
});

test("blocked stale handles close without disturbing the retry", async () => {
  const { storage, requests, finish } = await fixture("blocked");
  const first = storage.loadDrafts();
  requests[0].onblocked();
  await assert.rejects(first, /blocking draft storage/);
  const second = storage.loadTemplates();
  assert.equal(finish(0).closed, true);
  finish(1);
  assert.deepEqual(await second, { thesis: { name: "Thesis" } });
  assert.deepEqual(await storage.loadHistory(), [{ id: "older", date: 1 }]);
  assert.equal(requests.length, 2);
});

test("version changes and unexpected closes reopen without deleting saved data", async () => {
  const { storage, requests, finish, values } = await fixture("close");
  const saving = storage.storeDrafts({ markdown: "new" });
  const first = finish(0);
  await saving;
  first.onversionchange();
  assert.equal(first.closed, true);
  const reading = storage.loadDrafts();
  const second = finish(1);
  assert.deepEqual(await reading, { markdown: "new" });
  second.closed = true;
  second.onclose();
  const history = storage.loadHistory();
  finish(2);
  assert.deepEqual(await history, [{ id: "older", date: 1 }]);
  assert.equal(values.size, 3);
  assert.equal(requests.length, 3);
});

test("template saves and history merges preserve data without a prior successful read", async () => {
  const { storage, requests, finish } = await fixture("preserve");
  const unavailable = storage.loadTemplates();
  requests[0].error = new Error("Read failed");
  requests[0].onerror();
  await assert.rejects(unavailable, /Read failed/);

  const template = storage.saveTemplate("report", { name: "Report" });
  finish(1);
  assert.deepEqual(await template, { thesis: { name: "Thesis" }, report: { name: "Report" } });

  const local = { id: "newer", date: 2 };
  assert.deepEqual(await storage.mergeHistory([local]), [local, { id: "older", date: 1 }]);
  assert.deepEqual(await storage.mergeHistory([local]), [local, { id: "older", date: 1 }]);
});
