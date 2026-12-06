const kinds = ["markdown", "word"];
const retryable = new Set(["AbortError", "InvalidStateError", "UnknownError"]);

export function createDocumentAutosave({ capture, persist, enabled, onState }) {
  let writes = Promise.resolve();
  let baseline = {};
  let revisions = {};
  let workspace;
  let generation = 0;

  function changed() {
    generation++;
    if (enabled()) onState("saving");
  }

  function reset(saved = {}, values = capture()) {
    workspace = saved.drafts?.workspace;
    revisions = { ...saved.revisions };
    baseline = Object.fromEntries(kinds.filter(kind => revisions[kind]).map(kind => [kind, JSON.stringify(values[kind])]));
  }

  function flush() {
    const pending = writes.then(async () => {
      if (!enabled()) return false;
      const saving = generation;
      try {
        const current = capture();
        const changes = {};
        for (const kind of kinds) {
          if (!current[kind]) continue;
          const content = JSON.stringify(current[kind]);
          if (baseline[kind] !== content) changes[kind] = { draft: current[kind], revision: revisions[kind] ?? 0, content };
        }
        if (Object.keys(changes).length || current.workspace !== workspace) {
          let next;
          try { next = await persist(changes, current.workspace); }
          catch (error) {
            if (!enabled() || !retryable.has(error.name)) throw error;
            next = await persist(changes, current.workspace);
          }
          for (const kind of Object.keys(changes)) baseline[kind] = changes[kind].content;
          Object.assign(revisions, next);
          workspace = current.workspace;
        }
        if (enabled()) onState(saving === generation ? "saved" : "saving");
        return enabled();
      } catch (error) {
        if (enabled()) onState("failed", error);
        return false;
      }
    });
    writes = pending.catch(() => {});
    return pending;
  }

  return { changed, reset, flush, drain: () => writes };
}
