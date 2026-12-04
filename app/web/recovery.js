import { appendHistory, deleteHistory, loadHistory, storeHistory } from "./draft-storage.js";

export function setupRecovery({ capture, restore, persistent, report }) {
  const dialog = document.getElementById("history-dialog");
  const list = document.getElementById("history-list");
  const preview = document.getElementById("history-preview");
  const apply = document.getElementById("history-restore");
  let entries = [];
  let selected = null;
  let writes = Promise.resolve();

  async function save(workspace, reason) {
    const draft = capture(workspace);
    if (!draft) return true;
    const entry = { id: crypto.randomUUID(), date: Date.now(), workspace, reason, draft };
    writes = writes.catch(() => {}).then(async () => {
      entries = persistent() ? await appendHistory(entry) : [entry, ...entries].slice(0, 15);
    });
    try { await writes; }
    catch {
      report("Recovery could not be saved. Free some browser storage or turn off Remember draft to keep recovery in this tab.", true);
      return false;
    }
    if (JSON.stringify(draft) !== JSON.stringify(capture(workspace))) {
      report("The draft changed while recovery was saving. Try the action again.", true);
      return false;
    }
    return true;
  }

  function render() {
    list.replaceChildren();
    preview.textContent = entries.length ? "Select a version to preview it." : "Recovery versions appear here after you replace or clear a draft.";
    apply.disabled = true;
    selected = null;
    for (const entry of entries) {
      const item = document.createElement("button");
      const detail = document.createElement("small");
      item.type = "button";
      item.className = "history-entry button button-quiet";
      item.textContent = `${entry.draft.name || "Document"} · ${entry.workspace === "word" ? "Word" : "Markdown"}`;
      detail.textContent = `${entry.reason} · ${new Date(entry.date).toLocaleString()}`;
      item.append(detail);
      item.setAttribute("aria-pressed", "false");
      item.onclick = () => {
        list.querySelector('[aria-pressed="true"]')?.setAttribute("aria-pressed", "false");
        item.setAttribute("aria-pressed", "true");
        selected = entry;
        const content = entry.draft.markdown ?? new DOMParser().parseFromString(entry.draft.html || "", "text/html").body.textContent;
        preview.textContent = content.slice(0, 2500) || "Empty draft";
        apply.disabled = false;
      };
      list.append(item);
    }
  }

  document.getElementById("history-open").onclick = async () => {
    if (persistent()) {
      try { entries = (await loadHistory() || []).slice(0, 15); }
      catch { report("Saved recovery history could not be read.", true); }
    }
    render();
    dialog.showModal();
  };
  document.getElementById("history-close").onclick = () => dialog.close();
  apply.onclick = async () => {
    const entry = selected;
    apply.disabled = true;
    if (entry && await save(entry.workspace, "Before restoring a version")) {
      restore(entry.workspace, entry.draft);
      dialog.close();
    } else apply.disabled = false;
  };

  return {
    save,
    async load() { if (persistent()) entries = (await loadHistory() || []).slice(0, 15); },
    async remember(enabled) {
      await writes.catch(() => {});
      if (enabled) await storeHistory(entries);
      else await deleteHistory();
    },
  };
}
