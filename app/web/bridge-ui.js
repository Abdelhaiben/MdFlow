import { diffLines } from "diff";
import { adapterVersion, mappingVersion, syncStatus } from "./bridge-family.js";
import { changeLatexFile, documentKindName, latexMain, validateLatexTree } from "./latex-model.js";
import { latexBody, latexVisualDocument, replaceLatexBody } from "./latex-visual-model.js";
import { sanitizeProjectWord } from "./word-editor.js";

const get = id => document.getElementById("bridge-" + id);
const labels = {
  unchanged: "In sync", source: "This version changed", target: "Linked version changed",
  both: "Both versions changed", unreviewed: "Awaiting comparison",
};

function words(html) {
  const fragment = document.createElement("template");
  fragment.innerHTML = html;
  for (const element of fragment.content.querySelectorAll("img")) element.replaceWith("[Image: " + (element.alt || "Untitled") + "]");
  for (const element of fragment.content.querySelectorAll("p,li,h1,h2,h3,h4,h5,h6,td,th,figcaption,math")) element.append("\n");
  return fragment.content.textContent.trim() + "\n";
}

function display(kind, draft) {
  switch (kind) {
    case "word": return words(draft.html);
    case "latex": return latexMain(draft.latex).data;
    default: return draft.markdown;
  }
}

function previewDraft(element, kind, draft) {
  element.replaceChildren();
  if (kind === "word") {
    const fragment = document.createElement("template");
    fragment.innerHTML = sanitizeProjectWord(draft.html);
    for (const link of fragment.content.querySelectorAll("a")) link.removeAttribute("href");
    element.append(fragment.content);
  } else {
    const pre = document.createElement("pre");
    pre.textContent = display(kind, draft);
    element.append(pre);
  }
}

function mergeLatex(oldTree, newTree, sourceFeatures) {
  const main = latexMain(oldTree);
  const body = latexBody(main.data);
  if (!body || latexVisualDocument(main, true).blocks.some(block => block.from >= body.from &&
      (block.kind === "opaque" || block.runs?.some(run => run.nativeOnly)))) {
    throw new Error("This LaTeX body contains source-only material. Save a separate copy or merge in Source.");
  }
  if (sourceFeatures.Cite) {
    throw new Error("The incoming citations need bibliography configuration. Save a separate copy or merge in Source.");
  }
  if (sourceFeatures.Image && !/\\(?:usepackage(?:\[[^\]]*\])?\{[^}]*\bgraphicx\b|includegraphics)\b/.test(main.data.slice(0, body.from))) {
    throw new Error("Check the target preamble for figure support. Save a separate copy or merge in Source.");
  }
  if (sourceFeatures.Table) {
    throw new Error("Generated tables may require different LaTeX packages. Save a separate copy or merge in Source.");
  }
  const data = replaceLatexBody(main.data, latexMain(newTree).data);
  const files = [...oldTree.files];
  for (const addition of newTree.files.filter(file => file.id !== newTree.main)) {
    const existing = files.find(file => file.path.toLowerCase() === addition.path.toLowerCase());
    if (existing && (existing.path !== addition.path || existing.data !== addition.data)) {
      throw new Error("An incoming resource has the same path as a different LaTeX file. Save a separate copy or merge in Source.");
    }
    if (!existing) files.push({ ...addition, id: crypto.randomUUID() });
  }
  return changeLatexFile(validateLatexTree({ ...oldTree, files, imported: true }), main.id, { data });
}

