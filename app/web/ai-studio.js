import { diffLines } from "diff";
import { ai, aiNode, setupAISettings } from "./ai-settings.js";
import { contextText, estimateTokens, validateProposal, writingActions } from "./ai-review.js";

const token = document.querySelector('meta[name="mdflow-ai-session"]')?.content;
const drafts = { markdown: "Markdown", word: "Word", latex: "LaTeX" };
const answerText = ai("answer-text");
const status = ai("status");

async function api(action, body, { signal, keepalive } = {}) {
  let response;
  try {
    response = await fetch("/api/ai/" + action, {
      method: "POST", headers: { "Content-Type": "application/json", "X-MdFlow-AI": token },
      body: JSON.stringify(body), signal, keepalive, cache: "no-store",
    });
  } catch (error) {
    if (signal?.aborted) throw error;
    throw new Error("The local AI Studio service is unavailable.");
  }
  if (action === "generate" && response.ok) return response;
  const value = await response.json().catch(() => ({}));
  if (response.ok) return value;
  throw new Error((value.message || "The local service could not complete this action.") +
    (value.retry ? " Try again in " + value.retry + " s." : ""));
}

async function readStream(response, receive) {
  const reader = response.body?.getReader();
  if (!reader) throw new Error("The response did not include a readable stream.");
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let pending = "", terminal = false;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      pending += decoder.decode(value, { stream: true });
      if (pending.length > 768 * 1024) throw new Error("The response exceeded the preview limit.");
      let boundary;
      while ((boundary = pending.indexOf("\n")) !== -1) {
        const event = JSON.parse(pending.slice(0, boundary));
        pending = pending.slice(boundary + 1);
        if (terminal) throw new Error("The service returned an unexpected stream event.");
        if (event.type === "error") throw new Error(event.message + (event.retry ? " Try again in " + event.retry + " s." : ""));
        if (event.type === "done") terminal = true;
        else if (event.type !== "text" || typeof event.text !== "string") throw new Error("The service returned an invalid stream event.");
        receive(event);
      }
    }
    if (pending || decoder.decode() || !terminal) throw new Error("The response ended early.");
  } finally {
    await reader.cancel().catch(() => {});
  }
}

