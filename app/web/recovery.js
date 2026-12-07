import { loadHistory } from "./draft-storage.js";
import { documentKindName, latexMain } from "./latex-model.js";

export function setupRecovery({ capture, restore, persistent, storage, report, documentFor }) {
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
    const documentId = documentFor?.(workspace);
    const entry = { id: crypto.randomUUID(), date: Date.now(), workspace, reason, draft, documentId };
    writes = writes.catch(() => {}).then(async () => {
      if (persistent()) await storage.storeVersions([entry]);
      entries = [entry, ...entries].slice(0, 15);
    });
    try { await writes; }
    catch {
      report("Recovery could not be saved. Free some browser storage or turn off Remember draft to keep recovery in this tab.", true);
      return false;
    }
    if (documentId !== documentFor?.(workspace) || JSON.stringify(draft) !== JSON.stringify(capture(workspace))) {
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
      item.textContent = (entry.draft.name || "Document") + " · " + documentKindName(entry.workspace);
      detail.textContent = `${entry.reason} · ${new Date(entry.date).toLocaleString()}`;
      item.append(detail);
      item.setAttribute("aria-pressed", "false");
      item.onclick = () => {
        list.querySelector('[aria-pressed="true"]')?.setAttribute("aria-pressed", "false");
        item.setAttribute("aria-pressed", "true");
        selected = entry;
        const tree = entry.draft.latex;
        const content = tree ? tree.files.map(file => file.path + (file.id === tree.main ? " (main)" : "")).join("\n") +
          "\n\n" + latexMain(tree).data : entry.draft.markdown ??
          new DOMParser().parseFromString(entry.draft.html || "", "text/html").body.textContent;
        preview.textContent = content.slice(0, 2500) || "Empty draft";
        apply.disabled = Boolean(entry.missingAssets?.length);
        if (apply.disabled) preview.textContent += "\n\nThis version has unavailable images and couldn’t be restored safely.";
      };
      list.append(item);
    }
  }

  document.getElementById("history-open").onclick = async () => {
    if (persistent()) {
      try { entries = await storage.readVersions(); }
      catch { report("Saved recovery history could not be read.", true); }
    }
    render();
    dialog.showModal();
  };
  document.getElementById("history-close").onclick = () => dialog.close();
  apply.onclick = async () => {
    const entry = selected;
    apply.disabled = true;
    try {
      if (entry && await restore(entry, () => save(entry.workspace, "Before restoring a version"))) dialog.close();
    } catch (error) { report(error.message, true); }
    finally { apply.disabled = false; }
  };

  return {
    save,
    async load() { if (persistent()) entries = await storage.readVersions(); },
    async loadLegacy() {
      const legacy = await loadHistory();
      if (!Array.isArray(legacy)) return;
      entries = legacy.slice(0, 15).filter(entry => entry && typeof entry.reason === "string" &&
        ((entry.workspace === "markdown" && typeof entry.draft?.markdown === "string") ||
         (entry.workspace === "word" && typeof entry.draft?.html === "string")));
    },
    async remember() {
      writes = writes.catch(() => {}).then(async () => {
        await storage.storeVersions(entries.filter(entry => !entry.missingAssets?.length));
        entries = await storage.readVersions();
      });
      await writes;
    },
    drain: () => writes.catch(() => {}),
    forget() {
      // Preserve session history without allowing forgotten versions to be persisted again.
      entries = [];
    },
  };
}