export function setupBridge({ storage, workspace, active, capture, durable, available, create, open, adopt, request, report }) {
  const panel = get("panel"), review = get("review"), kindButtons = [...get("formats").querySelectorAll("button")];
  let family = null, familyId, sequence = 0, key = "", pending = null, abort = null;

  function syncLabel(target) {
    return labels[syncStatus(family, active()?.id, target)];
  }

  function render() {
    const tab = active();
    get("switcher").hidden = !tab;
    const nextKey = JSON.stringify([tab?.id, tab?.revision, durable(), workspace.rows().map(row => [row.id, row.revision])]);
    if (key !== nextKey) {
      key = nextKey;
      void loadFamily(tab);
    }
    if (tab) get("current").textContent = documentKindName(tab.kind);
  }

  async function loadFamily(tab) {
    const token = ++sequence;
    if (familyId !== tab?.id) family = null;
    familyId = tab?.id;
    renderPanel();
    if (!tab || !durable()) return;
    try {
      const saved = await storage.familyFor(tab.id);
      if (token !== sequence) return;
      family = saved;
      renderPanel();
    } catch (error) {
      if (panel.open) report(error.message, true);
    }
  }

  function renderPanel() {
    const tab = active();
    get("name").textContent = family?.name || tab?.name || "Document family";
    for (const button of kindButtons) {
      const kind = button.dataset.kind;
      const member = family?.members.find(row => row.kind === kind);
      const selected = tab?.kind === kind;
      button.setAttribute("aria-current", selected ? "true" : "false");
      button.disabled = selected || (!member && !available());
      button.querySelector("small").textContent = selected ? "Current" : member ? syncLabel(member.id) : "Create linked version";
    }
    const chosen = get("target").value;
    get("target").replaceChildren(...(family?.members.filter(row => row.id !== tab?.id) || []).map(row =>
      new Option(documentKindName(row.kind), row.id)));
    if ([...get("target").options].some(option => option.value === chosen)) get("target").value = chosen;
    get("linked-actions").hidden = !get("target").options.length;
    get("detach").hidden = !family;
    get("legacy").hidden = !durable() || !tab || tab.kind === "latex" ||
      (tab.kind === "markdown" && !workspace.rows().some(row => row.kind === "word" && row.revision)) ||
      (tab.kind === "word" && !tab.draft?.sourceDocument) ||
      (tab.kind === "markdown" && family?.members.some(row => row.kind === "word")) || (tab.kind === "word" && family);
    get("persistence").hidden = durable();
  }

  function show() {
    if (!active()) return;
    void loadFamily(active());
    if (!panel.open) panel.showModal();
  }

  async function readTab(id) {
    const tab = workspace.get(id);
    if (tab?.draft) return { tab, wordOriginal: tab.wordOriginal, draft: tab === active() ? capture(tab.kind) : tab.draft,
      revision: tab.revision, generation: tab.generation };
    const value = await storage.resolve(id);
    if (!value) throw new Error("That linked version is unavailable.");
    return { draft: value.draft, wordOriginal: value.wordOriginal, revision: value.metadata.revision, missingAssets: value.missingAssets };
  }

  function drawDiff(before, after) {
    const output = get("diff");
    output.replaceChildren();
    if (before === after) { output.textContent = "No differences in this preview."; return; }
    const changes = diffLines(before, after, { timeout: 200, maxEditLength: 6000 });
    if (!changes) { output.textContent = "The document is large. Showing the proposed result."; return; }
    for (const { added, removed, value } of changes) {
      if (!added && !removed) continue;
      const part = document.createElement(added ? "ins" : "del");
      part.textContent = value;
      output.append(part);
    }
  }

  function showResult({ result, target, proposal, applyProblem, status }, mode, kind) {
    get("result").hidden = false;
    const finding = [
      ...(status ? [labels[status] + "."] : []), ...result.warnings,
      ...result.unsupported.map(row => "Source-only markup: " + row.excerpt),
      ...result.missingResources.map(path => "Resource: " + path),
      ...result.preservedNative.map(path => "Kept in LaTeX: " + path),
      ...(applyProblem ? [applyProblem] : []),
    ];
    get("findings").replaceChildren(...finding.map(message => {
      const item = document.createElement("li");
      item.textContent = message;
      return item;
    }));
    get("findings").hidden = !finding.length;
    previewDraft(get("preview"), kind, proposal);
    get("delta").hidden = !target;
    get("existing").hidden = !target;
    if (target) {
      drawDiff(display(kind, target.draft), display(kind, proposal));
      get("delta").open = true;
      previewDraft(get("existing-preview"), kind, target.draft);
    }
    get("approve").hidden = mode === "compare" || Boolean(applyProblem);
    get("approve").textContent = target ? "Apply reviewed update" : durable() ? "Create linked version" : "Create session copy";
    get("copy").hidden = !target;
    get("manual").hidden = !target;
    get("reverse").hidden = !target || mode !== "update";
    get("accept-baseline").hidden = !target || mode !== "compare" || status === "unchanged";
  }

  async function prepare(kind, mode = "create", sourceId = active()?.id, targetId = null) {
    const owner = active();
    if (!owner || !sourceId || !available()) return;
    panel.close();
    abort?.abort();
    const controller = new AbortController();
    abort = controller;
    pending = null;
    get("result").hidden = true;
    for (const id of ["approve", "copy", "manual", "reverse", "accept-baseline"]) get(id).hidden = true;
    get("review-title").textContent = (mode === "compare" ? "Compare with " : mode === "update" ? "Review update to " : "Convert to ") + documentKindName(kind);
    get("status").textContent = "Preparing preview…";
    if (!review.open) review.showModal();
    try {
      if (durable()) {
        for (const id of [sourceId, targetId].filter(Boolean)) {
          const tab = workspace.get(id);
          if (!await workspace.flush(tab)) throw tab.error || new Error("Save the document before continuing.");
        }
      }
      const [source, target, currentFamily] = await Promise.all([
        readTab(sourceId), targetId ? readTab(targetId) : null, storage.familyFor(sourceId),
      ]);
      if (source.tab?.missingAssets.length || source.missingAssets?.length || target?.tab?.missingAssets.length || target?.missingAssets?.length) {
        throw new Error("Restore missing saved images before reviewing this change.");
      }
      const sourceKind = source.tab?.kind ?? workspace.row(sourceId)?.kind;
      const publishing = Object.fromEntries(Object.entries(source.draft).filter(([key]) =>
        ["template", "tableStyle", "paper", "orientation", "header", "footer", "pageNumbers", "toc"].includes(key)));
      const body = sourceKind === "latex" ? { tree: source.draft.latex } : sourceKind === "word" ? { content: source.draft.html, layout: publishing }
        : { content: source.draft.markdown, images: source.draft.images };
      const response = await request("bridge/convert", { source: sourceKind, target: kind, ...body }, controller.signal);
      const result = await response.json();
      if (controller.signal.aborted || active() !== owner) return;
      if (result.adapterVersion !== adapterVersion || result.mappingVersion !== mappingVersion) throw new Error("Reopen MdFlow to use the current conversion tools.");
      const converted = { ...(kind === "word" && sourceKind === "markdown" ? publishing : {}),
        name: source.draft.name.slice(0, 142) + " (" + documentKindName(kind) + ")", ...result.converted };
      if (kind === "word") converted.html = sanitizeProjectWord(converted.html);
      if (kind === "latex") validateLatexTree(converted.latex);
      let proposal = target ? { ...target.draft, ...result.converted, name: target.draft.name } : converted;
      let applyProblem;
      if (target && kind === "word") {
        proposal.html = converted.html;
        if (target.wordOriginal?.design === "original" || target.tab?.verifiedWordDesign) {
          applyProblem = "This Word document uses its original package. Open it to merge text or save a separate copy.";
        } else if (/mdword-(?:page-break|callout|paragraph|shade|border|fill|color)/.test(target.draft.html)) {
          applyProblem = "This Word draft has local formatting or page breaks that require a manual merge. Save a separate copy or open Word to merge.";
        }
      }
      if (target && kind === "latex") {
        try { proposal.latex = mergeLatex(target.draft.latex, converted.latex, result.fidelity.sourceFeatures); }
        catch (error) { applyProblem = error.message; proposal.latex = converted.latex; }
      }
      const status = target && syncStatus(currentFamily, sourceId, targetId);
      get("status").textContent = mode === "compare" ? "Changes shown in " + documentKindName(kind) + " after converting the source."
        : status === "both" ? "Both versions changed. Choose a direction, keep a copy, or open the target to merge."
        : target ? "Applying saves a recovery version of the target first."
        : durable() ? "Review the result before creating the linked version." : "Remember draft is off. A session copy will be created.";
      pending = { owner, source, target, sourceId, targetId, sourceKind, kind, converted, proposal, result, status, mode, applyProblem };
      showResult(pending, mode, kind);
    } catch (error) {
      if (!controller.signal.aborted) get("status").textContent = error.message;
    }
  }

  async function save(independent) {
    if (!pending) return;
    const { owner, source, target, sourceId, targetId, kind, proposal, converted, mode, applyProblem } = pending;
    if (!independent && (mode === "compare" || applyProblem)) return;
    function guard() {
      if (active() !== owner || [source, target].some(item => item?.tab && item.tab.generation !== item.generation)) {
        throw new Error("A document changed during review. Start a new review.");
      }
    }
    const actions = [get("approve"), get("copy"), get("manual"), get("reverse")];
    actions.forEach(button => { button.disabled = true; });
    const close = get("review-close");
    close.disabled = true;
    try {
      guard();
      const draft = independent ? converted : proposal;
      if (durable()) {
        const record = await storage.bridgeReview({ id: sourceId, revision: source.revision },
          !independent && target ? { id: targetId, revision: target.revision } : null, kind, draft, { independent, guard });
        review.close();
        await adopt(record, draft);
      } else {
        if (target) throw new Error("Turn on Remember draft to update a linked version.");
        review.close();
        await create(kind, draft);
      }
      report(target && !independent ? "Linked version updated. The previous version is in History." :
        independent ? "Separate copy created." : durable() ? "Linked version created." : "Session copy created.");
    } catch (error) {
      get("status").textContent = error.message;
      if (!review.open) report(error.message, true);
    } finally {
      actions.forEach(button => { button.disabled = false; });
      close.disabled = false;
    }
  }

  async function verifyLegacy() {
    const tab = active();
    const note = get("legacy-note");
    note.textContent = "Checking saved conversion history…";
    try {
      if (!await workspace.flush(tab)) throw tab.error;
      const chosen = await storage.read(tab.id);
      if (!chosen) throw new Error("Save this document before linking.");
      const candidates = tab.kind === "markdown" ? workspace.rows().filter(row => row.kind === "word" && row.revision)
        : workspace.rows().filter(row => row.id === chosen.details.sourceDocument);
      const matches = [];
      const origin = candidates.length ? await storage.legacyOrigin(tab.kind === "markdown" ? tab.id : chosen.details.sourceDocument) : null;
      for (const candidate of candidates) {
        if (await storage.familyFor(candidate.id)) continue;
        const record = await storage.read(candidate.id);
        if (!record) continue;
        const markdown = tab.kind === "markdown" ? chosen : record;
        const word = tab.kind === "word" ? chosen : record;
        if (origin && word.details.sourceDocument === markdown.id && word.details.source === origin.hash) {
          matches.push({ candidate, markdown, word });
        }
      }
      note.replaceChildren();
      if (!matches.length) note.textContent = "No verifiable earlier conversion was found.";
      for (const { candidate, markdown, word } of matches) {
        const button = document.createElement("button");
        button.className = "button button-outline";
        button.textContent = "Link " + candidate.name;
        button.onclick = async () => {
          try {
            await storage.linkLegacy(markdown.id, word.id);
            note.textContent = "Linked. Compare to establish a baseline.";
            void loadFamily(tab);
          } catch (error) { note.textContent = error.message; }
        };
        note.append(button);
      }
    } catch (error) { note.textContent = error?.message || "The draft could not be saved."; }
  }

  async function openKind(kind) {
    const tab = active();
    if (!tab || tab.kind === kind) return;
    const currentFamily = await storage.familyFor(tab.id);
    if (active() !== tab) return;
    const member = currentFamily?.members.find(row => row.kind === kind);
    if (member) { panel.close(); await open(member.id); }
    else await prepare(kind);
  }

  get("switcher").onclick = show;
  get("close").onclick = () => panel.close();
  panel.addEventListener("close", () => {
    get("detach-confirm").hidden = true;
    get("legacy-note").replaceChildren();
  });
  get("legacy").onclick = () => void verifyLegacy();
  for (const button of kindButtons) button.onclick = () => void openKind(button.dataset.kind).catch(error => report(error.message, true));
  get("detach").onclick = () => { get("detach-confirm").hidden = false; get("detach-do").focus(); };
  get("detach-cancel").onclick = () => { get("detach-confirm").hidden = true; get("detach").focus(); };
  get("detach-do").onclick = async () => {
    const tab = active();
    try {
      if (!await workspace.flush(tab)) throw tab.error;
      await storage.detachRepresentation(tab.id, tab.revision);
      get("detach-confirm").hidden = true;
      void loadFamily(tab);
      report("Version detached from the family.");
    } catch (error) { report(error?.message || "The draft could not be saved.", true); }
  };
  function linked(mode, kind, reverse = false) {
    const member = family?.members.find(row => kind ? row.kind === kind : row.id === get("target").value);
    const tab = active();
    if (!member || !tab) { show(); return; }
    if (reverse) void prepare(tab.kind, mode, member.id, tab.id);
    else void prepare(member.kind, mode, tab.id, member.id);
  }
  get("compare").onclick = () => linked("compare");
  get("update").onclick = () => linked("update");
  get("review-close").onclick = () => review.close();
  review.addEventListener("cancel", event => { if (get("review-close").disabled) event.preventDefault(); });
  review.addEventListener("close", () => {
    if (!review.open) { abort?.abort(); pending = null; }
  });
  get("approve").onclick = () => void save(false);
  get("copy").onclick = () => void save(true);
  get("accept-baseline").onclick = async () => {
    if (!pending?.target || pending.mode !== "compare") return;
    const { owner, source, target, sourceId, targetId } = pending;
    const button = get("accept-baseline");
    button.disabled = true;
    try {
      await storage.acknowledgeFamily({ id: sourceId, revision: source.revision }, { id: targetId, revision: target.revision }, () => {
        if (active() !== owner || !review.open || [source, target].some(item => item.tab && item.tab.generation !== item.generation)) {
          throw new Error("A document changed. Compare the versions again.");
        }
      });
      review.close();
      void loadFamily(owner);
      report("Both versions marked as reviewed.");
    } catch (error) { get("status").textContent = error.message; }
    finally { button.disabled = false; }
  };
  get("reverse").onclick = () => {
    if (pending?.target) void prepare(pending.sourceKind, "update", pending.targetId, pending.sourceId);
  };
  get("manual").onclick = () => {
    const id = pending?.targetId;
    review.close();
    if (id) void open(id);
  };
  return { render, show, openKind, linked };
}
