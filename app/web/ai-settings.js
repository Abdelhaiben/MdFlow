export const ai = id => document.getElementById("ai-" + id);

export function aiNode(element, text, className) {
  const node = document.createElement(element);
  if (text) node.textContent = text;
  if (className) node.className = className;
  return node;
}

export function aiButton(label, run, style = "quiet") {
  const button = aiNode("button", label, "button button-" + style);
  button.type = "button";
  button.onclick = run;
  return button;
}

export function setupAISettings({ api, state, update, clearChats, promptsChanged }) {
  const dialog = ai("settings");
  const connection = ai("connection");
  const models = new Map();
  const tests = new Map();
  const promptStore = "mdflow:ai:prompts";
  let editing, editingPrompt, testing = false, updating = false;
  let prompts = [];
  try {
    const records = JSON.parse(localStorage.getItem(promptStore) || "[]");
    if (Array.isArray(records)) prompts = records.slice(0, 40).filter(record =>
      record && typeof record.id === "string" && typeof record.name === "string" &&
      typeof record.instructions === "string" && ["", "markdown", "word", "latex"].includes(record.mode));
  } catch { /* Prompts can still be used in memory. */ }

  function savePrompts() {
    try { localStorage.setItem(promptStore, JSON.stringify(prompts)); }
    catch { ai("settings-status").textContent = "The prompt library is only available for this session."; }
    renderPrompts();
    promptsChanged();
  }

  function renderPrompts() {
    ai("prompts").replaceChildren(...prompts.map(record => {
      const row = aiNode("div", "", "ai-setting-row");
      const text = aiNode("div");
      text.append(aiNode("strong", record.name), aiNode("small", record.mode || "Any document"));
      row.append(text, aiButton("Edit", () => editPrompt(record)), aiButton("Remove", () => {
        prompts = prompts.filter(item => item.id !== record.id);
        savePrompts();
        ai("add-prompt").focus();
      }));
      return row;
    }));
  }

  function editPrompt(record) {
    if (!record && prompts.length >= 40) {
      ai("settings-status").textContent = "Remove a prompt before adding another.";
      return;
    }
    editingPrompt = record;
    ai("library-title").textContent = record ? "Edit prompt" : "New prompt";
    ai("library-name").value = record?.name || "";
    ai("library-instructions").value = record?.instructions || "";
    ai("library-mode").value = record?.mode || "";
    ai("prompt-dialog").showModal();
    ai("library-name").focus();
  }

  function provider(id = ai("provider").value) {
    return state()?.providers.find(item => item.id === id);
  }

  function render() {
    const config = state();
    if (!config) return;
    ai("enable").checked = config.enabled;
    ai("enable").disabled = updating || Boolean(config.problem);
    ai("add").disabled = !config.enabled;
    ai("input-limit").value = config.input;
    ai("output-limit").value = config.output;
    ai("budget").value = config.budget;
    ai("track").checked = config.track;
    const { requests, input, output, ms } = config.ledger;
    ai("ledger").textContent = config.reserved.toLocaleString() + " estimated tokens reserved this session. " +
      (config.track || requests ? requests + " completed · " + input + " input and " + output +
        " output tokens reported · " + Math.round(ms / 1000) + " s total" : "Usage ledger off.");
    const rows = config.profiles.map(profile => {
      const row = aiNode("div", "", "ai-setting-row");
      const label = aiNode("div");
      const detail = [profile.model || "No model selected", profile.key, provider(profile.kind).local ? "Locality unverified" : "Cloud",
        tests.get(profile.id)?.revision === profile.revision ? tests.get(profile.id).label : "Untested"];
      label.append(aiNode("strong", profile.name), aiNode("small", detail.join(" · ")));
      const edit = aiButton("Edit", () => editConnection(profile));
      const remove = aiButton("Remove", async () => {
        if (!window.confirm("Remove " + profile.name + " and its stored API key?")) return;
        if (await configure("remove", { id: profile.id })) {
          models.delete(profile.id);
          tests.delete(profile.id);
          ai("add").focus();
        }
      });
      edit.disabled = !config.enabled;
      row.append(label, edit, remove);
      return row;
    });
    ai("connections").replaceChildren(...(rows.length ? rows : [aiNode("p", "No connections configured.", "ai-meta")]));
    renderPrompts();
  }

  async function configure(action, payload, status = ai("settings-status")) {
    if (updating) return false;
    updating = true;
    status.textContent = "";
    try {
      update(await api(action, payload));
      return true;
    } catch (error) {
      status.textContent = error.message;
      return false;
    } finally {
      updating = false;
      render();
    }
  }

  function setLimits(enabled = state().enabled) {
    return configure("settings", { enabled, input: ai("input-limit").valueAsNumber,
      output: ai("output-limit").valueAsNumber, budget: ai("budget").valueAsNumber, track: ai("track").checked });
  }

  function destinationChanged() {
    return !editing || editing.kind !== ai("provider").value || editing.base !== ai("endpoint").value.trim().replace(/\/$/, "");
  }

  function connectionFields(changeProvider = false) {
    const selected = provider();
    if (changeProvider) {
      ai("endpoint").value = selected.base;
      ai("confirm-destination").checked = false;
      ai("model-id").value = "";
      ai("key").value = "";
    }
    ai("endpoint").readOnly = !selected.local && selected.id !== "compatible";
    ai("endpoint").required = selected.id === "compatible";
    ai("provider-docs").href = selected.docs;
    ai("provider-help").textContent = selected.local ? (selected.id === "ollama" ?
      "Start Ollama separately and select an installed model. Set OLLAMA_NO_CLOUD=1 or disable_ollama_cloud to turn off Ollama cloud features." :
      "Start the LM Studio server separately. Select a model you installed locally. Loopback can also reach runtimes that proxy requests.") :
      (selected.id === "compatible" ? "Use a public HTTPS API base that supports text Chat Completions." :
        "Choose an API model you can access. Provider quotas, billing and privacy terms apply.");
    ai("routing").hidden = selected.id !== "openrouter";
    ai("destination-row").hidden = !destinationChanged();
    ai("confirm-destination").required = destinationChanged();
    ai("save-key-row").hidden = !state().secure;
    ai("remove-key-row").hidden = !editing || editing.key === "No API key" || destinationChanged();
    ai("key-state").textContent = !destinationChanged() && editing ? editing.key :
      "A changed destination requires a new key. A session key clears when the local service exits.";
    const saved = !destinationChanged() && editing;
    const canProbe = saved && !testing && !ai("key").value && !ai("remove-key").checked;
    ai("test").disabled = !canProbe;
    ai("refresh-models").disabled = !canProbe;
    ai("models").replaceChildren(...(saved ? (models.get(editing.id) || []).map(id => new Option(id, id)) : []));
    if (saved && !testing && !ai("model-state").textContent && tests.get(editing.id)?.revision === editing.revision)
      ai("model-state").textContent = tests.get(editing.id).label;
  }

  function editConnection(profile) {
    editing = profile;
    ai("connection-title").textContent = profile ? "Edit connection" : "Add connection";
    ai("connection-name").value = profile?.name || "";
    ai("provider").replaceChildren(...state().providers.map(item => new Option(item.name, item.id)));
    ai("provider").value = profile?.kind || "openai";
    ai("endpoint").value = profile?.base || provider().base;
    ai("model-id").value = profile?.model || "";
    ai("route").value = profile?.routing || "";
    ai("deny").checked = profile?.denyCollection ?? true;
    ai("save-key").checked = false;
    ai("remove-key").checked = false;
    ai("confirm-destination").checked = false;
    ai("model-state").textContent = "";
    ai("connection-status").textContent = "";
    connectionFields();
    connection.showModal();
    ai("connection-name").focus();
  }

  async function probe(refresh) {
    if (testing || !editing || destinationChanged()) return;
    const profile = editing;
    testing = true;
    ai("model-state").textContent = "Checking the API destination…";
    connectionFields();
    try {
      const result = await api("models", { id: profile.id, revision: profile.revision, request: crypto.randomUUID() });
      if (refresh) models.set(profile.id, result.models);
      const label = result.models.length ? "Reachable · " + result.models.length + " models listed" : "Reachable · no models listed";
      tests.set(profile.id, { revision: profile.revision, label });
      if (editing === profile && connection.open) ai("model-state").textContent = label;
    } catch (error) {
      tests.set(profile.id, { revision: profile.revision, label: "Connection not verified" });
      if (editing === profile && connection.open)
        ai("model-state").textContent = error.message + " You can enter a model ID manually.";
    } finally {
      testing = false;
      connectionFields();
      render();
    }
  }

  ai("enable").onchange = async () => {
    if (!ai("enable").checked) clearChats();
    await setLimits(ai("enable").checked);
  };
  ai("limits").onsubmit = event => { event.preventDefault(); void setLimits(); };
  ai("clear-usage").onclick = () => void configure("clear-usage", {});
  ai("purge").onclick = () => { clearChats(); ai("settings-status").textContent = "All Assistant chats and proposals cleared."; };
  ai("add").onclick = () => editConnection(null);
  ai("add-prompt").onclick = () => editPrompt(null);
  ai("provider").onchange = () => { ai("model-state").textContent = ""; connectionFields(true); };
  ai("endpoint").oninput = () => {
    ai("confirm-destination").checked = false;
    ai("model-state").textContent = "";
    connectionFields();
  };
  ai("key").oninput = () => connectionFields();
  ai("remove-key").onchange = () => connectionFields();
  ai("test").onclick = () => void probe(false);
  ai("refresh-models").onclick = () => void probe(true);
  connection.addEventListener("close", () => { ai("key").value = ""; });
  ai("connection-form").onsubmit = async event => {
    event.preventDefault();
    if (updating || testing) return;
    const payload = { id: editing?.id || "", kind: ai("provider").value, name: ai("connection-name").value,
      base: ai("endpoint").value, model: ai("model-id").value, routing: ai("route").value,
      denyCollection: ai("deny").checked, secret: ai("key").value,
      saveKey: !ai("save-key-row").hidden && ai("save-key").checked, clearKey: ai("remove-key").checked,
      confirmDestination: !destinationChanged() || ai("confirm-destination").checked };
    ai("key").value = "";
    const saved = configure("save", payload, ai("connection-status"));
    payload.secret = "";
    if (await saved) { connection.close(); ai("add").focus(); }
  };
  ai("prompt-form").onsubmit = event => {
    event.preventDefault();
    const name = ai("library-name").value.trim();
    const instructions = ai("library-instructions").value.trim();
    if (!name || !instructions) return;
    const record = { id: editingPrompt?.id || crypto.randomUUID(), name, instructions, mode: ai("library-mode").value };
    prompts = editingPrompt ? prompts.map(item => item.id === record.id ? record : item) : [...prompts, record];
    savePrompts();
    ai("prompt-dialog").close();
    ai("add-prompt").focus();
  };
  return {
    async open() {
      ai("settings-status").textContent = "";
      if (!dialog.open) dialog.showModal();
      try {
        update(await api("state", {}));
        render();
        ai("settings-status").textContent = state().problem;
      } catch (error) { ai("settings-status").textContent = error.message; }
    },
    render,
    prompts: kind => prompts.filter(record => !record.mode || record.mode === kind),
  };
}