export function setupAIStudio(documents) {
  const panel = ai("panel");
  const toggles = [...document.querySelectorAll("[data-ai-toggle]")];
  const composer = ai("composer");
  const prompt = ai("prompt");
  const review = ai("review");
  const context = ai("context");
  const sessions = new Map();
  const off = { enabled: false, active: "", profiles: [], providers: [] };
  let config = off, activeId = "", pending, preview, previewSequence = 0, focusReturn, applying = false;
  const available = Boolean(token && /^[\w-]{43}$/.test(token));
  const current = () => documents.current();
  const profile = () => config.profiles.find(item => item.id === config.active);
  const provider = connection => config.providers.find(item => item.id === connection?.kind);
  const visible = () => !panel.hidden;
  const layoutKey = "mdflow.assistant-layout";
  const layoutWidthKey = "mdflow.assistant-width";
  const panelWidth = ai("width");
  const resizeHandle = ai("resize-handle");
  const docking = ai("dock");
  function setDocked(docked) {
    panel.dataset.layout = docked ? "docked" : "floating";
    docking.setAttribute("aria-pressed", String(docked));
  }
  function resizePanel() {
    panel.parentElement.style.setProperty("--ai-width", panelWidth.valueAsNumber + "px");
  }
  try {
    setDocked(localStorage.getItem(layoutKey) !== "floating");
    const storedWidth = localStorage.getItem(layoutWidthKey);
    if (storedWidth) panelWidth.value = storedWidth;
  } catch { setDocked(true); }
  resizePanel();
  docking.onclick = () => {
    moveChrome([panel], () => setDocked(panel.dataset.layout !== "docked"));
    try { localStorage.setItem(layoutKey, panel.dataset.layout); } catch { /* Keep the session preference. */ }
  };
  panelWidth.oninput = resizePanel;
  panelWidth.onchange = () => {
    try { localStorage.setItem(layoutWidthKey, panelWidth.value); } catch { /* Keep the session preference. */ }
  };
  let resizeStart;
  resizeHandle.onpointerdown = event => {
    if (event.button !== 0) return;
    resizeStart = { x: event.clientX, width: panelWidth.valueAsNumber };
    resizeHandle.setPointerCapture(event.pointerId);
    event.preventDefault();
  };
  resizeHandle.onpointermove = event => {
    if (!resizeStart || !resizeHandle.hasPointerCapture(event.pointerId)) return;
    panelWidth.value = resizeStart.width + resizeStart.x - event.clientX;
    resizePanel();
  };
  resizeHandle.onlostpointercapture = () => {
    resizeStart = null;
    panelWidth.onchange();
  };

  function chat(id = activeId) {
    if (!sessions.has(id)) {
      if (sessions.size >= 24) {
        const evict = [...sessions.keys()].find(key => key !== pending?.request.owner);
        if (evict !== undefined) sessions.delete(evict);
      }
      sessions.set(id, { prompt: "", scope: "prompt", action: "ask", format: "markdown", history: [], sources: [] });
    }
    return sessions.get(id);
  }

  function applySettings(value) {
    config = value;
    for (const toggle of toggles) toggle.hidden = !config.enabled;
    for (const explain of document.querySelectorAll("[data-ai-diagnostic]")) explain.hidden = !config.enabled;
    if (!config.enabled) { clearChats(); closePanel(false); }
    ai("max-output").max = config.output;
    if (Number(ai("max-output").value) > config.output) ai("max-output").value = config.output;
    ai("active").replaceChildren(...(config.profiles.length ? config.profiles.map(item =>
      new Option(item.name + (item.model ? " / " + item.model : " / Choose model"), item.id)) :
      [new Option("No connection configured", "")]));
    if (config.active) ai("active").value = config.active;
    else ai("active").prepend(new Option("Choose a connection", "", true, true));
    updateLocation();
    if (visible()) render();
  }

  const settings = setupAISettings({ api, state: () => config === off ? null : config, update: applySettings,
    clearChats, promptsChanged: () => { if (visible()) renderComposer(); } });

  function updateLocation() {
    const connection = profile();
    const remote = provider(connection);
    ai("location").textContent = connection ? "Workspace on this device · AI " +
      (remote.local ? "locality unverified" : "cloud provider") + " · " + (new URL(connection.base)).host :
      "Add a connection in AI settings.";
  }

  function openPanel(trigger, selection = null) {
    if (!config.enabled || !current()) return;
    const opening = panel.hidden;
    if (opening) {
      documents.closePanels();
      focusReturn = trigger || document.activeElement;
      panel.hidden = false;
    }
    activeId = current().id;
    const value = chat();
    if (opening && !value.prompt && !value.latest && !value.history.length && !value.diagnostic) {
      value.scope = selection || documents.selection()?.original ? "selection" : "prompt";
    }
    if (selection) value.selection = selection;
    toggles.forEach(button => button.setAttribute("aria-expanded", String(!button.closest("[hidden]"))));
    renderComposer();
    render();
    if (opening) prompt.focus({ preventScroll: true });
  }

  function closePanel(restore = true) {
    if (panel.hidden) return;
    panel.hidden = true;
    previewSequence++;
    toggles.forEach(button => button.setAttribute("aria-expanded", "false"));
    if (restore) {
      if (focusReturn instanceof HTMLElement && focusReturn !== document.body && !focusReturn.closest("[hidden]"))
        focusReturn.focus({ preventScroll: true });
      else toggles.find(button => !button.closest("[hidden]"))?.focus({ preventScroll: true });
    }
  }

  function switchDocument() {
    if (!visible()) return;
    const tab = current();
    if (!tab) { closePanel(false); return; }
    if (activeId !== tab.id) {
      previewSequence++;
      activeId = tab.id;
      renderComposer();
      render();
    }
    toggles.forEach(button => button.setAttribute("aria-expanded", String(!button.closest("[hidden]"))));
  }

  function mode(action = chat().action) {
    if (action === "draft") return "draft";
    if (action === "snippet") return "snippet";
    if (["ask", "equation", "diagnostic"].includes(action) || action.startsWith("prompt-")) return "chat";
    return "edit";
  }

  function renderComposer() {
    const value = chat();
    const tab = current();
    const selection = value.selection || documents.selection();
    const actions = Object.entries(writingActions).filter(([id]) =>
      id === "ask" || (id === "equation" ? tab.kind === "latex" && selection?.original :
        id === "snippet" ? tab.kind === "latex" && selection?.safe : selection?.safe && selection.original));
    actions.push(["draft", ["Create document"]]);
    if (value.diagnostic) actions.push(["diagnostic", ["Explain build diagnostic"]]);
    actions.push(...settings.prompts(tab.kind).map(item => ["prompt-" + item.id, [item.name]]));
    ai("action").replaceChildren(...actions.map(([id, [label]]) => new Option(label, id)));
    if (!actions.some(([id]) => id === value.action)) value.action = "ask";
    ai("action").value = value.action;
    ai("scope").value = value.scope;
    ai("scope").querySelector('[value="selection"]').disabled = !selection?.original && !value.diagnostic;
    ai("scope").querySelector('[value="file"]').disabled = !documents.hasText();
    ai("scope").disabled = ["edit", "snippet"].includes(mode()) || value.action === "diagnostic";
    ai("draft-kind").hidden = mode() !== "draft";
    ai("format").value = value.format;
    if (prompt.value !== value.prompt) prompt.value = value.prompt;
    ai("choices").hidden = value.scope !== "documents";
    if (!ai("choices").hidden) {
      const choice = ai("source-list");
      choice.replaceChildren(...documents.sources().map(item => {
        const box = aiNode("input");
        box.type = "checkbox";
        box.checked = value.sources.includes(item.id);
        box.onchange = () => {
          previewSequence++;
          value.sources = box.checked ? [...value.sources, item.id] : value.sources.filter(id => id !== item.id);
          contextSummary();
        };
        const label = aiNode("label", "", "ai-check");
        label.append(box, aiNode("span", item.label));
        return label;
      }));
      if (!choice.childElementCount) choice.append(aiNode("p", "No other text sources are available.", "ai-meta"));
    }
    contextSummary();
  }

  function contextSummary() {
    const value = chat();
    const selection = value.selection || documents.selection();
    const scope = value.action === "diagnostic" ? "Selected diagnostic · local paths redacted" :
      value.scope === "selection" ? (selection?.original ? selection.original.length.toLocaleString() + " selected characters" :
        mode() === "snippet" ? "Insert at the source cursor" : "Select text in the editor") :
        value.scope === "file" ? documents.fileLabel() + " · text only" :
        value.scope === "documents" ? value.sources.length + " chosen sources · text only" : "Prompt only";
    const estimate = estimateTokens([{ content: value.prompt + (value.scope === "selection" ? selection?.original || "" : "") }, { content: config.system || "" }]);
    ai("context-summary").textContent = scope + " · " + (value.scope === "prompt" || value.scope === "selection" ?
      "Approx. " + estimate.toLocaleString() + " tokens before history" : "Full estimate in review");
  }

  function render() {
    ai("stop-global").hidden = !pending;
    if (!visible()) return;
    const { latest, history, notice } = chat();
    const running = pending?.request.owner === activeId;
    ai("empty").hidden = Boolean(latest || history.length);
    ai("turns").replaceChildren(...history.slice(0, latest?.saved ? -1 : undefined).map(turn => {
      const details = aiNode("details", "", "ai-prior");
      details.append(aiNode("summary", turn.question), aiNode("pre", turn.text));
      return details;
    }));
    ai("answer").hidden = !latest;
    const question = ai("question");
    const asked = latest?.request?.question || "";
    if (question.textContent !== asked) question.textContent = asked;
    ai("question-turn").hidden = !asked;
    ai("copy").hidden = !latest?.text;
    ai("answer-label").textContent = running ? "Responding…" : latest?.complete ? "Response" :
      latest?.text ? "Partial response" : "Response status";
    answerText.textContent = latest?.text ?? "";
    answerText.hidden = !latest?.text;
    const responseStatus = ai("response-status");
    responseStatus.textContent = latest?.problem || "";
    responseStatus.hidden = !latest?.problem;
    ai("usage").textContent = latest?.complete ? usageLabel(latest.usage) : "";
    ai("show-diff").hidden = !latest?.proposal;
    ai("retry").hidden = !latest || running || Boolean(latest.proposal);
    ai("retry").textContent = latest?.complete ? "Regenerate" : "Retry";
    ai("stop").hidden = !pending;
    ai("preview").disabled = Boolean(pending) || !profile()?.model;
    const problem = running ? "Streaming from " + latest.request.connection.name + "…" :
      pending ? "A request is active in another document." :
      notice || (!profile()?.model ? "Choose an active model in AI settings." : "");
    if (status.textContent !== problem) status.textContent = problem;
  }

  function usageLabel(usage = {}) {
    const units = value => value == null ? "unknown" : value.toLocaleString();
    const details = [units(usage.input) + " input", units(usage.output) + " output"];
    if (usage.cached != null) details.push(units(usage.cached) + " cached input");
    if (usage.cacheWritten != null) details.push(units(usage.cacheWritten) + " cache writes");
    if (usage.reasoning != null) details.push(units(usage.reasoning) + " reasoning");
    return "Reported tokens · " + details.join(" · ") + " · Cost unknown";
  }

  function setAction(action, selection = null) {
    previewSequence++;
    const value = chat();
    value.selection = selection;
    value.action = action;
    value.notice = "";
    const preset = settings.prompts(current().kind).find(item => "prompt-" + item.id === action);
    const instruction = writingActions[action]?.[1] || preset?.instructions || "";
    if (action !== "ask") value.prompt = instruction;
    if (mode(action) === "edit" || mode(action) === "snippet" || action === "equation") value.scope = "selection";
    if (action === "draft") { value.scope = "prompt"; value.format = current().kind; }
    renderComposer();
    render();
    prompt.focus({ preventScroll: true });
    prompt.setSelectionRange(prompt.value.length, prompt.value.length);
  }

  async function prepare(existing) {
    if (pending) return;
    const sequence = ++previewSequence;
    const owner = activeId;
    const model = profile();
    const tab = current();
    const value = chat();
    if (!tab || !model?.model) throw new Error("Choose an active model in AI settings.");
    if (existing) {
      if (existing.owner !== owner || model.revision !== existing.connection.revision)
        throw new Error("The model or target changed. Review a new request.");
      if (existing.target && !documents.valid(existing.target))
        throw new Error("Document changed. Select the text again before regenerating.");
      showContext(existing);
      return;
    }
    const question = value.prompt.trim();
    const intent = mode();
    const output = ai("max-output").valueAsNumber;
    if (!question) throw new Error("Enter a prompt first.");
    if (["translate", "tone"].includes(value.action) && question === writingActions[value.action][1].trim())
      throw new Error(value.action === "translate" ? "Add a target language." : "Describe the tone.");
    if (!Number.isInteger(output) || output < 64 || output > config.output)
      throw new Error("Choose an output limit between 64 and " + config.output + " tokens.");
    const selection = value.selection || (value.scope === "selection" ? documents.selection() : null);
    const target = ["edit", "snippet"].includes(intent) ? selection : null;
    if (["edit", "snippet"].includes(intent) && (!target?.safe || !documents.valid(target) || (intent === "edit" && !target.original)))
      throw new Error("Select a fresh, editable text range in the current document.");
    if (intent === "snippet" && !target.insertSafe) throw new Error("Place the cursor on an empty line in the LaTeX document body.");
    let sources = [];
    if (value.action === "diagnostic") sources = [value.diagnostic];
    else if (value.scope === "file") sources = [documents.file()];
    else if (value.scope === "selection" && intent !== "snippet") {
      if (!selection?.original || !documents.valid(selection)) throw new Error("Select text in the current editor.");
      sources = [{ label: selection.label + " · selection", text: selection.original }];
    } else if (value.scope === "documents") {
      if (!value.sources.length || value.sources.length > 8) throw new Error("Choose between one and eight text sources.");
      const ids = [...value.sources];
      sources = await Promise.all(ids.map(id => documents.read(id)));
    }
    if (sequence !== previewSequence || current()?.id !== owner || !visible()) return;
    if (sources.some(source => !source || !source.text?.trim())) throw new Error("A selected source has no available text.");
    const kind = value.format;
    const instructions = intent === "draft" ? "\n\nReturn a complete " + (kind === "word" ?
      "draft in Markdown for conversion to Word." : drafts[kind] + " draft.") :
      intent === "edit" ? "\n\nReturn only the replacement text for the selected range, preserving its document structure." :
      intent === "snippet" ? "\n\nReturn only a display equation using \\[...\\] or an equation environment." : "";
    const fullPrompt = question + instructions + sources.map(source => "\n\n--- Context: " + contextText(source.label) +
      " ---\n" + contextText(source.text) + "\n--- End context ---").join("");
    const history = ai("history").checked ? value.history.slice(-4)
      .filter(turn => turn.connection === model.revision)
      .flatMap(turn => [{ role: "user", content: turn.content }, { role: "assistant", content: turn.text }]) : [];
    const messages = [{ role: "system", content: config.system }, ...history, { role: "user", content: fullPrompt }];
    const estimate = estimateTokens(messages);
    if (estimate > config.input) throw new Error("Approx. " + estimate.toLocaleString() + " input tokens exceed the " +
      config.input.toLocaleString() + " limit. Narrow the context or omit history.");
    if (config.reserved + estimate + output > config.budget)
      throw new Error("This request exceeds the remaining session estimate budget. Adjust limits in AI settings.");
    showContext({ owner, origin: tab.kind, kind, intent, target, question, multi: value.scope === "documents",
      history, fullPrompt, messages, output, estimate, connection: model,
      scope: sources.length ? sources.map(source => source.label).join(" · ") : intent === "snippet" ? "Prompt only · LaTeX insertion" : "Prompt only" });
  }

  function showContext(request) {
    preview = request;
    const local = provider(request.connection).local;
    ai("review-destination").textContent = request.connection.name + " / " + request.connection.model + " · " + request.connection.base;
    ai("review-budget").textContent = request.scope + " · Approx. " + request.estimate.toLocaleString() +
      " input tokens · Up to " + request.output.toLocaleString() + " output tokens · Cost unknown";
    ai("review-disclosure").textContent = local ?
      "The runtime is on loopback. It may still route inference elsewhere. Verify the model and runtime settings before sending." :
      "This sends the messages below to the provider. API charges and retention policies may apply." +
      (request.connection.kind === "openrouter" ? " OpenRouter may send them to " +
        (request.connection.routing || "a downstream provider") + "." : "");
    const messageText = messages => messages.map(message => message.role.toUpperCase() + "\n" + message.content).join("\n\n");
    ai("payload").textContent = messageText(request.messages.filter(message => message.role !== "system"));
    const system = request.messages.filter(message => message.role === "system");
    ai("technical").hidden = !system.length;
    ai("technical").open = false;
    ai("system-payload").textContent = messageText(system);
    ai("confirm-scope").checked = false;
    ai("local-confirm").checked = false;
    ai("local-row").hidden = !local;
    ai("send").disabled = true;
    if (!context.open) context.showModal();
    ai("confirm-scope").focus();
  }

  function consent() {
    ai("send").disabled = !ai("confirm-scope").checked || (!ai("local-row").hidden && !ai("local-confirm").checked);
  }

  async function run(request, locality) {
    if (pending || !config.enabled || current()?.id !== request.owner || profile()?.revision !== request.connection.revision) return;
    const value = chat(request.owner);
    if (request.multi) {
      value.sources = [];
      if (visible()) renderComposer();
    }
    const job = { request, id: crypto.randomUUID(), controller: new AbortController() };
    pending = job;
    const answer = { text: "", request, complete: false };
    value.latest = answer;
    value.notice = "";
    render();
    let completion;
    try {
      const response = await api("generate", { id: request.connection.id, revision: request.connection.revision,
        request: job.id, prompt: request.fullPrompt, history: request.history, output: request.output,
        approved: true, locality }, { signal: job.controller.signal });
      await readStream(response, event => {
        if (pending !== job || job.controller.signal.aborted) return;
        if (event.type === "text") {
          answer.text += event.text;
          if (answer.text.length > 96 * 1024) throw new Error("The response exceeded the preview limit.");
          if (activeId === request.owner && visible()) {
            const scroll = ai("scroll");
            const following = scroll.scrollHeight - scroll.scrollTop - scroll.clientHeight < 80;
            answerText.hidden = false;
            answerText.textContent = answer.text;
            if (following) scroll.scrollTop = scroll.scrollHeight;
          }
        } else completion = event;
      });
      if (pending !== job || job.controller.signal.aborted) return;
      answer.complete = true;
      answer.usage = completion.usage;
      answer.problem = completion.notice;
      if (request.intent === "chat") {
        answer.saved = true;
        value.history = [...value.history, { connection: request.connection.revision, question: request.question,
          content: request.fullPrompt, text: answer.text }].slice(-4);
      } else {
        try { answer.proposal = validateProposal(request.origin, request.target, answer.text, request.intent); }
        catch (error) { answer.problem = error.message; }
      }
    } catch (error) {
      if (pending === job && !job.controller.signal.aborted)
        answer.problem = error instanceof SyntaxError ? "The response stream was malformed." : error.message;
    } finally {
      if (pending === job) {
        pending = null;
        render();
        try {
          const updated = await api("state", {});
          if (config.enabled && updated.enabled && config.active === updated.active) {
            config = { ...config, reserved: updated.reserved, ledger: updated.ledger };
            if (document.getElementById("settings-dialog").open && !document.getElementById("preferences-ai").hidden)
              settings.render();
          }
        } catch { /* The next request still uses server-side limits. */ }
      }
    }
  }

  function stop() {
    const job = pending;
    if (!job) return;
    pending = null;
    job.controller.abort();
    void api("cancel", { request: job.id }, { keepalive: true }).catch(() => {});
    const value = sessions.get(job.request.owner);
    if (value?.latest) value.latest.problem = "Stopped. Provider charges already incurred may remain.";
    render();
  }

  function clearChats() {
    stop();
    previewSequence++;
    preview = null;
    if (context.open) context.close();
    if (review.open) review.close();
    sessions.clear();
    answerText.textContent = "";
    ai("payload").textContent = "";
    ai("diff").replaceChildren();
    if (visible() && current()) { renderComposer(); render(); }
  }

  function remove(id) {
    if (pending?.request.owner === id) stop();
    sessions.delete(id);
    if (preview?.owner === id) { preview = null; context.close(); }
  }

  function openReview() {
    const answer = chat().latest;
    const { request, proposal } = answer || {};
    if (!proposal) return;
    const original = request.target?.original || "";
    const changes = diffLines(original, proposal, { timeout: 100 }) ||
      [{ removed: true, count: original.split("\n").length, value: original },
        { added: true, count: proposal.split("\n").length, value: proposal }];
    ai("target").textContent = request.target ? request.target.label : "New " + drafts[request.kind] + " document";
    const count = key => changes.filter(change => change[key] && change.value).reduce((sum, change) => sum + change.count, 0);
    ai("diff-summary").textContent = "+" + count("added") + " added · −" + count("removed") + " removed · " +
      (request.target ? "Revision " + request.target.revision + " · " + (request.intent === "snippet" ? "Cursor insertion" : "Selection replacement") :
        "Draft preview");
    ai("diff").replaceChildren(...changes.filter(change => change.value).map(change => {
      const row = aiNode("div", "", "ai-diff-row");
      row.dataset.change = change.added ? "added" : change.removed ? "removed" : "same";
      row.append(aiNode("strong", change.added ? "+ Added" : change.removed ? "− Removed" : "Unchanged"),
        aiNode("pre", change.value));
      return row;
    }));
    ai("accept").textContent = request.intent === "draft" ? (request.kind === "word" && !answer.wordDraft ?
      "Preview Word draft" : "Create document") : "Accept change";
    const stale = !reviewValid(request);
    ai("accept").disabled = stale;
    ai("review-status").textContent = stale ? "Document changed. Review again from a fresh selection." : "";
    if (!review.open) review.showModal();
    ai("diff").focus();
  }

  function reviewValid(request) {
    return current()?.id === request.owner && (!request.target || documents.valid(request.target));
  }

  async function accept() {
    const value = chat();
    const answer = value.latest;
    if (applying || !answer?.proposal) return;
    if (!reviewValid(answer.request)) {
      ai("accept").disabled = true;
      ai("review-status").textContent = "Document changed. Review again from a fresh selection.";
      return;
    }
    const { request, proposal } = answer;
    applying = true;
    ai("accept").disabled = true;
    try {
      if (request.intent === "draft" && request.kind === "word" && !answer.wordDraft) {
        const result = await documents.previewWord(proposal);
        if (value.latest !== answer || !review.open || !reviewValid(request)) return;
        answer.wordDraft = result;
        ai("diff").replaceChildren(aiNode("pre", result.text));
        ai("diff-summary").textContent = "Converted Word draft · Text preview";
        ai("accept").textContent = "Create document";
        return;
      }
      if (request.intent === "draft") await documents.createDraft(request.kind, proposal, answer.wordDraft);
      else documents.apply(request.target, proposal);
      answer.proposal = null;
      answer.problem = request.intent === "draft" ? "Document created." : "Change applied. Undo in the editor restores the original.";
      review.close();
      if (request.intent === "draft") closePanel(false);
      documents.focus();
    } catch (error) { ai("review-status").textContent = error.message; }
    finally {
      applying = false;
      ai("accept").disabled = !reviewValid(request);
      render();
    }
  }

  function showProblem(error) {
    if (!visible()) return;
    const value = chat();
    if (value.latest) value.latest.problem = error.message;
    else value.notice = error.message;
    render();
  }

  async function copy(text, target = status) {
    try { await navigator.clipboard.writeText(text); target.textContent = "Copied to the clipboard."; }
    catch { target.textContent = "Clipboard access is unavailable. Select and copy the text manually."; }
  }

  const openSettings = () => documents.openPreferences("ai");
  const open = trigger => visible() ? closePanel() : openPanel(trigger);
  ai("settings").hidden = !available;
  ai("settings-unavailable").hidden = available;
  document.getElementById("settings-dialog").addEventListener("preferences-category", event => {
    if (event.detail === "ai" && available) void settings.load();
  });
  ai("open-settings").onclick = openSettings;
  ai("close").onclick = () => closePanel();
  toggles.forEach(button => { button.onclick = () => open(button); });
  for (const button of document.querySelectorAll("[data-ai-close]")) button.onclick = () => button.closest("dialog").close();
  for (const id of ["outline-toggle", "inspector-toggle", "word-navigation-toggle",
    "latex-outline-toggle", "latex-problems-toggle", "latex-compile"])
    document.getElementById(id)?.addEventListener("click", () => closePanel(false));
  ai("active").onchange = async () => {
    try { applySettings(await api("activate", { id: ai("active").value })); }
    catch (error) { ai("active").value = config.active; showProblem(error); }
  };
  ai("start-ask").onclick = () => setAction("ask");
  ai("start-improve").onclick = () => {
    if (!documents.selection()?.safe || !documents.selection().original) {
      showProblem(new Error("Select a plain text range in the editor, then choose Improve."));
      return;
    }
    setAction("improve");
  };
  ai("start-draft").onclick = () => setAction("draft");
  ai("action").onchange = () => setAction(ai("action").value);
  ai("scope").onchange = () => {
    previewSequence++;
    chat().scope = ai("scope").value;
    chat().selection = null;
    renderComposer();
  };
  ai("format").onchange = () => { previewSequence++; chat().format = ai("format").value; };
  ai("max-output").oninput = ai("history").onchange = () => { previewSequence++; };
  prompt.oninput = () => { chat().prompt = prompt.value; previewSequence++; contextSummary(); };
  ai("clear").onclick = () => { remove(activeId); renderComposer(); render(); prompt.focus(); };
  ai("copy").onclick = () => void copy(chat().latest.text);
  ai("copy-proposal").onclick = () => void copy(chat().latest.proposal, ai("review-status"));
  ai("show-diff").onclick = openReview;
  ai("accept").onclick = () => void accept();
  ai("stop").onclick = ai("stop-global").onclick = stop;
  ai("retry").onclick = () => void prepare(chat().latest.request).catch(showProblem);
  ai("regenerate").onclick = () => { review.close(); void prepare(chat().latest.request).catch(showProblem); };
  ai("reject").onclick = () => {
    chat().latest.proposal = null;
    chat().latest.problem = "Change rejected.";
    review.close();
    render();
  };
  ai("confirm-scope").onchange = ai("local-confirm").onchange = consent;
  ai("send").onclick = () => {
    const request = preview;
    const local = ai("local-confirm").checked;
    if (!request || ai("send").disabled) return;
    if (request.target && !documents.valid(request.target)) {
      context.close();
      showProblem(new Error("Document changed. Review a fresh selection."));
      return;
    }
    context.close();
    void run(request, local);
  };
  context.addEventListener("close", () => {
    preview = null;
    ai("payload").textContent = ai("system-payload").textContent = "";
    ai("technical").open = false;
  });
  composer.onsubmit = event => { event.preventDefault(); void prepare().catch(showProblem); };
  panel.addEventListener("keydown", event => {
    if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); closePanel(); }
  });
  document.addEventListener("keydown", event => {
    if (config.enabled && current() && !document.querySelector("dialog[open]") &&
        (event.ctrlKey || event.metaKey) && event.shiftKey && event.key.toLowerCase() === "i" &&
        !event.altKey && !event.defaultPrevented) {
      event.preventDefault();
      openPanel(null, documents.selection());
      ai("action").focus();
    }
  }, true);
  document.addEventListener("selectionchange", () => {
    if (!visible() || panel.contains(document.activeElement) || document.querySelector("dialog[open]")) return;
    const value = chat();
    value.selection = null;
    renderComposer();
  });
  window.addEventListener("pagehide", stop);
  if (available) void api("state", {}).then(applySettings, () => {});
  return { open, openSettings, switchDocument, clearChats, remove, available, enabled: () => config.enabled,
    explain(problem) {
      if (!config.enabled || !current()) return;
      openPanel(document.activeElement);
      const value = chat();
      value.diagnostic = problem;
      value.scope = "selection";
      setAction("diagnostic");
      prompt.value = value.prompt = "Explain this LaTeX diagnostic and suggest a fix.";
      contextSummary();
    } };
}
import { moveChrome } from "./workspace-motion.js";
