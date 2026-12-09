import { createIntegrationService, integrationPermissions, operationLabels } from "./integration-service.js";
import { confirmWorkspace } from "./workspace-ui.js";

export function setupIntegrations({ host, openPreferences, ...workspace }) {
  const el = id => document.getElementById(id);
  const settings = el("settings-dialog"), center = el("preferences-integrations");
  const pairing = el("integration-pair"), review = el("integration-review");
  const toggle = el("integrations-enabled"), add = el("integrations-add"), pulse = el("integrations-indicator");
  const pairingForm = el("integration-pair-form"), kind = el("integration-kind"), origin = el("integration-origin");
  const destination = el("integration-destination");
  const filter = el("integrations-filter");
  const byClient = el("integrations-client-filter");
  let profile, pendingPair, selection;
  let message = "";
  let focusTimer;
  const centerVisible = () => settings.open && !center.hidden;
  const send = (type, fields) => host?.postMessage({ type: "integration-" + type, ...fields });
  const service = createIntegrationService({ ...workspace, profile: () => profile }, { changed: paint });
  const time = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });
  const captions = {
    completed: "Completed", pending: "Awaiting review", running: "Running", failed: "Failed",
    denied: "Denied", expired: "Expired", cancelled: "Cancelled", conflict: "Revision changed",
    forbidden: "Outside permission scope", unavailable: "Unavailable", unsupported: "Unsupported",
    save_failed: "Draft could not be saved", result_too_large: "Export exceeds the transfer limit", busy: "Another request is running",
  };
  const verbs = {
    create_document: "Create draft", propose_edit: "Apply edit", append_content: "Append Markdown",
    assign_document: "Move document", compile_latex: "Compile offline", export_document: "Export", capture: "Create draft",
  };

  function node(tag, text, className) {
    const value = document.createElement(tag);
    if (text) value.textContent = text;
    if (className) value.className = className;
    return value;
  }

  function button(label, action) {
    const value = node("button", label, "button button-outline");
    value.type = "button";
    value.onclick = action;
    return value;
  }

  function row(title, subtitle, action) {
    const value = node("li", null, "integration-row");
    const text = node("div");
    text.append(node("strong", title), node("div", subtitle, "settings-help"));
    value.append(text);
    if (action) value.append(action);
    return value;
  }

  // Keep the controls that hold focus when a background request updates a list.
  function sync(list, entries) {
    const previous = new Map([...list.children].map(child => [child.dataset.key, child]));
    entries.forEach(([key, next], index) => {
      let old = previous.get(key);
      if (!old) {
        old = next;
        old.dataset.key = key;
      } else if (old.firstChild && next.firstChild && old.firstChild.textContent !== next.firstChild.textContent) {
        old.firstChild.replaceWith(next.firstChild);
      }
      if (old !== list.children[index]) list.insertBefore(old, list.children[index] || null);
      previous.delete(key);
    });
    for (const old of previous.values()) old.remove();
  }

  function paint() {
    const state = service.state();
    toggle.disabled = !profile;
    toggle.checked = state.enabled;
    add.disabled = !state.enabled;
    el("integrations-disconnect").hidden = state.clients.length === 0;
    el("integrations-state").textContent = message || (state.enabled ?
      (workspace.durable() ? "Enabled. Pair each client and choose what it may access." : "Enabled. Web captures can open as session drafts.") :
      profile ? "Off. External clients have no workspace access." : "Integrations require the Windows desktop app.");
    el("integrations-profile").textContent = profile ? "Windows desktop · Profile " + profile : "Workspace broker unavailable.";
    const waiting = state.pending.filter(item => item.state === "pending").length;
    pulse.hidden = !waiting;
    pulse.textContent = waiting ? String(waiting) : "";
    el("integrations-notice").hidden = !waiting;
    el("integrations-notice").textContent = waiting ? waiting + (waiting === 1 ? " integration request" : " integration requests") : "";
    if (!centerVisible()) return;
    sync(el("integrations-clients"), state.clients.map(client => [client.id, row(client.label,
      client.expires <= Date.now() ? "Expired" : client.browser ? "Capture only · Session connection" :
        client.projects.length + " projects · " + client.documents.length + " documents · Session connection",
      button("Manage", () => manage(client)))]));
    el("integrations-clients-empty").hidden = state.clients.length > 0;
    sync(el("integrations-pending"), state.pending.map(item => [item.id + item.client.id + item.state,
      row(operationLabels[item.op] + " · " + (item.review?.name || "Document"),
        item.client.label + " · " + captions[item.state], item.state === "pending" ? button("Review", () => openReview(item)) :
          button("Cancel", () => void service.dispatch({ client: item.client.id, op: "cancel_operation",
            requestId: crypto.randomUUID(), args: { id: item.id } })))]));
    el("integrations-pending-empty").hidden = state.pending.length > 0;
    el("integrations-clear").disabled = state.activity.length === 0;
    el("integrations-filter-row").hidden = state.activity.length === 0;
    options(filter, new Map(state.activity.map(entry => [entry.status, captions[entry.status] || entry.status])));
    options(byClient, new Map(state.activity.map(entry => [entry.client, entry.label])));
    const rows = state.activity.filter(entry => (!filter.value || entry.status === filter.value) &&
      (!byClient.value || byClient.value === entry.client)).reverse();
    sync(el("integrations-activity"), rows.map((entry, index) => [entry.id + ":" + entry.op + ":" + entry.at + ":" + entry.status + ":" + index,
      row(operationLabels[entry.op] + " · " + (captions[entry.status] || entry.status),
        time.format(entry.at) + " · " + entry.label, button("Details", () => activityDetails(entry)))]));
    el("integrations-activity-empty").hidden = rows.length > 0;
  }

  function options(select, entries) {
    for (const option of [...select.options].slice(1)) if (!entries.has(option.value)) option.remove();
    for (const [id, label] of entries) {
      if (![...select.options].some(option => option.value === id)) select.add(new Option(label, id));
    }
  }

  function activityDetails(entry) {
    void confirmWorkspace({ title: "Request details", text: [
      operationLabels[entry.op], captions[entry.status] || entry.status, new Date(entry.at).toLocaleString(),
      "Client " + entry.client, "Request " + entry.id, entry.targetId && "Document " + entry.targetId,
      entry.approval && "Approval " + entry.approval, entry.duration + " ms",
    ].filter(Boolean).join("\n"), apply: "Done" });
  }

  async function manage(client) {
    let labels = [];
    if (workspace.durable()) {
      try {
        const [catalog, rows] = await Promise.all([workspace.catalog(), workspace.rows()]);
        labels = [...catalog.projects.filter(project => client.projects.includes(project.id)).map(project => "Project · " + project.name),
          ...rows.filter(row => client.documents.includes(row.id)).map(row => "Document · " + row.name)];
      } catch { /* Show the remaining connection metadata. */ }
    }
    if (await confirmWorkspace({ title: client.label, text: [
      "Client " + client.id, "Label chosen during pairing", "Expires " + new Date(client.expires).toLocaleString(),
      ...labels, ...client.permissions.map(permission => integrationPermissions[permission] || "Submit captures for review"),
      !client.browser && "To change access, revoke this connection and pair it again.",
    ].filter(Boolean).join("\n"), apply: "Revoke connection" }) === "apply") {
      message = client.label + " revoked.";
      service.revoke(client.id);
      send("revoke", { id: client.id });
    }
  }

  function checkbox(name, value, title) {
    const label = node("label", null, "integration-check");
    const input = node("input");
    input.type = "checkbox";
    input.name = name;
    input.value = value;
    label.append(input, node("span", title));
    return label;
  }

  function changePairKind() {
    const clipper = kind.value === "clipper";
    el("integration-origin-row").hidden = !clipper;
    origin.disabled = !clipper;
    origin.required = clipper;
    el("integration-tool").hidden = clipper;
  }

  async function openPair() {
    pairingForm.reset();
    changePairKind();
    el("integration-pair-state").textContent = "Connections expire after eight hours or when this desktop session ends.";
    const scope = el("integration-scopes");
    scope.replaceChildren(node("p", "Reading saved projects and documents…", "settings-help"));
    pairing.showModal();
    try {
      const [catalog, rows] = workspace.durable() ? await Promise.all([workspace.catalog(), workspace.rows()]) : [{ projects: [] }, []];
      const options = [...catalog.projects.map(({ id, name }) => checkbox("projects", id, "Project · " + name)),
        ...rows.map(({ id, name }) => checkbox("documents", id, "Document · " + name))];
      scope.replaceChildren(...(options.length ? options : [node("p", "Save a document or create a project to grant workspace access.", "settings-help")]));
    } catch { scope.replaceChildren(node("p", "Saved workspace access is unavailable.", "settings-help")); }
  }

  async function openReview(item) {
    if (review.open || service.busy()) return;
    const approval = service.open(item);
    if (!approval) return;
    selection = { item, approval, destinations: new Map() };
    const details = item.review;
    const body = el("integration-review-content");
    body.replaceChildren();
    el("integration-review-title").textContent = operationLabels[item.op];
    el("integration-review-client").textContent = item.client.label + " · Client " + item.client.id;
    el("integration-review-target").textContent = [details.name, details.kind, details.project,
      details.revision && "Revision " + details.revision].filter(Boolean).join(" · ");
    const primary = el("integration-approve");
    primary.textContent = verbs[item.op];
    primary.disabled = item.op === "capture";
    el("integration-deny").disabled = false;
    body.hidden = details.text == null;
    for (const [type, content] of [["removed", details.before], ["added", details.text]]) {
      if (content == null) continue;
      const part = node("div", null, "ai-diff-row");
      if (details.before != null) part.dataset.change = type;
      part.append(node("strong", type === "removed" ? "Current text" : details.before == null ? "Proposed content" : "Replacement"),
        node("pre", content));
      body.append(part);
    }
    el("integration-review-note").textContent = item.op === "compile_latex" ?
      (details.imported ? "Offline build. Imported source requires a separate trust confirmation." : "Offline build using the configured Tectonic compiler.") :
      item.op === "export_document" ? details.format.toUpperCase() + " · Return up to 120 KB to the connected client." :
        details.file ? "Source file · " + details.file : details.stripped ? "Raw HTML, image links, or unsafe link targets were removed." : "";
    const capture = item.op === "capture";
    el("integration-destination-row").hidden = !capture;
    review.showModal();
    if (!capture) return;
    const destinations = selection.destinations;
    destination.replaceChildren(new Option(workspace.durable() ? "New Markdown draft · No project" : "New Markdown draft · This session", "new"));
    destinations.set("new", {});
    try {
      if (workspace.durable()) {
        const [catalog, rows] = await Promise.all([workspace.catalog(), workspace.rows()]);
        if (selection?.item !== item) return;
        for (const { id, name } of catalog.projects) {
          destination.add(new Option("New draft · " + name, "project:" + id));
          destinations.set("project:" + id, { projectId: id });
        }
        for (const { id, name, kind, revision } of rows) {
          if (kind !== "markdown") continue;
          const expectedProject = catalog.assignments[id] ?? null;
          const project = catalog.projects.find(item => item.id === expectedProject);
          destination.add(new Option(["Append", name, project?.name, "Revision " + revision].filter(Boolean).join(" · "), id));
          destinations.set(id, { id, revision, expectedProject });
        }
      }
    } catch { /* An unassigned draft remains available. */ }
    primary.disabled = false;
  }

  async function decide(decision) {
    if (!selection) return;
    const { item, approval, destinations } = selection;
    el("integration-approve").disabled = true;
    el("integration-deny").disabled = true;
    const result = await service.decide(item, approval, decision, destinations.get(destination.value));
    if (selection?.approval !== approval) return;
    el("integration-review-note").textContent = captions[result.status] || result.status;
    if (["completed", "denied"].includes(result.status)) review.close();
  }

  const sections = [...center.querySelectorAll("[data-integration-section]")];
  function showSection(section) {
    for (const button of sections) button.setAttribute("aria-pressed", String(button.dataset.integrationSection === section));
    for (const view of center.querySelectorAll("[data-integration-view]")) view.hidden = view.dataset.integrationView !== section;
  }
  for (const button of sections) button.onclick = () => showSection(button.dataset.integrationSection);
  settings.addEventListener("preferences-category", event => { if (event.detail === "integrations") paint(); });
  el("integrations-notice").onclick = () => {
    openPreferences("integrations");
    showSection("pending");
    center.querySelector('[data-integration-section="pending"]').focus();
  };
  for (const close of document.querySelectorAll("[data-integration-close]")) close.onclick = () => close.closest("dialog").close();
  review.onclose = () => { if (selection) selection.item.approvalId = null; selection = null; };
  toggle.onchange = () => {
    message = "";
    if (!toggle.checked) service.setEnabled(false);
    toggle.disabled = true;
    send(toggle.checked ? "enable" : "disable");
  };
  add.onclick = openPair;
  kind.onchange = changePairKind;
  destination.onchange = () => { el("integration-approve").textContent = destination.value.includes(":") ||
    destination.value === "new" ? "Create draft" : "Append Markdown"; };
  filter.onchange = byClient.onchange = paint;
  el("integration-deny").onclick = () => void decide("deny");
  el("integration-approve").onclick = () => void decide("approve");
  el("integrations-disconnect").onclick = async () => {
    if (await confirmWorkspace({ title: "Disconnect all clients?", text: "Existing connections and their pending requests will be cancelled.",
      apply: "Disconnect all" }) !== "apply") return;
    message = "All connections disconnected.";
    for (const client of service.state().clients) {
      service.revoke(client.id);
      send("revoke", { id: client.id });
    }
  };
  el("integrations-clear").onclick = async () => {
    if (await confirmWorkspace({ title: "Clear integration activity?", text: "This removes the metadata recorded during this session.",
      apply: "Clear activity" }) === "apply") service.clearActivity();
  };
  const permissionGroups = [
    ["Read", ["list_projects", "list_documents", "read_document"]],
    ["Edit and create", ["create_document", "propose_edit", "append_content", "assign_document"]],
    ["Publish", ["compile_latex", "export_document"]],
  ];
  el("integration-permissions").replaceChildren(...permissionGroups.map(([title, ids]) => {
    const group = node("fieldset", null, "integration-permission-group");
    group.append(node("legend", title), ...ids.map(id => checkbox("permissions", id, integrationPermissions[id])));
    return group;
  }));
  pairingForm.onsubmit = event => {
    event.preventDefault();
    if (pendingPair) return;
    const form = new FormData(pairingForm);
    const next = { nonce: crypto.randomUUID(), label: el("integration-label").value.trim(), browser: kind.value === "clipper",
      documents: form.getAll("documents"), projects: form.getAll("projects"), permissions: form.getAll("permissions") };
    const hint = el("integration-pair-state");
    if (!next.label || (!next.browser && (!next.permissions.length || !(next.documents.length || next.projects.length))) ||
      (next.permissions.includes("create_document") && !next.projects.length)) {
      hint.textContent = "Enter a label, select permissions, and choose a document or project. Creating drafts requires a project.";
      return;
    }
    pendingPair = next;
    el("integration-authorize").disabled = true;
    send("pair", { nonce: next.nonce, origin: next.browser ? "chrome-extension://" + origin.value + "/" : null });
  };
  host?.addEventListener("message", async ({ data }) => {
    switch (data?.type) {
      case "integration-host":
        profile = data.profile || profile;
        service.setEnabled(data.enabled === true);
        break;
      case "integration-problem":
        message = data.message;
        paint();
        break;
      case "integration-paired": {
        if (pendingPair?.nonce !== data.nonce) return;
        const next = pendingPair;
        pendingPair = null;
        el("integration-authorize").disabled = false;
        if (!data.id || !pairing.open || !service.grant({ ...next, id: data.id, expires: data.expires })) {
          if (data.id) send("revoke", { id: data.id });
          el("integration-pair-state").textContent = data.error || "Connection cancelled.";
          return;
        }
        pairing.close();
        message = next.label + " paired. Client " + data.id;
        paint();
        break;
      }
      case "integration-command":
        send("result", { relay: data.relay, response: await service.dispatch(data).catch(() => ({ v: 1, status: "failed" })) });
        break;
      case "integration-abandon":
        service.abandon(data.relay);
        break;
    }
  });
  function ready() {
    if (!host) return;
    send("hello");
    focusTimer = setInterval(() => { service.sweep(); if (centerVisible()) paint(); }, 15000);
  }
  window.addEventListener("pagehide", () => clearInterval(focusTimer));
  return { ready, purge: service.purge, refresh: paint };
}
