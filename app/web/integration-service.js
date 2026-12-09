const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const isId = value => typeof value === "string" && uuid.test(value);
const integer = (value, min, max = Number.MAX_SAFE_INTEGER) =>
  Number.isSafeInteger(value) && value >= min && value <= max;
const string = (value, max, min = 0) => typeof value === "string" && value.length >= min && value.length <= max && !value.includes("\0");
const keys = (value, allowed) => value && typeof value === "object" && !Array.isArray(value) &&
  Object.keys(value).every(key => allowed.includes(key));
const page = args => integer(args.offset ?? 0, 0) && integer(args.limit ?? 30, 1, 80);
const target = args => isId(args.id) && integer(args.revision, 1);
const optionalId = value => value == null || isId(value);
const kind = value => ["markdown", "word", "latex"].includes(value);
const text = value => string(value, 60_000);
const formats = ["markdown", "docx", "pdf", "html", "text", "source"];
const validators = {
  status: args => keys(args, []),
  list_projects: args => keys(args, ["offset", "limit"]) && page(args),
  list_documents: args => keys(args, ["offset", "limit", "projectId"]) && page(args) && optionalId(args.projectId),
  read_document: args => keys(args, ["id", "fileId", "offset", "limit", "revision"]) && isId(args.id) &&
    optionalId(args.fileId) && integer(args.offset ?? 0, 0) && integer(args.limit ?? 4000, 1, 8000) &&
    (args.revision == null || integer(args.revision, 1)),
  create_document: args => keys(args, ["name", "kind", "text", "projectId"]) && string(args.name, 150, 1) &&
    args.name.trim().length > 0 && kind(args.kind) && text(args.text) && isId(args.projectId),
  propose_edit: args => keys(args, ["id", "revision", "fileId", "from", "to", "before", "text"]) && target(args) &&
    optionalId(args.fileId) && string(args.before, 4000, 1) && string(args.text, 4000, 1) &&
    ((args.from == null && args.to == null) || (integer(args.from, 0) && integer(args.to, args.from + 1))),
  append_content: args => keys(args, ["id", "revision", "text"]) && target(args) && string(args.text, 60_000, 1),
  assign_document: args => keys(args, ["id", "revision", "projectId"]) && target(args) && isId(args.projectId),
  compile_latex: args => keys(args, ["id", "revision"]) && target(args),
  export_document: args => keys(args, ["id", "revision", "format"]) && target(args) && formats.includes(args.format),
  capture: args => keys(args, ["name", "text", "source", "capturedAt"]) && string(args.name, 150, 1) &&
    args.name.trim().length > 0 && string(args.text, 60_000, 1) && args.text.trim().length > 0 &&
    (args.source == null || string(args.source, 2048, 1)) && integer(args.capturedAt, 0, 8.64e15),
  operation_status: args => keys(args, ["id"]) && isId(args.id),
  cancel_operation: args => keys(args, ["id"]) && isId(args.id),
};

export const integrationPermissions = {
  list_projects: "Read project metadata",
  list_documents: "Read document metadata",
  read_document: "Read document text",
  create_document: "Create drafts with review",
  propose_edit: "Replace text with review",
  append_content: "Append Markdown with review",
  assign_document: "Move documents with review",
  compile_latex: "Compile LaTeX with review",
  export_document: "Export with review",
};
export const operationLabels = {
  ...integrationPermissions,
  create_document: "Create draft", propose_edit: "Replace text", append_content: "Append Markdown",
  assign_document: "Move document", compile_latex: "Compile LaTeX", export_document: "Export document",
  capture: "Review web capture", operation_status: "Check request", cancel_operation: "Cancel request",
};

const mutations = new Set(["create_document", "propose_edit", "append_content", "assign_document", "compile_latex", "export_document", "capture"]);
const retention = 8 * 3600000;
const approvalWindow = 5 * 60000;
const artifactWindow = 10 * 60000;
const clipParser = parser.configure(GFM);
const reply = (status, fields = {}) => ({ v: 1, status, ...fields });
export class IntegrationError extends Error {
  constructor(code) { super(code); this.code = code; }
}

export function clipSource(input) {
  try {
    const url = new URL(input);
    if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) return null;
    url.search = url.hash = "";
    return url.href;
  } catch { return null; }
}

