import { EditorView } from "@codemirror/view";
import { isolateHistory } from "@codemirror/commands";
import { safeDiagnostic } from "./ai-review.js";
import { latexEditorState, findLatexSource } from "./latex-editor.js";
import { changeLatexFile, createLatexTree, encodeLatexBytes, isLatexText, latexLimit, latexMain,
  latexOutline, latexTextLimit, validateLatexTree } from "./latex-model.js";
import { decodeLatexBytes, setupLatexPDF } from "./latex-pdf.js";
import { latexStarter, latexTemplates } from "./latex-templates.js";
import { confirmWorkspace } from "./workspace-ui.js";
import { setupSplitPane } from "./split-pane.js";
import { setupLatexVisual } from "./latex-visual.js";

const get = id => document.getElementById("latex-" + id);
const engineKey = "mdflow:latex:tectonic";
const narrow = matchMedia("(max-width: 850px)");
const sourceMime = "application/zip";
const option = (label, value) => new Option(label, value);
const readSource = async file => new TextDecoder("utf-8", { fatal: true }).decode(await file.arrayBuffer());

function dialogChoice(dialog) {
  dialog.returnValue = "cancel";
  const decision = new Promise(resolve => dialog.addEventListener("close", () => resolve(dialog.returnValue), { once: true }));
  dialog.showModal();
  return decision;
}

