import assert from "node:assert/strict";
import test from "node:test";
import { createIntegrationService, IntegrationError, sanitizeCapture } from "../app/web/integration-service.js";

function fixture() {
  let now = 10000, durable = true;
  const project = crypto.randomUUID(), secretProject = crypto.randomUUID();
  const document = crypto.randomUUID(), secretDocument = crypto.randomUUID();
  const client = crypto.randomUUID(), browser = crypto.randomUUID(), other = crypto.randomUUID();
  const rows = [
    { id: document, name: "Report", kind: "markdown", revision: 1 },
    { id: secretDocument, name: "Private", kind: "word", revision: 2 },
  ];
  const catalog = { projects: [{ id: project, name: "Shared" }, { id: secretProject, name: "Private" }],
    assignments: { [document]: project, [secretDocument]: secretProject } };
  const executed = [];
  const workspace = {
    profile: () => "desktop-1", durable: () => durable, busy: () => false, catalog: async () => catalog,
    rows: async () => rows,
    read: async ({ id }) => ({ id, text: "saved secret", revision: rows.find(row => row.id === id).revision }),
    review: async (op, args, scope) => ({ text: args.text, projectId: scope.projectId }),
    execute: async (op, args, options) => {
      options.guard();
      if (args.id && rows.find(row => row.id === args.id)?.revision !== args.revision) throw new IntegrationError("conflict");
      executed.push({ op, args, options });
      return { saved: !options.sessionOnly, ...(op === "export_document" ? { artifact: { base64: "QQ==" } } : {}) };
    },
  };
  const service = createIntegrationService(workspace, { now: () => now });
  service.setEnabled(true);
  for (const [id, isBrowser] of [[client, false], [browser, true], [other, false]]) service.grant({
    id, browser: isBrowser, label: isBrowser ? "Browser" : "External client", expires: 999999,
    permissions: ["list_documents", "list_projects", "read_document", "propose_edit", "export_document"],
    projects: [project], documents: [],
  });
  const call = (op, args, fields = {}) => service.dispatch({ client, requestId: crypto.randomUUID(), relay: crypto.randomUUID(), op, args, ...fields });
  return { service, workspace, call, project, secretProject, document, secretDocument, browser, client, other, rows, executed,
    catalog, advance(value) { now += value; }, disableDrafts() { durable = false; service.purge(); } };
}

test("metadata, content, and capture have independent scopes with no listing leakage", async () => {
  const f = fixture();
  assert.deepEqual((await f.call("list_projects", {})).items.map(row => row.name), ["Shared"]);
  assert.deepEqual((await f.call("list_documents", { limit: 1 })).items.map(row => row.name), ["Report"]);
  assert.equal((await f.call("list_documents", { projectId: f.secretProject })).status, "forbidden");
  assert.equal((await f.call("read_document", { id: f.secretDocument })).status, "forbidden");
  assert.equal((await f.call("read_document", { id: f.document })).text, "saved secret");
  assert.equal((await f.call("list_documents", {}, { client: f.browser })).status, "forbidden");
  assert.equal((await f.call("create_document", { name: "New", kind: "word", projectId: f.project, text: "" })).status, "forbidden");
  assert.equal((await f.call("status", {}, { client: crypto.randomUUID() })).status, "unauthorized");
  assert.equal((await f.call("read_document", { id: "../x" })).status, "invalid_request");
  assert.equal((await f.call("toString", {})).status, "invalid_request");
  f.catalog.assignments[f.document] = f.secretProject;
  assert.deepEqual((await f.call("list_documents", {})).items, []);
  assert.equal((await f.call("read_document", { id: f.document })).status, "forbidden");
  f.advance(990000);
  assert.equal((await f.call("status", {})).status, "unauthorized");
});

test("approval is private and one-time, retries converge, and the saved revision wins", async () => {
  const f = fixture();
  const requestId = crypto.randomUUID(), args = { id: f.document, revision: 1, before: "old", text: "new" };
  const [left, right] = await Promise.all([f.call("propose_edit", args, { requestId }), f.call("propose_edit", args, { requestId })]);
  assert.deepEqual(left, right);
  assert.deepEqual(left, { v: 1, status: "pending", id: requestId });
  assert.equal((await f.call("propose_edit", { ...args, text: "different" }, { requestId })).status, "request_id_reused");
  const [item] = f.service.state().pending;
  const oldApproval = f.service.open(item), approval = f.service.open(item);
  assert.equal((await f.service.decide(item, oldApproval, "approve")).status, "expired");
  assert.equal((await f.call("operation_status", { id: requestId }, { client: f.other })).status, "not_found");
  f.rows[0].revision++;
  assert.equal((await f.service.decide(item, approval, "approve")).status, "conflict");
  assert.equal((await f.service.decide(item, approval, "approve")).status, "expired");
  assert.equal(f.executed.length, 0);
  assert.equal((await f.call("propose_edit", args, { requestId })).status, "conflict");
});

