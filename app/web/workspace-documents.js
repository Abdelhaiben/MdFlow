const retryable = new Set(["AbortError", "InvalidStateError", "UnknownError"]);
const week = 7 * 86400000;

export function selectDocuments(rows, { view = "all", projectIds, kind = "", search = "", sort = "edited", now = Date.now() } = {}) {
  const query = search.trim().toLocaleLowerCase();
  const order = sort === "name" ? (a, b) => a.name.localeCompare(b.name, undefined, { numeric: true })
    : sort === "created" ? (a, b) => b.createdAt - a.createdAt : (a, b) => b.updatedAt - a.updatedAt;
  return rows.filter(row => (!projectIds || projectIds.has(row.id)) && (view !== "favorites" || row.favorite) && (view !== "recent" || row.updatedAt >= now - week)
    && (!kind || row.kind === kind) && row.name.toLocaleLowerCase().includes(query)).sort((a, b) => order(a, b) || a.id.localeCompare(b.id));
}

export function createWorkspaceDocuments({ storage, enabled, capture, prepareSave, changed, delay = 350 }) {
  const rows = new Map();
  const tabs = new Map();
  const loading = new Map();
  let order = [];

  function remember(metadata, draft, { missingAssets = [], dirty = false, wordOriginal } = {}) {
    const existing = tabs.get(metadata.id);
    if (existing) return existing;
    const tab = { ...metadata, draft, missingAssets, wordOriginal, generation: dirty ? 1 : 0, savedGeneration: 0,
      status: metadata.revision ? "saved" : "session", tail: Promise.resolve() };
    rows.set(tab.id, metadata);
    tabs.set(tab.id, tab);
    order.push(tab.id);
    changed();
    return tab;
  }

  async function refresh() {
    const saved = await storage.listMetadata();
    const temporary = [...rows.values()].filter(row => !row.revision);
    rows.clear();
    for (const row of [...saved, ...temporary]) rows.set(row.id, row);
    changed();
  }

  function open(id) {
    const tab = tabs.get(id);
    if (tab?.draft) return Promise.resolve(tab);
    if (loading.has(id)) return loading.get(id);
    const task = storage.resolve(id).then(value => {
      if (!value) {
        rows.delete(id);
        if (tab && !tab.draft) drop(id);
        return null;
      }
      if (!tab) return remember(value.metadata, value.draft, value);
      Object.assign(tab, value.metadata, { draft: value.draft, missingAssets: value.missingAssets, wordOriginal: value.wordOriginal });
      rows.set(id, value.metadata);
      return tab;
    }).finally(() => loading.delete(id));
    loading.set(id, task);
    return task;
  }

  function create(kind, draft, options = {}) {
    const date = Date.now();
    const tab = remember({ id: crypto.randomUUID(), kind, name: draft.name, revision: 0,
      createdAt: date, updatedAt: date, favorite: false }, draft, options);
    tab.initialProject = options.projectId || null;
    tab.generation = Math.max(tab.generation, 1);
    tab.status = enabled() ? "saving" : "session";
    if (!options.deferSave) schedule(tab);
    changed();
    return tab;
  }

  function mark(tab, name) {
    if (!tab) return;
    if (typeof name === "string" && name.trim()) tab.name = name.trim();
    tab.generation++;
    tab.updatedAt = Date.now();
    tab.status = enabled() ? "saving" : "session";
    if (!tab.revision) rows.set(tab.id, { ...rows.get(tab.id), name: tab.name, updatedAt: tab.updatedAt });
    schedule(tab);
    changed();
  }

  function schedule(tab) {
    if (!tab) return;
    clearTimeout(tab.timer);
    if (enabled()) tab.timer = setTimeout(() => void flush(tab), delay);
  }

  const dirty = tab => Boolean(tab && tab.generation !== tab.savedGeneration);

  function serialize(tab, operation) {
    const next = tab.tail.then(operation);
    tab.tail = next.catch(() => {});
    return next;
  }

  function flush(tab, guard) {
    if (!tab) return Promise.resolve(true);
    clearTimeout(tab.timer);
    return serialize(tab, async () => {
      if (!tabs.has(tab.id) || !dirty(tab)) return true;
      if (!enabled()) return false;
      const generation = tab.generation;
      try {
        if (tab.missingAssets.length) throw new DOMException("This document has unavailable images. Export a copy to keep your edits.", "DataError");
        const captured = capture(tab);
        const pending = await prepareSave?.(tab, captured);
        const draft = pending?.draft ?? captured;
        let saved;
        const input = [tab.id, tab.kind, draft, tab.revision, tab.favorite, tab.initialProject, guard,
          pending?.wordOriginal ?? tab.wordOriginal, pending?.replace ?? false];
        try { saved = await storage.save(...input); }
        catch (error) {
          if (!enabled() || !retryable.has(error.name)) throw error;
          saved = await storage.save(...input);
        }
        rows.set(tab.id, { id: saved.id, kind: saved.kind, name: saved.name, revision: saved.revision,
          createdAt: saved.createdAt, updatedAt: saved.updatedAt, favorite: saved.favorite });
        tab.revision = saved.revision;
        if (pending?.wordOriginal) tab.wordOriginal = pending.wordOriginal;
        tab.installWordSource = false;
        if (pending?.semantic && tab.nativeWord) tab.nativeWord.semantic = pending.semantic;
        tab.initialProject = null;
        tab.favorite = saved.favorite;
        tab.savedGeneration = generation;
        tab.status = dirty(tab) ? "saving" : "saved";
        tab.error = null;
        return !dirty(tab);
      } catch (error) {
        tab.status = enabled() ? "failed" : "session";
        tab.error = error;
        return false;
      } finally { changed(); }
    });
  }

  async function flushAll(ids = order) {
    const saved = await Promise.all(ids.map(id => flush(tabs.get(id))));
    return saved.every(Boolean);
  }

  function drop(id) {
    const tab = tabs.get(id);
    clearTimeout(tab?.timer);
    tabs.delete(id);
    order = order.filter(open => open !== id);
    if (tab && !tab.revision) rows.delete(id);
    changed();
    return tab;
  }

  async function modify(id, action, value) {
    const tab = tabs.get(id);
    if (tab && !enabled() && !tab.revision && action !== "duplicate") {
      const row = { ...rows.get(id), [action === "rename" ? "name" : "favorite"]: value };
      rows.set(id, row);
      Object.assign(tab, row);
      changed();
      return row;
    }
    if (tab && dirty(tab) && !await flush(tab)) throw tab.error || new Error("Save the document before continuing.");
    const row = rows.get(id);
    if (!row) throw new Error("That document is unavailable.");
    const operation = async () => {
      const revision = tab?.revision ?? row.revision;
      const result = await storage[action](id, value, revision);
      const next = { id: result.id, kind: result.kind, name: result.name, revision: result.revision,
        createdAt: result.createdAt, updatedAt: result.updatedAt, favorite: result.favorite };
      rows.set(next.id, next);
      if (action !== "duplicate" && tab) Object.assign(tab, next);
      changed();
      return next;
    };
    return tab ? serialize(tab, operation) : operation();
  }

  async function remove(id) {
    const tab = tabs.get(id);
    const row = rows.get(id);
    if (!row) return;
    clearTimeout(tab?.timer);
    if (tab) await tab.tail;
    const revision = tab?.revision ?? row.revision;
    if (revision) {
      try { await storage.remove(id, revision); }
      catch (error) { schedule(tab); throw error; }
    }
    rows.delete(id);
    drop(id);
  }

  async function removeMany(selection) {
    const affected = selection.map(row => tabs.get(row.id));
    for (const tab of affected) clearTimeout(tab?.timer);
    try {
      await Promise.all(affected.map(tab => tab?.tail));
      if (selection.some(row => rows.get(row.id)?.revision !== row.revision)) {
        throw new DOMException("A selected document changed. Review the selection again.", "ConflictError");
      }
      if (enabled() && !await flushAll(selection.map(row => row.id))) {
        throw new Error("A selected document could not be saved. Resolve its save error before deleting.");
      }
      const saved = selection.map(({ id }) => rows.get(id)).filter(row => row?.revision);
      if (saved.length) await storage.removeDocuments(saved);
      for (const { id } of selection) {
        rows.delete(id);
        drop(id);
      }
      return affected;
    } catch (error) {
      for (const tab of affected) if (dirty(tab)) schedule(tab);
      throw error;
    }
  }

  function forget() {
    for (const [id, row] of rows) if (row.revision && !tabs.has(id)) rows.delete(id);
    for (const [id, tab] of tabs) {
      clearTimeout(tab.timer);
      if (!tab.draft) { drop(id); rows.delete(id); continue; }
      Object.assign(tab, { revision: 0, savedGeneration: 0, generation: Math.max(1, tab.generation), favorite: false,
        status: "session", error: null, initialProject: null });
      rows.set(id, { id, kind: tab.kind, name: tab.name, revision: 0, createdAt: tab.createdAt,
        updatedAt: tab.updatedAt, favorite: false });
    }
    changed();
  }

  return {
    open, create, refresh, flush, flushAll, mark, dirty, drop, remove, removeMany, modify, forget, schedule,
    adoptSaved(record, draft) {
      const { id, kind, name, revision, favorite, createdAt, updatedAt } = record;
      const metadata = { id, kind, name, revision, favorite, createdAt, updatedAt };
      const tab = tabs.get(id);
      if (!tab) return remember(metadata, draft);
      clearTimeout(tab.timer);
      Object.assign(tab, metadata, { draft, status: "saved", savedGeneration: tab.generation,
        markdownState: null, wordState: null, latex: null, error: null, missingAssets: [] });
      rows.set(id, metadata);
      changed();
      return tab;
    },
    get: id => tabs.get(id), row: id => rows.get(id), order: () => [...order], rows: () => [...rows.values()],
    restore(ids) { for (const id of ids) if (rows.has(id)) remember(rows.get(id)); },
    recover(kind, draft) {
      const date = Date.now();
      return remember({ id: crypto.randomUUID(), kind, name: draft.name || "Recovered document", revision: 0,
        createdAt: date, updatedAt: date, favorite: false }, draft, { dirty: true });
    },
    async drain() { await Promise.all([...tabs.values()].map(tab => tab.tail)); },
  };
}