function linkTarget(value) {
  if (/^#|^mailto:[^\s]+$/iu.test(value)) return true;
  try {
    const url = new URL(value);
    return /^https?:\/\//iu.test(value) && !url.username && !url.password;
  } catch { return false; }
}

export function sanitizeCapture(text) {
  const changes = [];
  clipParser.parse(text).iterate({
    enter(ref) {
      const { name, from, to, node } = ref;
      let replacement;
      if (name === "Image") replacement = "[Image unavailable]";
      if (name === "HTMLTag" || name === "HTMLBlock") replacement = "";
      if (["Link", "LinkReference", "Autolink"].includes(name)) {
        const target = node.getChild("URL");
        if (target && !linkTarget(text.slice(target.from, target.to).replace(/^<|>$/gu, ""))) {
          const label = name === "Link" && node.getChildren("LinkMark")[1];
          replacement = label ? text.slice(from + 1, label.from).replace(/[<>\\[\]]/gu, "\\$&") : "";
        }
      }
      if (replacement === undefined) return;
      changes.push({ from, to, replacement });
      return false;
    },
  });
  let result = text, end = result.length;
  for (const { from, to, replacement } of changes.reverse()) {
    if (to <= end) {
      result = result.slice(0, from) + replacement + result.slice(to);
      end = from;
    }
  }
  return { text: result, stripped: changes.length > 0 };
}

function clipText({ text, source, capturedAt }) {
  const url = source && clipSource(source);
  return url ? text + "\n\n---\nSource: <" + url.replace(/[<>]/g, encodeURIComponent) +
    "> · Captured " + new Date(capturedAt).toISOString() + "\n" : text;
}

function paginate(items, { offset = 0, limit = 30 }) {
  return { items: items.slice(offset, offset + limit), nextOffset: offset + limit < items.length ? offset + limit : null };
}

function ordered(value) {
  return Object.fromEntries(Object.entries(value).sort(([left], [right]) => left.localeCompare(right)));
}

export function createIntegrationService(workspace, { changed = () => {}, now = Date.now } = {}) {
  let enabled = false;
  let activity = [];
  let active = null;
  let epoch = 0;
  let logEpoch = 0;
  const grants = new Map();
  const operations = new Map();
  const disconnected = new Map();

  function record(client, op, id, status, requested, targetId, approval = null) {
    activity = [...activity.filter(row => now() - row.at < retention).slice(-199), {
      at: now(), client: client.id, label: client.label, op, id, status, approval,
      targetId: targetId || null, duration: Math.max(0, now() - requested),
    }];
    changed();
  }

  function finish(item, status, result = {}) {
    item.state = status;
    item.result = result;
    if (result.artifact) {
      item.artifactExpires = now() + artifactWindow;
      const artifacts = [...operations.values()].filter(entry => entry.result?.artifact && entry !== item);
      for (const entry of artifacts.slice(0, Math.max(0, artifacts.length - 15))) expireArtifact(entry);
    }
    item.args = null;
    item.review = null;
    item.relay = null;
    if (item.logEpoch === logEpoch) record(item.client, item.op, item.id, status, item.started, item.targetId, item.approval);
  }

  function expireArtifact(item) {
    if (!item.result?.artifact) return;
    delete item.result.artifact;
    item.result.artifactExpired = true;
  }

  function valid(client) {
    return enabled && grants.get(client.id) === client && client.expires > now();
  }

  function sweep() {
    for (const [relay, expires] of disconnected) if (now() >= expires) disconnected.delete(relay);
    for (const item of operations.values()) {
      if (item.artifactExpires <= now()) expireArtifact(item);
      if (item.state === "pending" && (!valid(item.client) || item.expires <= now()))
        finish(item, item.expires <= now() || item.client.expires <= now() ? "expired" : "cancelled");
    }
  }

  function cancelPending(clientId) {
    for (const item of operations.values()) {
      if (clientId && item.client.id !== clientId) continue;
      if (item.state === "pending") finish(item, "cancelled");
      if (item.state === "running") item.controller.abort();
    }
  }

  function setEnabled(next) {
    enabled = next;
    if (!next) {
      epoch++;
      grants.clear();
      cancelPending();
      operations.clear();
    }
    changed();
  }

  function grant(client) {
    if (!enabled || !isId(client.id) || !string(client.label, 80, 1) || !integer(client.expires, now() + 1)) return false;
    grants.set(client.id, Object.freeze({ ...client, permissions: Object.freeze(client.browser ? ["capture"] :
      [...new Set(client.permissions.filter(permission => Object.hasOwn(integrationPermissions, permission)))]),
    documents: Object.freeze(client.browser ? [] : client.documents.filter(isId)),
    projects: Object.freeze(client.browser ? [] : client.projects.filter(isId)) }));
    changed();
    return true;
  }

  function revoke(id) {
    grants.delete(id);
    cancelPending(id);
    for (const [key, item] of operations) if (item.client.id === id) operations.delete(key);
    changed();
  }

  const projectAllowed = (client, projectId, catalog) => client.projects.includes(projectId) &&
    catalog.projects.some(project => project.id === projectId);
  const allowed = (client, id, catalog) => client.documents.includes(id) || projectAllowed(client, catalog.assignments[id], catalog);
  function itemReply(item, includeArtifact = false) {
    const { artifact, ...fields } = item.result || {};
    return reply(item.state, { id: item.id, ...fields, ...(includeArtifact && artifact ? { artifact } : {}) });
  }

  async function access(client, op, args, local = false) {
    if (!valid(client)) throw new IntegrationError("unauthorized");
    if (op === "capture" && !local) return {};
    if (!workspace.durable() || workspace.busy()) throw new IntegrationError("unavailable");
    const catalog = await workspace.catalog();
    if (!valid(client) || !workspace.durable() || workspace.busy()) throw new IntegrationError("unavailable");
    if (args.projectId != null && !(local ? catalog.projects.some(project => project.id === args.projectId) :
      projectAllowed(client, args.projectId, catalog))) throw new IntegrationError("forbidden");
    if (args.id && !local && !allowed(client, args.id, catalog)) throw new IntegrationError("forbidden");
    return { catalog, projectId: args.id ? catalog.assignments[args.id] ?? null : args.projectId ?? null };
  }

  async function dispatch({ client: id, requestId, op, args, relay }) {
    sweep();
    const client = grants.get(id), started = now(), beginning = epoch;
    if (!client || !valid(client)) return reply("unauthorized");
    if (!isId(requestId) || !Object.hasOwn(validators, op) || !validators[op](args)) return reply("invalid_request");
    const common = ["status", "operation_status", "cancel_operation"];
    if (op === "status") return reply("completed", { profile: workspace.profile(), permissions: client.permissions,
      libraryAvailable: !client.browser && workspace.durable(), expires: client.expires });
    const ownerKey = queried => client.id + ":" + queried;
    if (op === "operation_status" || op === "cancel_operation") {
      const item = operations.get(ownerKey(args.id));
      if (!item) return reply("not_found");
      if (op === "cancel_operation" && item.state === "pending") finish(item, "cancelled");
      if (op === "cancel_operation" && item.state === "running") item.controller.abort();
      if (item.result?.artifact && op === "operation_status") {
        try { await access(client, item.op, { id: item.targetId }); }
        catch (error) { return reply(error instanceof IntegrationError ? error.code : "failed"); }
        if (!valid(client) || beginning !== epoch) return reply("cancelled");
        return itemReply(item, true);
      }
      return itemReply(item);
    }
    if (!common.includes(op) && !client.permissions.includes(op)) {
      record(client, op, requestId, "forbidden", started);
      return reply("forbidden");
    }
    const mutates = mutations.has(op);
    let digest = null;
    if (mutates) {
      const bytes = new TextEncoder().encode(JSON.stringify([op, ordered(args)]));
      digest = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)), byte => byte.toString(16).padStart(2, "0")).join("");
    }
    const current = () => valid(client) && beginning === epoch && !disconnected.has(relay);
    const duplicate = () => {
      const item = operations.get(ownerKey(requestId));
      return item && (item.digest === digest ? itemReply(item) : reply("request_id_reused"));
    };
    try {
      if (!current()) return reply("cancelled");
      if (mutates && duplicate()) return duplicate();
      const scope = await access(client, op, args);
      if (!current()) return reply("cancelled");
      let result;
      if (mutates) {
        let review;
        if (op === "capture") {
          const clean = sanitizeCapture(args.text);
          if (!clean.text.trim()) return reply("invalid_request");
          review = { name: args.name, kind: "markdown", text: clipText({ ...args, text: clean.text }), stripped: clean.stripped };
        } else review = await workspace.review(op, args, scope);
        if (!current()) return reply("cancelled");
        const prior = duplicate();
        if (prior) return prior;
        if (operations.size >= 512 || [...operations.values()].filter(item => item.state === "pending").length >= 12)
          return reply("queue_full");
        const item = { id: requestId, client, op, args: Object.freeze({ ...args }), digest, review, relay,
          started, targetId: args.id, state: "pending", expires: started + approvalWindow, logEpoch };
        operations.set(ownerKey(requestId), item);
        record(client, op, requestId, "pending", started, args.id);
        return itemReply(item);
      }
      if (op === "list_projects") result = paginate(scope.catalog.projects.filter(project => client.projects.includes(project.id))
        .map(({ id, name }) => ({ id, name })), args);
      else if (op === "list_documents") {
        const rows = await workspace.rows();
        const latest = await access(client, op, args);
        result = paginate(rows.filter(row => allowed(client, row.id, latest.catalog) &&
          (args.projectId == null || latest.catalog.assignments[row.id] === args.projectId))
          .map(({ id, name, kind, revision }) => ({ id, name, kind, revision,
            projectId: client.projects.includes(latest.catalog.assignments[id]) ? latest.catalog.assignments[id] : null })), args);
      } else {
        result = await workspace.read(args);
        await access(client, op, args);
      }
      if (!current()) return reply("cancelled");
      record(client, op, requestId, "completed", started, args.id);
      return reply("completed", result);
    } catch (error) {
      const status = error instanceof IntegrationError ? error.code : "failed";
      if (current()) record(client, op, requestId, status, started);
      return reply(status);
    }
  }

  function open(item) {
    sweep();
    if (item.state !== "pending" || !valid(item.client)) return null;
    item.approvalId = crypto.randomUUID();
    return item.approvalId;
  }

  async function decide(item, approvalId, decision, destination) {
    sweep();
    if (!approvalId || item.approvalId !== approvalId || item.state !== "pending" || !valid(item.client))
      return reply("expired");
    if (active) return reply("busy");
    item.approvalId = null;
    if (decision !== "approve") {
      item.approval = "denied";
      finish(item, "denied");
      return itemReply(item);
    }
    item.approval = "approved";
    item.state = "running";
    active = item;
    const controller = item.controller = new AbortController();
    const beginning = epoch;
    const sessionOnly = !workspace.durable();
    function guard() {
      if (!valid(item.client) || epoch !== beginning || controller.signal.aborted) throw new IntegrationError("cancelled");
      if (sessionOnly !== !workspace.durable()) throw new IntegrationError("unavailable");
    }
    changed();
    try {
      const args = item.args;
      const local = item.op === "capture";
      if (local && !destination) throw new IntegrationError("invalid_request");
      const applied = local ? { ...destination, name: args.name, kind: "markdown", text: item.review.text } : args;
      const scope = local && !applied.id && !applied.projectId ? {} : await access(item.client, item.op, applied, local);
      if (!local && item.review.projectId !== undefined && item.review.projectId !== scope.projectId)
        throw new IntegrationError("conflict");
      if (local && applied.id && applied.expectedProject !== scope.projectId) throw new IntegrationError("conflict");
      guard();
      const result = await workspace.execute(local ? applied.id ? "append_content" : "create_document" : item.op,
        applied, { scope, guard, signal: controller.signal, review: item.review, sessionOnly });
      finish(item, "completed", local ? { saved: result.saved } : result);
    } catch (error) {
      finish(item, error instanceof IntegrationError ? error.code : "failed");
    } finally { active = null; changed(); }
    return itemReply(item);
  }

  return {
    setEnabled, grant, revoke, dispatch, decide, open, sweep, busy: () => Boolean(active),
    abandon(relay) {
      sweep();
      if (disconnected.size >= 256) disconnected.delete(disconnected.keys().next().value);
      disconnected.set(relay, now() + 30_000);
      for (const item of operations.values()) if (item.relay === relay && item.state === "pending") finish(item, "cancelled");
    },
    clearActivity() { logEpoch++; activity = []; changed(); },
    purge() { epoch++; logEpoch++; cancelPending(); operations.clear(); activity = []; changed(); },
    state: () => ({ enabled, clients: [...grants.values()], activity: activity.filter(row => now() - row.at < retention),
      pending: [...operations.values()].filter(item => item.state === "pending" || item.state === "running") }),
  };
}
import { GFM, parser } from "@lezer/markdown";