test("request revocation, deny, pipe abandonment, expiry, and purge", async () => {
  const f = fixture();
  const args = { id: f.document, revision: 1, before: "old", text: "private markdown" };
  let receipt = await f.call("propose_edit", args);
  let [item] = f.service.state().pending;
  assert.equal((await f.service.decide(item, f.service.open(item), "deny")).status, "denied");
  assert.equal((await f.call("operation_status", { id: receipt.id })).status, "denied");
  const relay = crypto.randomUUID();
  receipt = await f.call("propose_edit", args, { relay });
  f.service.abandon(relay);
  assert.equal((await f.call("operation_status", { id: receipt.id })).status, "cancelled");
  receipt = await f.call("propose_edit", args);
  f.advance(300001);
  assert.equal((await f.call("operation_status", { id: receipt.id })).status, "expired");
  await f.call("propose_edit", args);
  [item] = f.service.state().pending;
  const approval = f.service.open(item);
  assert.doesNotMatch(JSON.stringify(f.service.state().activity), /private markdown|saved secret|https?:/u);
  f.service.revoke(f.client);
  assert.equal((await f.service.decide(item, approval, "approve")).status, "expired");
  assert.equal((await f.call("status", {})).status, "unauthorized");
  f.disableDrafts();
  assert.equal(f.service.state().activity.length, 0);
});

test("capture is sanitized with attribution, supports session-only drafts, and returns no library IDs", async () => {
  const f = fixture();
  f.disableDrafts();
  const browser = { client: f.browser };
  const raw = "# Heading\n\n[unsafe](javascript:bad) ![private](https://image.test/file)\n\n<script>bad</script>\n\n" +
    "~~~html\n<input>\n~~~";
  const clean = sanitizeCapture(raw);
  assert.match(clean.text, /# Heading[\s\S]*unsafe \[Image unavailable\][\s\S]*<input>/u);
  assert.doesNotMatch(clean.text, /javascript:|image\.test|<script>/u);
  assert.equal((await f.call("capture", { name: "Clip", text: raw, source: "https://example.test/article?token=x#account",
    capturedAt: 10000 }, browser)).status, "pending");
  const [item] = f.service.state().pending;
  assert.match(item.review.text, /https:\/\/example\.test\/article>/u);
  assert.doesNotMatch(item.review.text, /token|account/u);
  const { status, saved, ...rest } = await f.service.decide(item, f.service.open(item), "approve", {});
  assert.equal(status, "completed");
  assert.equal(saved, false);
  assert.deepEqual(Object.keys(rest).sort(), ["id", "v"]);
  assert.equal(f.executed[0].options.sessionOnly, true);
  assert.equal((await f.call("list_projects", {}, browser)).status, "forbidden");
});

test("artifacts are scoped again at retrieval and expire independently of request IDs", async () => {
  const f = fixture();
  const args = { id: f.document, revision: 1, format: "pdf" };
  const requestId = crypto.randomUUID();
  await f.call("export_document", args, { requestId });
  const [item] = f.service.state().pending;
  assert.equal((await f.service.decide(item, f.service.open(item), "approve")).artifact, undefined);
  assert.equal((await f.call("export_document", args, { requestId })).artifact, undefined);
  assert.ok((await f.call("operation_status", { id: requestId })).artifact);
  f.catalog.assignments[f.document] = f.secretProject;
  assert.equal((await f.call("operation_status", { id: requestId })).status, "forbidden");
  f.catalog.assignments[f.document] = f.project;
  f.advance(600001);
  assert.equal((await f.call("operation_status", { id: requestId })).artifactExpired, true);
});

test("disabling during an asynchronous operation aborts cooperative work", async () => {
  const f = fixture();
  let enter;
  const started = new Promise(resolve => { enter = resolve; });
  f.workspace.execute = async (op, args, { guard, signal }) => {
    enter();
    if (!signal.aborted) await new Promise(resolve => signal.addEventListener("abort", resolve, { once: true }));
    guard();
  };
  await f.call("propose_edit", { id: f.document, revision: 1, before: "old", text: "new" });
  const [item] = f.service.state().pending;
  const run = f.service.decide(item, f.service.open(item), "approve");
  await started;
  f.service.setEnabled(false);
  assert.equal((await run).status, "cancelled");
  assert.equal((await f.call("status", {})).status, "unauthorized");
});