export function setupLatexStudio({ request, report, mark, flush, persistent, scheduleSession, saveVersion, download, styleNonce, fileMode, openPreferences, ai }) {
  const viewer = setupLatexPDF();
  const name = get("name");
  const mount = get("editor");
  const visualMount = get("visual");
  const figure = get("figure");
  const fileTree = get("tree");
  const panel = get("files");
  const mainSelect = get("main");
  const frame = get("frame");
  const status = get("build-status");
  const enginePath = get("engine-path");
  const engineStatus = get("engine-status");
  const sourcePane = frame.querySelector(".latex-source-pane");
  const previewPane = frame.querySelector(".latex-preview-pane");
  let tab, editor, build, preparing = false, outlineTimer, engineAttempt, engine, engineChecked = false;
  let selectedEngine = "";
  try { selectedEngine = localStorage.getItem(engineKey) || ""; } catch { /* Session settings still work. */ }
  const webview = window.chrome?.webview;
  const viewButtons = [...frame.querySelectorAll("[data-latex-view]")];
  const exports = [...document.querySelectorAll("[data-latex-export]")];
  const divider = get("divider");
  const visual = setupLatexVisual(visualMount, {
    read: () => tab && currentFile() ? { file: currentFile(), tree: tab.draft.latex } : null,
    goToSource(offset) {
      const anchor = currentFile().data.slice(0, offset).replace(/\r\n/g, "\n").length;
      setView("edit");
      editor?.dispatch({ selection: { anchor }, effects: EditorView.scrollIntoView(anchor, { y: "center" }) });
      editor?.focus();
    },
    apply(changes) {
      if (!editor) throw new Error("Open the LaTeX source file first.");
      const raw = currentFile().data;
      const normalized = raw.replace(/\r\n/g, "\n");
      if (normalized !== editor.state.doc.toString()) throw new Error("The LaTeX source changed. Reopen the Visual edit.");
      const offset = index => raw.slice(0, index).replace(/\r\n/g, "\n").length;
      editor.dispatch({ changes: { ...changes, from: offset(changes.from), to: offset(changes.to) },
        annotations: isolateHistory.of("full"), userEvent: "input" });
    },
    report,
  });
  setupSplitPane({ grid: get("document-panes"), divider, widthProperty: "--latex-source-width",
    leadingName: "Source", trailingName: "PDF preview", minimumWidth: 220,
    onResize: () => editor?.requestMeasure(), onSave() {} });

  function capture() {
    return tab ? { ...tab.draft, name: name.value.trim() || tab.name, latex: tab.draft.latex } : null;
  }

  function savedFile(file) {
    return (tab.latex.edited.get(file.id) || 0) <= tab.savedGeneration;
  }

  function updateDirtyFiles() {
    if (!tab) return;
    for (const button of fileTree.querySelectorAll("[data-file-id]")) {
      const file = tab.draft.latex.files.find(item => item.id === button.dataset.fileId);
      if (file) button.toggleAttribute("data-dirty", !savedFile(file));
    }
  }

  function position() {
    if (!tab) return {};
    const selection = editor?.state.selection.main;
    return {
      mode: tab.latex.mode, latexFile: tab.latex.active, latexOutline: tab.latex.outline,
      anchor: selection?.anchor, head: selection?.head, sourceTop: Math.round(editor?.scrollDOM.scrollTop || 0),
    };
  }

  function updatePosition() {
    if (editor) {
      const point = editor.state.selection.main.head;
      const line = editor.state.doc.lineAt(point);
      get("position").textContent = "Line " + line.number + ", column " + (point - line.from + 1);
    } else get("position").textContent = "";
    scheduleSession();
  }

  function stashFile() {
    if (editor && tab) {
      tab.latex.editors.set(tab.latex.active, { state: editor.state, top: editor.scrollDOM.scrollTop });
      editor.destroy();
      editor = null;
    }
  }

  function setView(mode) {
    if (!tab) return;
    if (mode) tab.latex.mode = mode;
    const desired = tab.latex.mode;
    const view = narrow.matches && desired === "split" ? "edit" : desired;
    frame.dataset.view = view;
    sourcePane.hidden = view === "preview";
    previewPane.hidden = view === "edit" || view === "visual";
    renderVisualMode();
    divider.hidden = view !== "split";
    for (const button of viewButtons) {
      button.hidden = narrow.matches && button.dataset.latexView === "split";
      button.setAttribute("aria-pressed", String(button.dataset.latexView === view));
    }
    if (!narrow.matches) tab.latex.drawer = false;
    panel.hidden = narrow.matches ? !tab.latex.drawer : !tab.latex.files;
    get("files-toggle").setAttribute("aria-expanded", String(!panel.hidden));
    editor?.requestMeasure();
    scheduleSession();
  }

  function renderVisualMode() {
    const visualMode = frame.dataset.view === "visual";
    visualMount.hidden = !visualMode;
    mount.hidden = visualMode || !editor;
    figure.hidden = visualMode || Boolean(editor);
    get("find").disabled = visualMode || !editor;
    if (visualMode) visual.render();
  }

  function renderOutline() {
    const outline = get("outline");
    const open = tab?.latex.outline;
    outline.hidden = !open;
    get("outline-toggle").setAttribute("aria-expanded", String(Boolean(open)));
    if (!open) return;
    const entries = latexOutline(tab.draft.latex);
    const current = tab.latex.active;
    outline.replaceChildren(...entries.map(entry => {
      const link = document.createElement("button");
      link.type = "button";
      link.className = "button button-quiet latex-outline-item";
      link.dataset.level = entry.level;
      link.textContent = entry.title || "Untitled section";
      link.title = entry.path + ", line " + entry.line;
      link.toggleAttribute("data-current", entry.id === current);
      link.onclick = () => openFile(entry.id, entry.line);
      return link;
    }));
    if (!entries.length) outline.textContent = "No section commands found.";
  }

  function renderTree() {
    const tree = tab.draft.latex;
    const active = tab.latex.active;
    const previous = document.activeElement?.dataset.fileId;
    const folders = new Map([["", fileTree]]);
    const openFolders = tab.latex.folders;
    fileTree.replaceChildren();
    const sorted = [...tree.files].sort((a, b) => a.path.localeCompare(b.path, undefined, { numeric: true }));
    for (const file of sorted) {
      let prefix = "";
      let target = fileTree;
      const parts = file.path.split("/");
      for (const part of parts.slice(0, -1)) {
        prefix += part + "/";
        if (!folders.has(prefix)) {
          const details = document.createElement("details");
          const summary = document.createElement("summary");
          summary.textContent = part;
          summary.title = prefix;
          const key = prefix;
          details.open = openFolders.get(key) ?? true;
          details.ontoggle = () => openFolders.set(key, details.open);
          details.append(summary);
          target.append(details);
          folders.set(key, details);
        }
        target = folders.get(prefix);
      }
      const button = document.createElement("button");
      button.type = "button";
      button.className = "button button-quiet latex-file";
      button.dataset.fileId = file.id;
      const icon = /\.bib$/i.test(file.path) ? "list" : isLatexText(file.path) ? "code" : "image";
      button.innerHTML = '<svg class="icon" aria-hidden="true"><use href="#i-' + icon + '"/></svg>';
      const label = document.createElement("span");
      label.textContent = parts.at(-1);
      button.append(label);
      button.title = file.path;
      if (file.id === tree.main) {
        const flag = document.createElement("small");
        flag.textContent = "Main";
        button.append(flag);
      }
      if (file.id === active) button.setAttribute("aria-current", "true");
      button.onclick = () => openFile(file.id);
      target.append(button);
    }
    mainSelect.replaceChildren(...sorted.filter(file => /\.tex$/i.test(file.path)).map(file => option(file.path, file.id)));
    mainSelect.value = tree.main;
    updateDirtyFiles();
    if (previous) fileTree.querySelector('[data-file-id="' + CSS.escape(previous) + '"]')?.focus({ preventScroll: true });
  }

  function updateExport() {
    const last = tab?.latex.result;
    for (const button of exports) {
      button.hidden = !tab || button.dataset.latexExport === "synctex" && !last?.sync;
      const format = button.dataset.latexExport;
      button.disabled = fileMode && format === "source" || format !== "source" && !last;
      const label = button.firstElementChild;
      if (format === "pdf") label.textContent = isStale() ? "Previous PDF" : "Compiled PDF";
    }
  }

  function isStale() {
    const last = tab?.latex.result;
    return Boolean(last && (last.tree !== tab.draft.latex || tab.latex.failedSinceResult));
  }

  function renderBuild() {
    if (!tab) return;
    const state = tab.latex;
    const result = state.result;
    const running = build?.tab === tab;
    const warnings = state.diagnostics.filter(item => item.severity === "warning").length;
    const errors = state.diagnostics.filter(item => item.severity === "error").length;
    const short = running ? build.cancelled ? "Cancelling…" : "Compiling…" :
      build ? "Another LaTeX document is compiling" :
      state.failure || (result ? (warnings ? "Compiled with " + warnings + (warnings === 1 ? " warning" : " warnings") : "Compiled") :
        engine ? "Ready to compile" : fileMode ? "Open the Windows launcher to compile" : engineChecked ? "Compiler unavailable" : "Checking for Tectonic…");
    const version = result && (result.revision ? "revision " + result.revision : "session build");
    const time = result && new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit", second: "2-digit" }).format(result.at);
    status.textContent = result ? short + " · " + (isStale() ? "Preview out of date · " : "") + version + " · " + time : short;
    status.dataset.state = running ? "running" : state.failure ? "error" : result ? "success" : "idle";
    get("compile").disabled = Boolean(build) || fileMode;
    get("cancel").hidden = !running;
    get("cancel").disabled = Boolean(running && build.cancelled);
    get("download-packages").hidden = !state.needsPackages || running;
    get("engine-open").textContent = engine ? "Tectonic " + engine.version.split("+")[0] : "Set up LaTeX";
    get("engine-open").title = engine?.path || "Compiler settings";
    get("pdf-empty").hidden = Boolean(result);
    const missing = engineChecked && !engine;
    const problem = state.needsPackages ? "TeX resources needed" : state.cancelled ? "Build cancelled" : "Build failed";
    get("empty-title").textContent = running ? "Building PDF" : fileMode ? "PDF builds need the MdFlow service" :
      missing ? "Set up a compiler to create a PDF" : state.failure ? problem : "Your PDF preview";
    get("empty-detail").textContent = running ? (build.network
      ? "This build may fetch missing TeX resources. You can cancel while it runs."
      : "Tectonic is building the PDF with locally cached resources.") :
      fileMode ? "You can edit your source here. Open MdFlow from the launcher to compile it." :
      missing ? "You can edit and export your source now. Set up Tectonic to build the PDF on this device." :
      state.needsPackages ? "This build needs resources that aren’t cached on this device."
        : state.cancelled ? "Your source is ready for another build."
        : state.failure ? "Open Problems to find the error and jump to its source."
        : "Compile the main source file to see the result here.";
    const next = get("empty-action");
    next.hidden = fileMode || running || Boolean(build) || (!engine && !engineChecked);
    next.textContent = missing ? "Set up LaTeX" : state.needsPackages ? "Download resources and compile" :
      state.failure && !state.cancelled ? "Open problems" : "Compile PDF";
    next.onclick = missing ? openEngine : state.needsPackages ? () => void compile(true) :
      state.failure && !state.cancelled ? () => {
        state.problems = true;
        renderBuild();
        get("problems-toggle").focus();
      } : () => void compile();
    get("empty-locate").hidden = !missing || !webview || running;
    get("empty-edit").hidden = running || Boolean(result);
    get("problems-toggle").textContent = "Problems" + (errors || warnings ? " · " + (errors + warnings) : "");
    get("problems-toggle").setAttribute("aria-expanded", String(state.problems));
    get("build-output").hidden = !state.problems;
    get("show-problems").setAttribute("aria-pressed", String(!state.rawLog));
    get("show-log").setAttribute("aria-pressed", String(state.rawLog));
    get("log").hidden = !state.rawLog;
    get("diagnostics").hidden = state.rawLog;
    get("log").textContent = state.log || "Build output appears after compilation.";
    const list = get("diagnostics");
    const actionable = state.diagnostics.filter(problem => problem.severity !== "info");
    list.replaceChildren(...actionable.map(problem => {
      const row = document.createElement("li");
      const file = tab.draft.latex.files.find(item => item.path === problem.path);
      const text = (file ? file.path + (problem.line ? ":" + problem.line : "") + " · " : "") + problem.message;
      const label = document.createElement(file ? "button" : "span");
      if (file) {
        label.type = "button";
        label.className = "button button-quiet";
        label.onclick = () => openFile(file.id, problem.line || 1);
      }
      label.textContent = text;
      const severity = document.createElement("strong");
      severity.textContent = problem.severity === "error" ? "Error" : "Warning";
      row.dataset.severity = problem.severity;
      row.append(severity, label);
      const explain = document.createElement("button");
      explain.type = "button";
      explain.className = "button button-quiet";
      explain.textContent = "Explain with AI";
      explain.dataset.aiDiagnostic = "";
      explain.hidden = !ai.enabled();
      explain.onclick = () => ai.explain({ label: "LaTeX " + problem.severity + (problem.line ? " · line " + problem.line : ""),
        text: safeDiagnostic(problem.message) });
      row.append(explain);
      return row;
    }));
    if (!actionable.length) {
      const row = document.createElement("li");
      row.textContent = state.failure || (result ? "No problems reported." : "Diagnostics appear after compilation.");
      list.append(row);
    }
    updateExport();
  }

  function editTree(tree, edited) {
    if (!tab) return;
    tab.draft = { ...capture(), latex: tree };
    mark(tab, tab.draft.name);
    if (edited) tab.latex.edited.set(edited, tab.generation);
    updateDirtyFiles();
    if (tab.latex.result && !status.textContent.includes("Preview out of date")) renderBuild();
    clearTimeout(outlineTimer);
    if (tab.latex.outline) outlineTimer = setTimeout(renderOutline, 230);
    if (frame.dataset.view === "visual") queueMicrotask(() => visual.render());
  }

  function openFile(id, line, focus = true) {
    if (!tab) return;
    const file = tab.draft.latex.files.find(item => item.id === id);
    if (!file) return;
    if (focus && (narrow.matches || frame.dataset.view === "preview")) {
      tab.latex.drawer = false;
      setView(frame.dataset.view === "visual" ? "visual" : "edit");
    }
    if (tab.latex.active !== id || !editor) {
      stashFile();
      tab.latex.active = id;
      get("active-path").textContent = file.path;
      get("active-path").title = file.path;
      get("delete-file").disabled = id === tab.draft.latex.main;
      const isText = isLatexText(file.path);
      get("find").disabled = !isText;
      mount.hidden = !isText;
      figure.hidden = isText;
      figure.replaceChildren();
      if (isText) {
        const owner = tab;
        const saved = tab.latex.editors.get(id);
        const state = saved?.state || latexEditorState({
          text: file.data, tree: () => owner.draft.latex,
          path: () => owner.draft.latex.files.find(item => item.id === id)?.path || file.path,
          onChange(text, previous) {
            const raw = owner.draft.latex.files.find(item => item.id === id)?.data;
            if (raw?.includes("\r\n") && !/(^|[^\r])\n/.test(raw)) text = text.replace(/\n/g, "\r\n");
            if (new TextEncoder().encode(text).length > latexTextLimit || text.includes("\0")) {
              const instance = editor;
              queueMicrotask(() => { if (editor === instance) editor.setState(previous); });
              report("Use UTF-8 source files up to 2 MB each.", true);
              return;
            }
            try { editTree(changeLatexFile(owner.draft.latex, id, { data: text }), id); }
            catch (error) {
              const instance = editor;
              queueMicrotask(() => { if (editor === instance) editor.setState(previous); });
              report(error.message, true);
            }
          },
          onPosition: updatePosition, compile: () => void compile(), styleNonce,
        });
        editor = new EditorView({ parent: mount, state });
        if (saved) editor.scrollDOM.scrollTop = saved.top;
        else if (tab.latex.session?.latexFile === id) {
          const { anchor, head, sourceTop } = tab.latex.session;
          if (anchor != null && head != null) editor.dispatch({ selection: { anchor: Math.min(anchor, state.doc.length),
            head: Math.min(head, state.doc.length) } });
          editor.scrollDOM.scrollTop = sourceTop || 0;
          tab.latex.session = null;
        }
      } else {
        const title = document.createElement("strong");
        title.textContent = /\.pdf$/i.test(file.path) ? "PDF figure" : "Image figure";
        figure.append(title);
        if (!/\.pdf$/i.test(file.path)) {
          const image = document.createElement("img");
          image.alt = file.path;
          image.src = "data:image/" + (/\.png$/i.test(file.path) ? "png" : "jpeg") + ";base64," + file.data;
          figure.append(image);
        }
        const button = document.createElement("button");
        button.className = "button button-outline";
        button.textContent = "Download figure";
        button.onclick = () => downloadFile(file);
        figure.append(button);
      }
      renderTree();
      renderOutline();
    }
    if (line && editor) {
      const target = editor.state.doc.line(Math.max(1, Math.min(editor.state.doc.lines, line))).from;
      editor.dispatch({ selection: { anchor: target }, effects: EditorView.scrollIntoView(target, { y: "center" }) });
    }
    renderVisualMode();
    if (focus) (frame.dataset.view === "visual" ? visualMount : editor || get("active-path")).focus();
    updatePosition();
  }

  function attach(next, restore = false) {
    detach();
    tab = next;
    const session = next.sessionView;
    if (!next.latex || restore) {
      next.latex = {
        mode: session?.mode || "split", outline: session?.latexOutline || false, files: true, drawer: false,
        active: session?.latexFile || next.draft.latex.main, editors: new Map(), folders: new Map(), edited: new Map(),
        diagnostics: [], session,
      };
    }
    name.value = next.draft.name;
    setView();
    const first = next.draft.latex.files.find(file => file.id === next.latex.active) || latexMain(next.draft.latex);
    openFile(first.id, null, false);
    renderBuild();
    void viewer.show(next.latex.result?.pdf, next.latex.pdfView);
    if (!engineChecked && !engineAttempt && !fileMode) void testEngine(selectedEngine);
  }

  function detach() {
    visual.clear();
    if (!tab) return;
    clearTimeout(outlineTimer);
    stashFile();
    tab.latex.pdfView = viewer.position();
    tab = null;
    void viewer.show(null);
    updateExport();
  }

  async function testEngine(path, save = false) {
    const attempt = Symbol();
    engineAttempt = attempt;
    engineStatus.textContent = "Testing Tectonic…";
    get("engine-note").textContent = "";
    get("engine-test").disabled = true;
    get("engine-detect").disabled = true;
    try {
      const response = await request("latex/engine", { engine: path || null });
      const tested = await response.json();
      if (engineAttempt !== attempt) return null;
      engine = tested;
      if (save) {
        selectedEngine = path;
        enginePath.value = path;
        try { localStorage.setItem(engineKey, selectedEngine); } catch { /* Use it for this session. */ }
      }
      engineStatus.textContent = "Tectonic " + tested.version + " passed the engine test";
      get("engine-detected").textContent = tested.path;
      get("engine-note").textContent = "Compile a document to check which TeX resources are available offline.";
    } catch (error) {
      if (engineAttempt !== attempt) return null;
      if (path === selectedEngine) engine = null;
      engineStatus.textContent = /required compile options|0\.17\.0/.test(error.message) ? "Incompatible compiler" :
        error.message.includes("unavailable") ? "Compiler not found" : "Compiler test failed";
      get("engine-detected").textContent = engine ? "Current compiler: " + engine.path : "";
      get("engine-note").textContent = error.message;
    } finally {
      if (engineAttempt === attempt) {
        engineAttempt = null;
        engineChecked = true;
        get("engine-test").disabled = false;
        get("engine-detect").disabled = false;
        renderBuild();
      }
    }
    return engine;
  }

  function openEngine() {
    openPreferences("latex");
  }

  async function compile(allowPackages = false, integration = null) {
    const owner = tab;
    if (!owner || build || preparing || fileMode) return;
    preparing = true;
    try {
      return await prepareCompile(owner, allowPackages, integration);
    } finally {
      preparing = false;
    }
  }

  async function prepareCompile(owner, allowPackages, integration) {
    if (!engine && !await testEngine(selectedEngine)) { if (!integration && tab === owner) openEngine(); return "unavailable"; }
    integration?.guard();
    if (tab !== owner || build) return;
    const tree = owner.draft.latex;
    if (tree.imported || allowPackages) {
      const decision = await confirmWorkspace({
        title: allowPackages ? "Download TeX resources for this build?" : "Compile imported LaTeX?",
        text: (allowPackages ? "Tectonic can download missing TeX support resources for this build. A first download can take a few minutes. " : "") +
          (tree.imported ? "Compile only source you trust. Tectonic disables known insecure features and runs with your account’s permissions." : ""),
        apply: allowPackages ? "Download and compile" : "Trust and compile",
      });
      if (decision !== "apply") return "denied";
      if (tab !== owner || owner.draft.latex !== tree || build) return "conflict";
    }
    integration?.guard();
    const job = { id: crypto.randomUUID(), tab: owner, cancelled: false, started: false, network: allowPackages };
    build = job;
    owner.latex.failure = "";
    owner.latex.cancelled = false;
    owner.latex.needsPackages = false;
    renderBuild();
    const remembered = persistent();
    const generation = owner.generation;
    const abort = () => { if (build === job) void cancel(); };
    integration?.signal.addEventListener("abort", abort, { once: true });
    try {
      if (remembered && !await flush(owner)) throw new Error(owner.error?.message || "Wait for the current source changes to save, then compile again.");
      if (owner.generation !== generation || owner.draft.latex !== tree || remembered !== persistent()) {
        throw new Error("The source changed while saving. Compile again to build the latest revision.");
      }
      if (job.cancelled) throw new Error("Compilation cancelled.");
      integration?.guard();
      const revision = remembered ? owner.revision : 0;
      job.started = true;
      const response = await request("latex/compile", { job: job.id, tree, confirmed: tree.imported, allowPackages, engine: engine.path });
      const result = await response.json();
      if (job.cancelled) throw new Error("Compilation cancelled.");
      owner.latex.diagnostics = result.diagnostics || [];
      owner.latex.log = result.log || "";
      owner.latex.needsPackages = result.needsPackages === true;
      if (!result.pdf) throw new Error(result.message || "Compilation failed.");
      const pdf = decodeLatexBytes(result.pdf);
      const sync = result.synctex && decodeLatexBytes(result.synctex);
      owner.latex.result = { pdf, sync, tree, revision, at: new Date() };
      owner.latex.failedSinceResult = false;
      if (tab === owner) {
        if (narrow.matches && frame.dataset.view === "edit" && generation === owner.generation) setView("preview");
        void viewer.show(pdf, viewer.position());
      }
      return owner.generation === generation ? "completed" : "conflict";
    } catch (error) {
      owner.latex.failure = error.message;
      owner.latex.cancelled = job.cancelled || Boolean(integration?.signal.aborted);
      owner.latex.failedSinceResult = true;
      owner.latex.problems = true;
      owner.latex.rawLog = false;
      return job.cancelled || integration?.signal.aborted ? "cancelled" : "failed";
    } finally {
      integration?.signal.removeEventListener("abort", abort);
      build = null;
      renderBuild();
    }
  }

  async function cancel() {
    if (!build) return;
    build.cancelled = true;
    renderBuild();
    if (build.started) {
      try { await request("latex/cancel", { job: build.id }); }
      catch (error) { report(error.message, true); }
    }
  }

  function editPath(file) {
    const dialog = get("path-dialog");
    const input = get("path");
    const error = get("path-error");
    const submit = get("path-submit");
    const owner = tab;
    get("path-title").textContent = file ? "Rename or move file" : "New source file";
    get("path-help").textContent = file ? "Update any LaTeX references to the old path after moving this file." :
      "Use folders in the path, for example chapters/introduction.tex.";
    input.value = file?.path || "";
    error.textContent = "";
    get("path-form").onsubmit = async event => {
      event.preventDefault();
      if (submit.disabled || tab !== owner) return;
      submit.disabled = true;
      try {
        const path = input.value.trim();
        if (!file && !isLatexText(path)) throw new Error("Choose a supported source extension, such as .tex or .bib.");
        if (file && isLatexText(file.path) !== isLatexText(path)) throw new Error("Keep the same source or figure type.");
        const before = owner.draft.latex;
        const next = changeLatexFile(before, file?.id, file ? { path } : { path, data: "" });
        if (file && file.path !== path && !await saveVersion("Before moving " + file.path)) return;
        if (owner.draft.latex !== before || tab !== owner || !dialog.open) throw new Error("The source changed. Try again.");
        editTree(next, file?.id || next.files.at(-1).id);
        stashFile();
        owner.latex.active = null;
        dialog.close();
        openFile(file?.id || next.files.at(-1).id);
      } catch (reason) { error.textContent = reason.message; }
      finally { submit.disabled = false; }
    };
    dialog.showModal();
    input.select();
  }

  function currentFile() {
    return tab?.draft.latex.files.find(file => file.id === tab.latex.active);
  }

  function downloadFile(file) {
    if (file) download(new Blob([isLatexText(file.path) ? file.data : decodeLatexBytes(file.data)]), file.path.split("/").at(-1));
  }

  async function deleteFile() {
    const owner = tab;
    const file = currentFile();
    if (!file || owner.draft.latex.main === file.id) return;
    const decision = await confirmWorkspace({
      title: "Delete " + file.path.split("/").at(-1) + "?",
      text: "Any source that refers to this path may need updating. A recovery version will keep a copy of the current project.",
      apply: "Delete file",
      async handle() {
        if (tab !== owner || !await saveVersion("Before deleting " + file.path)) throw new Error("The recovery version could not be saved.");
        const tree = changeLatexFile(owner.draft.latex, file.id, null);
        stashFile();
        owner.latex.editors.delete(file.id);
        owner.latex.edited.delete(file.id);
        editTree(tree);
        owner.latex.active = null;
      },
    });
    if (decision === "apply" && tab === owner) openFile(owner.draft.latex.main);
  }

  async function addFiles(files) {
    const owner = tab;
    if (!owner || !files.length) return;
    if (files.length > 256) throw new Error("Choose up to 256 project files.");
    const added = [];
    let size = 0;
    for (const file of files) {
      const text = isLatexText(file.name);
      size += file.size;
      if (size > latexLimit || file.size > (text ? latexTextLimit : 16 * 1024 * 1024)) throw new Error("These files exceed the LaTeX project size limit.");
      const path = /\.(?:png|jpe?g|pdf)$/i.test(file.name) ? "figures/" + file.name : file.name;
      const data = text ? await readSource(file) : encodeLatexBytes(new Uint8Array(await file.arrayBuffer()));
      added.push({ id: crypto.randomUUID(), path, data });
    }
    if (tab !== owner) throw new Error("Reopen the LaTeX document to attach these files.");
    const tree = owner.draft.latex;
    editTree(validateLatexTree({ ...tree, imported: true, files: [...tree.files, ...added] }));
    for (const file of added) owner.latex.edited.set(file.id, owner.generation);
    openFile(added[0].id);
  }

  async function importFile(file) {
    const name = file.name.replace(/\.(?:zip|tex)$/i, "");
    if (/\.tex$/i.test(file.name)) {
      if (file.size > latexTextLimit) throw new Error("Choose a UTF-8 TeX file up to 2 MB.");
      return { name, latex: createLatexTree([{ path: file.name, data: await readSource(file) }], file.name, true) };
    }
    if (file.size > latexLimit) throw new Error("Choose a LaTeX source ZIP up to 24 MB.");
    const response = await request("latex/import", file, undefined, sourceMime);
    const tree = validateLatexTree(await response.json());
    const selector = get("import-main");
    selector.replaceChildren(...tree.files.filter(item => /\.tex$/i.test(item.path)).map(item => option(item.path, item.id)));
    selector.value = tree.main;
    get("import-detail").textContent = tree.files.length + " files will open in a new LaTeX document.";
    if (await dialogChoice(get("import-dialog")) !== "import") return null;
    return { name, latex: validateLatexTree({ ...tree, main: selector.value }) };
  }

  async function createDraft() {
    const dialog = get("create-dialog");
    const starter = get("starter");
    const title = get("create-name");
    title.value = "";
    starter.value = "article";
    if (await dialogChoice(dialog) !== "create") return null;
    const draft = latexStarter(starter.value);
    return { ...draft, name: title.value.trim() || draft.name };
  }

  async function exportFile(format, filename) {
    const owner = tab;
    if (!owner) return;
    if (format === "source") {
      const response = await request("latex/export", { tree: owner.draft.latex });
      download(await response.blob(), filename("zip"));
    } else if (format === "pdf" && owner.latex.result) {
      download(new Blob([owner.latex.result.pdf], { type: "application/pdf" }), filename("pdf", isStale() ? " - previous build" : ""));
    } else if (format === "synctex" && owner.latex.result?.sync) {
      download(new Blob([owner.latex.result.sync], { type: "application/gzip" }), filename("synctex.gz", isStale() ? " - previous build" : ""));
    }
  }

  name.oninput = () => { if (tab) { tab.draft = capture(); mark(tab, tab.draft.name); } };
  name.onblur = () => { if (tab) name.value = capture().name; };
  for (const button of viewButtons) button.onclick = () => setView(button.dataset.latexView);
  narrow.addEventListener("change", () => setView());
  get("files-toggle").onclick = () => {
    if (!tab) return;
    if (narrow.matches) tab.latex.drawer = !tab.latex.drawer;
    else tab.latex.files = !tab.latex.files;
    setView();
    if (narrow.matches && !panel.hidden) get("files-close").focus();
  };
  get("files-close").onclick = () => { get("files-toggle").click(); get("files-toggle").focus(); };
  panel.addEventListener("keydown", event => {
    if (event.key === "Escape" && narrow.matches && !panel.hidden) { event.stopPropagation(); get("files-close").click(); }
  });
  get("outline-toggle").onclick = () => { tab.latex.outline = !tab.latex.outline; renderOutline(); scheduleSession(); };
  get("find").onclick = () => { if (editor) findLatexSource(editor); };
  get("compile").onclick = () => void compile();
  get("cancel").onclick = () => void cancel();
  get("download-packages").onclick = () => void compile(true);
  get("problems-toggle").onclick = () => { tab.latex.problems = !tab.latex.problems; renderBuild(); };
  get("show-problems").onclick = () => { tab.latex.rawLog = false; renderBuild(); };
  get("show-log").onclick = () => { tab.latex.rawLog = true; renderBuild(); };
  get("engine-open").onclick = get("engine-more").onclick = openEngine;
  enginePath.value = selectedEngine;
  get("engine-test").disabled = get("engine-detect").disabled = fileMode;
  if (fileMode) engineStatus.textContent = "Open MdFlow from the launcher to test a compiler";
  document.getElementById("settings-dialog").addEventListener("preferences-category", event => {
    if (event.detail === "latex" && !engineChecked && !engineAttempt && !fileMode) void testEngine(selectedEngine);
  });
  get("engine-test").onclick = () => void testEngine(enginePath.value.trim(), true);
  get("engine-detect").onclick = () => void testEngine("", true);
  get("engine-browse").hidden = !webview;
  get("engine-browse").onclick = () => webview?.postMessage({ type: "pick-tectonic" });
  get("empty-locate").onclick = () => { openEngine(); get("engine-browse").click(); };
  get("empty-edit").onclick = () => { setView("edit"); editor?.focus(); };
  webview?.addEventListener("message", event => {
    if (event.data?.type === "picked-tectonic" && document.getElementById("settings-dialog").open &&
        !document.getElementById("preferences-latex").hidden && typeof event.data.path === "string") {
      enginePath.value = event.data.path;
      void testEngine(event.data.path, true);
    }
  });
  get("new-file").onclick = () => { get("add").open = false; editPath(); };
  get("attach").onclick = () => { get("add").open = false; get("attachments").click(); };
  get("attachments").onchange = event => {
    const files = [...event.target.files];
    event.target.value = "";
    void addFiles(files).catch(error => report(error.message, true));
  };
  mainSelect.onchange = () => {
    const tree = tab.draft.latex;
    if (tree.main === mainSelect.value) return;
    editTree(validateLatexTree({ ...tree, main: mainSelect.value }), mainSelect.value);
    get("delete-file").disabled = currentFile()?.id === mainSelect.value;
    renderTree();
  };
  get("rename-file").onclick = () => { get("file-menu").open = false; editPath(currentFile()); };
  get("download-file").onclick = () => { get("file-menu").open = false; downloadFile(currentFile()); };
  get("delete-file").onclick = () => { get("file-menu").open = false; void deleteFile(); };
  get("checkpoint").onclick = async () => {
    if (await saveVersion("LaTeX recovery version")) report("Recovery version saved.");
  };
  get("starter").replaceChildren(...Object.entries(latexTemplates).map(([key, value]) => option(value.name, key)));
  function aiSelection(range) {
    if (!editor) return null;
    const owner = editor;
    const { doc, selection } = editor.state;
    const { from, to } = range || selection.main;
    if (from < 0 || to > doc.length || from > to) return null;
    const file = currentFile();
    const line = doc.lineAt(from);
    const before = doc.sliceString(0, line.from).replace(/(^|[^\\])%[^\n]*/gmu, "$1");
    const stack = [];
    let balanced = true;
    for (const [, command, environment] of before.matchAll(/\\(begin|end)\{([^{}]+)\}/gu)) {
      if (command === "begin") stack.push(environment);
      else if (stack.pop() !== environment) { balanced = false; break; }
    }
    const plainBody = balanced && stack[0] === "document" && stack.every(environment =>
      /^(?:document|enumerate|itemize|quote|quotation|abstract)$/u.test(environment));
    const level = (opening, closing) => before.split(opening).length === before.split(closing).length;
    const centered = level("\\[", "\\]") && level("\\(", "\\)") && level("{", "}") &&
      (before.match(/(?<!\\)\$/gu)?.length || 0) % 2 === 0 &&
      (before.match(/(?<!\\)\$\$/gu)?.length || 0) % 2 === 0;
    const insertSafe = plainBody && centered && from === to && !line.text.trim();
    const plain = to <= line.to && !/[\\{}$%&#_^~]/u.test(line.text);
    const safe = insertSafe || (plainBody && centered && plain && from !== to);
    return { from, to, original: doc.sliceString(from, to), label: file.path, fileId: file.id,
      safe, insertSafe, valid: () => editor === owner && owner.state.doc === doc, apply(text) {
        if (editor !== owner || owner.state.doc !== doc || !safe) throw new Error("The LaTeX source range has changed.");
        owner.dispatch({ changes: { from, to, insert: text }, annotations: isolateHistory.of("full") });
      } };
  }

  return { attach, detach, capture, createDraft, importFile, exportFile, compile, position, updateDirtyFiles, openFile,
    integrationPDF(revision) {
      const result = tab?.latex.result;
      return result && !isStale() && result.revision === revision ? result.pdf : null;
    },
    aiSelection, aiFile: () => editor ? { label: currentFile().path, text: editor.state.doc.toString() } : null,
    building: id => Boolean(build && (!id || build.tab.id === id)), focus() {
      if (tab && frame.dataset.view === "preview") setView("edit");
      (frame.dataset.view === "visual" ? visualMount : editor || get("files-toggle")).focus();
    } };
}
