import { minimalSetup } from "codemirror";
import { isolateHistory } from "@codemirror/commands";
import { markdown } from "@codemirror/lang-markdown";
import { ensureSyntaxTree, HighlightStyle, syntaxHighlighting } from "@codemirror/language";
import { openSearchPanel, search, searchKeymap } from "@codemirror/search";
import { Compartment, EditorState, Prec } from "@codemirror/state";
import { EditorView, highlightActiveLine, highlightActiveLineGutter, keymap, lineNumbers } from "@codemirror/view";
import { tags } from "@lezer/highlight";
import { createWordEditor, sanitizeProjectWord } from "./word-editor.js";
import { loadDrafts } from "./draft-storage.js";
import { createDocumentStorage, workspaceIds } from "./document-storage.js";
import { createWorkspaceDocuments } from "./workspace-documents.js";
import { confirmWorkspace, setupCommands, setupWorkspaceUI } from "./workspace-ui.js";
import { readLocalImage } from "./local-images.js";
import { clipboardPictures, insertPictureReferences } from "./clipboard-images.js";
import { preferRichClipboard, renderClipboardMarkdown, sanitizeClipboard } from "./smart-paste.js";
import { setupConverter } from "./file-converter.js";
import { diffLines } from "diff";
import { setupRecovery } from "./recovery.js";
import { setupMarkdownTools, cleanAIFraming, cleanMarkdown } from "./markdown-tools.js";
import { setupPageView } from "./page-view.js";
import { setupTemplates } from "./templates.js";
import { setupProjects } from "./projects-ui.js";
import { presetSettings } from "./project-model.js";
import { createMarkdownSearch } from "./markdown-search.js";
import { setupUpdates } from "./updates.js";
import { setupSplitPane } from "./split-pane.js";
import { chooseMarkdownView, effectiveMarkdownView, markdownViews, restoreMarkdownView } from "./markdown-view.js";
import { setupInspector } from "./inspector.js";
import { diagnosticMessages, equationMessage, readDiagnostics } from "./conversion-diagnostics.js";
import { createLatexTree, documentKindName, isLatexText, latexMain } from "./latex-model.js";
import { setupLatexStudio } from "./latex-studio.js";
import { setupAIStudio } from "./ai-studio.js";

const get = (id) => document.getElementById(id);
const startUpdates = setupUpdates({ request, readStorage, downloadFile,
  prepareDrafts: prepareUpdateDrafts, releaseDrafts: releaseUpdateDrafts });
const source = get("source");
const editorMount = get("editor");
const sourceName = get("source-name");
const stats = get("stats");
const openFile = get("open-file");
const fileInput = get("file");
const clear = get("clear");
const download = get("download");
const downloadLabel = download.querySelector("span");
const downloadMenu = get("download-menu");
const documentMore = get("document-more");
const exportButtons = Array.from(downloadMenu.querySelectorAll("[data-export]"));
const pdfDialog = get("pdf-dialog");
const imageDialog = get("image-dialog");
const outputName = get("output-name");
const wordTemplate = get("word-template");
const markdownTableStyle = get("markdown-table-style");
const markdownWorkspace = get("markdown-workspace");
const wordWorkspace = get("word-workspace");
const converterWorkspace = get("converter-workspace");
const switchWord = get("switch-word");
const richTemplate = get("rich-template");
const wordTableStyle = get("word-table-style");
const wordName = get("word-name");
const preview = get("document");
const previewPane = get("preview-pane");
const previewScroll = get("preview-scroll");
const previewState = get("preview-state");
const outline = get("outline");
const outlineList = get("outline-list");
const outlineToggle = get("outline-toggle");
const notice = get("launch-notice");
const retry = get("retry");
const settings = get("settings-dialog");
const settingStatus = get("settings-status");
const themeInput = get("app-theme");
const solidSurfaces = get("solid-surfaces");
const fontInput = get("editor-font");
const sizeInput = get("editor-size");
const wrapInput = get("editor-wrap");
const linesInput = get("editor-lines");
const rememberInput = get("remember-draft");
const viewControls = markdownViews.map(mode => get(`${mode}-tab`));
const markdownSplit = get("markdown-split");
const markdownDivider = get("markdown-divider");

const fileMode = location.protocol === "file:";
const narrowScreen = matchMedia("(max-width: 700px)");
const systemDark = matchMedia("(prefers-color-scheme: dark)");
const example = get("example").content.textContent;
const styleNonce = document.currentScript?.nonce || "";
const limit = 2 * 1024 * 1024;
const wordLimit = 10 * 1024 * 1024;
const wordMime = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
const encoder = new TextEncoder();
const wordPattern = /[\p{L}\p{N}]+(?:[’'-][\p{L}\p{N}]+)*/gu;
const fileExtension = /\.(?:md|markdown|mdown|mkd|txt)$/i;
const stateLabels = { pending: "Updating", empty: "Empty", ready: "Live", error: "Unavailable" };
const preferenceKey = "markdown-to-word:v2:preferences";
const draftKey = "markdown-to-word:v2:draft";
const wordDraftKey = "markdown-to-word:v3:word-draft";
const forgetKey = "markdown-to-word:v4:forget-drafts";
const wrapping = new Compartment();
const gutter = new Compartment();
const preferences = readStorage(preferenceKey);
const recovered = preferences.remember === true ? readStorage(draftKey) : {};
const recoveredWord = preferences.remember === true ? readStorage(wordDraftKey) : {};

let fixedName = typeof recovered.name === "string";
let markdownIsStarter = typeof recovered.markdown !== "string";
let markdownShare = preferences.markdownShare;
let busy = false;
let connectionLost = false;
let canConvert = false;
let previewTimer;
let previewRequest;
let canSaveDraft = false;
let preferenceWrites = Promise.resolve();
let pendingPreferences = 0;
let markdownView = restoreMarkdownView();
let markdownScroll = { sourceTop: 0, sourceLeft: 0, previewTop: 0 };
let pendingSourceScroll = false;
let markdownScrollSnapshot = null;
let importSequence = 0;
let renderedText = null;
let editingWord = false;
let activeWorkspace = "library";
let activeTab = null;
let tabTransition = 0;
let mountingDocument = false;
let libraryView = "all";
let libraryProject = null;
let markdownPublishing = {};
let unavailableTemplate = null;
let librarySort = "edited";
let sessionTimer;
let sessionWrites = Promise.resolve();
let libraryRequest;
const lastOpened = { markdown: null, word: null, latex: null };
let wordDirty = false;
let wordImported = false;
let wordDiagnostics = {};
let wordSource = null;
let wordSourceDocument = null;
let handoffPending = false;
let importedName = "";
let wordLoading = false;
let wordLoadingSequence;
let markdownImages = Object.create(null);
let imageReference = null;
let pdfAvailable = true;
let wordConversionAvailable = false;
let imagePending = false;
let imageDialogVersion = 0;
let updateFrozen = false;
const pendingClipboardImages = new Set();
const formatExtensions = { docx: "docx", pdf: "pdf", html: "html", markdown: "md", text: "txt", "markdown-zip": "zip" };
const layoutBranding = { header: "word-header", footer: "word-footer", pageNumbers: "word-page-numbers" };
let wordBrandingDefaults = {};

const editorTheme = EditorView.theme({
  "&": { height: "100%", fontSize: "var(--editor-size)", backgroundColor: "var(--surface)", color: "var(--ink)" },
  "&.cm-focused": { outline: "2px solid var(--focus)", outlineOffset: "-2px" },
  ".cm-scroller": { fontFamily: "var(--editor-font)", lineHeight: "1.6" },
  ".cm-content": { paddingBlock: "17px", caretColor: "var(--ink)" },
  ".cm-line": { paddingInline: "16px" },
  ".cm-gutters": { backgroundColor: "var(--inset)", color: "var(--muted)", borderColor: "var(--hairline)" },
  ".cm-lineNumbers .cm-gutterElement": { minWidth: "34px", paddingInline: "7px 9px" },
  ".cm-activeLine, .cm-activeLineGutter": { backgroundColor: "var(--tint)" },
  "&.cm-focused .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection": { background: "var(--selection)" },
  ".cm-cursor, .cm-dropCursor": { borderLeftColor: "var(--ink)" },
  ".cm-panels": { backgroundColor: "var(--inset)", color: "var(--ink)", borderColor: "var(--hairline)" },
  ".cm-searchMatch, .cm-searchMatch.cm-searchMatch-selected": { color: "#332511", backgroundColor: "#f0cc7b" },
});
const markdownColors = HighlightStyle.define([
  { tag: tags.heading, color: "var(--syntax-accent)", fontWeight: "700" },
  { tag: tags.strong, fontWeight: "700" },
  { tag: tags.emphasis, fontStyle: "italic" },
  { tag: tags.strikethrough, textDecoration: "line-through" },
  { tag: [tags.link, tags.url], color: "var(--syntax-link)" },
  { tag: [tags.monospace, tags.processingInstruction], color: "var(--syntax-code)" },
  { tag: [tags.quote, tags.comment], color: "var(--muted)" },
]);

const markdownExtensions = [
    minimalSetup,
    markdown(),
    syntaxHighlighting(markdownColors),
    editorTheme,
    highlightActiveLine(),
    highlightActiveLineGutter(),
    keymap.of(searchKeymap),
    search({ createPanel: createMarkdownSearch }),
    EditorState.allowMultipleSelections.of(true),
    EditorView.cspNonce.of(styleNonce),
    EditorView.contentAttributes.of({ "aria-label": "Markdown", spellcheck: "false", autocapitalize: "off" }),
    wrapping.of(EditorView.lineWrapping),
    gutter.of(lineNumbers()),
    Prec.highest(EditorView.domEventHandlers({ paste: pasteMarkdownPictures })),
    Prec.highest(keymap.of([
      { key: "Mod-b", run: () => applyFormatting("bold") },
      { key: "Mod-i", run: () => applyFormatting("italic") },
      { key: "Mod-Shift-k", run: () => { markdownTools.format("code"); return true; } },
    ])),
    EditorView.updateListener.of((update) => {
      if (update.selectionSet && !mountingDocument) scheduleSession();
      if (update.docChanged && !mountingDocument) {
        markdownIsStarter = false;
        announce("");
        updateEditor();
        scheduleDraft();
      }
    }),
];
const editor = new EditorView({
  doc: "",
  parent: editorMount,
  extensions: markdownExtensions,
});
const word = createWordEditor({ onChange: wordChanged, styleNonce });
const inspector = setupInspector({
  goToLine(line) {
    showPane(0);
    const position = editor.state.doc.line(Math.min(line, editor.state.doc.lines)).from;
    editor.dispatch({ selection: { anchor: position }, effects: EditorView.scrollIntoView(position, { y: "center" }) });
    editor.focus();
  },
  attachImage: openImageDialog,
  showPreview() {
    showPane(1);
    previewScroll.focus();
    preview.querySelector(".math:not(:has(math))")?.scrollIntoView({ block: "center" });
  },
});
const documentStorage = createDocumentStorage({ canPersist: rememberDrafts });
const workspace = createWorkspaceDocuments({
  storage: documentStorage,
  capture: (tab) => tab === activeTab ? captureDraft(tab.kind) : tab.draft,
  enabled: () => canSaveDraft && rememberDrafts(),
  changed: () => queueMicrotask(drawWorkspace),
});
const workspaceUI = setupWorkspaceUI({
  model: workspace, current: () => ({
    active: activeTab?.id, view: libraryView, project: projects.find(libraryProject),
    projectIds: libraryProject ? new Set(workspace.rows().filter(row => projects.assigned(row.id) === libraryProject).map(row => row.id)) : null,
  }),
  open: id => activateDocument(id), close: closeDocument, action: libraryAction,
  create: createDocument, scope: showLibrary, selectSort(value) { librarySort = value; scheduleSession(); },
  retry: retryLibrary, readExcerpt: libraryExcerpt, move: row => projects.move(row),
});
const recovery = setupRecovery({ capture: captureDraft, restore: restoreVersion, storage: documentStorage,
  documentFor: kind => activeTab?.kind === kind ? activeTab.id : undefined,
  persistent: () => canSaveDraft && rememberDrafts(), report: announce });
const latex = setupLatexStudio({
  request, report: announce, mark: workspace.mark, flush: workspace.flush, scheduleSession, styleNonce, fileMode,
  persistent: rememberDrafts, saveVersion: reason => recovery.save("latex", reason), download: downloadFile,
  ai: { enabled: () => studio.enabled(), explain: problem => studio.explain(problem) },
});
const studio = setupAIStudio({
  current: () => activeTab,
  selection: aiSelection,
  valid: validAISelection,
  hasText: () => activeTab?.kind !== "latex" || Boolean(latex.aiFile()),
  fileLabel: () => activeTab?.kind === "latex" ? latex.aiFile()?.label || "Current source" : activeTab.name,
  file: aiFile,
  sources: aiSources,
  read: readAISource,
  focus() {
    if (activeTab?.kind === "word") word.focus();
    else if (activeTab?.kind === "latex") latex.focus();
    else editor.focus();
  },
  closePanels() {
    inspector.close();
    setMarkdownOutline(false);
    for (const id of ["word-navigation-toggle", "latex-outline-toggle"]) {
      if (get(id).getAttribute("aria-expanded") === "true") get(id).click();
    }
  },
  apply(target, text) {
    if (operationPending() || !validAISelection(target)) throw new Error("Document changed. Review again from a fresh selection.");
    target.apply(text);
  },
  async previewWord(markdown) {
    const result = await request("preview", { markdown, images: {} });
    const html = sanitizeProjectWord(await result.text());
    const text = aiWordText(html);
    if (!text.trim()) throw new Error("The Word conversion produced no editable text.");
    return { html, text };
  },
  async createDraft(kind, text, wordDraft) {
    if (operationPending()) throw new Error("Wait for the current document action to finish.");
    const draft = kind === "word" ? { html: wordDraft.html, template: "modern", dirty: true } :
      kind === "latex" ? { latex: createLatexTree([{ path: "main.tex", data: text }], "main.tex", true) } :
      { markdown: text, template: "modern", images: {} };
    if (await createDocument(kind, { ...draft, name: "Untitled " + documentKindName(kind) + " draft" }) === false)
      throw new Error("The draft could not be opened.");
  },
});
const markdownTools = setupMarkdownTools({ editor, preview: previewScroll,
  visible: () => activeWorkspace === "markdown" && markdownSplit.dataset.view === "split", sync: get("sync-scroll"),
  async replace(text, name) {
    if (!await recovery.save("markdown", "Before loading a sample")) return;
    markdownImages = Object.create(null);
    replaceSource(text, name);
  },
});
setupSplitPane({ grid: markdownSplit, divider: markdownDivider, preference: markdownShare,
  onResize: () => editor.requestMeasure(),
  onSave(value) { markdownShare = value; savePreferences(); },
});
const pageView = setupPageView({ available: () => pdfAvailable && !fileMode, hasContent: () => word.hasContent(),
  async getPDF(signal) {
    const response = await request("export", { ...richPayload(), format: "pdf", title: wordName.value }, signal);
    return new Uint8Array(await response.arrayBuffer());
  },
});
const templates = setupTemplates({ request, fileMode, projectTemplates: documentStorage.projectTemplates, selectors: [wordTemplate, richTemplate], saved(id) {
  const select = editingWord ? richTemplate : wordTemplate;
  select.value = id;
  select.dispatchEvent(new Event("change"));
  announce("Template saved.");
} });
const projects = setupProjects({
  storage: documentStorage, request, templates, enabled: () => canSaveDraft && rememberDrafts(),
  open: id => showLibrary("project", id),
  selectProject: id => showLibrary(id ? "project" : "all", id, true),
  current: () => activeWorkspace === "library" ? libraryProject : activeTab ? projects.assigned(activeTab.id) : null,
  refreshDocuments: async () => {
    await Promise.all([projects.refresh(), workspace.refresh()]);
    drawWorkspace();
  },
  flush: (id, projectId) => id ? workspace.flush(workspace.get(id)) : workspace.flushAll(workspace.order()
    .filter(tabId => projects.assigned(tabId) === projectId || workspace.get(tabId)?.initialProject === projectId)),
  report: announce,
  download: (blob, name) => downloadFile(blob, safeFilename(name, "mdflow")),
  apply: applyPublishing, currentSettings: publishingSettings,
  setBusy(value) { busy = value; updateButtons(); },
});
const converter = setupConverter({
  request, checkServer: ensureWordServer, fileMode,
  canPrint: () => pdfAvailable,
  canUseWord: () => wordConversionAvailable,
  handoff: openConversion,
  save(blob, base, extension) {
    const filename = safeFilename(base, extension, false);
    downloadFile(blob, filename, false);
    return filename;
  },
});

function readStorage(key) {
  if (fileMode) return {};
  try {
    const saved = JSON.parse(localStorage.getItem(key));
    return saved && typeof saved === "object" ? saved : {};
  } catch {
    return {};
  }
}

function setOption(select, value) {
  if (Array.from(select.options).some((option) => option.value === value)) select.value = value;
}

function settingsProblem(message) {
  settingStatus.textContent = message;
  settingStatus.hidden = !message;
}

function applyTheme() {
  const selected = themeInput.value;
  const theme = selected === "system" ? (systemDark.matches ? "dark" : "light") : selected;
  document.documentElement.dataset.theme = theme;
  document.querySelector('meta[name="theme-color"]').content =
    getComputedStyle(document.documentElement).getPropertyValue("--ground").trim();
}

function applyPreferences() {
  applyTheme();
  document.documentElement.dataset.surface = solidSurfaces.checked ? "solid" : "glass";
  editorMount.dataset.font = fontInput.value;
  editorMount.dataset.size = sizeInput.value;
  get("latex-editor").dataset.size = sizeInput.value;
  editor.dispatch({ effects: [
    wrapping.reconfigure(wrapInput.checked ? EditorView.lineWrapping : []),
    gutter.reconfigure(linesInput.checked ? lineNumbers() : []),
  ] });
  editor.requestMeasure();
}

function savePreferences() {
  if (fileMode) return;
  try {
    localStorage.setItem(preferenceKey, JSON.stringify({
      theme: themeInput.value,
      solidSurfaces: solidSurfaces.checked,
      font: fontInput.value,
      size: sizeInput.value,
      wrap: wrapInput.checked,
      lines: linesInput.checked,
      remember: rememberInput.checked,
      markdownShare,
    }));
    settingsProblem("");
  } catch {
    settingsProblem("This browser couldn’t save your settings.");
  }
}

function rememberDrafts() {
  return !fileMode && rememberInput.checked && rememberDraftsPreference();
}

function rememberDraftsPreference() {
  return readStorage(preferenceKey).remember === true;
}

function saveState(state, error) {
  const indicator = get("draft-save-status");
  const labels = { saving: "Saving…", saved: "Saved locally", failed: "Draft not saved", session: "Session only" };
  const label = labels[state] || "";
  if (indicator.textContent !== label) indicator.textContent = label;
  indicator.toggleAttribute("data-error", state === "failed");
  indicator.title = error ? saveProblem(error) : "";
}

function saveProblem(error) {
  return error?.name === "ConflictError" ? "The saved document changed in another window. Export this draft to preserve your edits."
    : error?.name === "QuotaExceededError" ? "Local storage is full. Export a copy or free up space before retrying."
    : error?.message || "This document could not be saved. Export a copy to keep your work.";
}

function scheduleSession() {
  clearTimeout(sessionTimer);
  if (canSaveDraft && rememberDrafts()) sessionTimer = setTimeout(saveSession, 180);
}

function saveSession() {
  clearTimeout(sessionTimer);
  const pending = sessionWrites.catch(() => {}).then(async () => {
    if (!canSaveDraft || !rememberDrafts()) return false;
    const open = workspace.order();
    const views = Object.fromEntries(open.map(id => {
      const tab = workspace.get(id);
      return [id, tab === activeTab ? viewPosition() : tab.sessionView];
    }).filter(([, view]) => view));
    await documentStorage.saveSession({ version: 1, open, active: activeTab?.id,
      view: activeWorkspace === "library" ? libraryView : activeWorkspace === "converter" ? "converter" : "editor",
      sort: librarySort, views, projectId: libraryProject });
    return true;
  });
  sessionWrites = pending.catch(() => {});
  return pending.catch(() => { settingsProblem("The open tabs could not be saved for next time."); return false; });
}

async function saveDraft() {
  const saved = await workspace.flushAll();
  const session = canSaveDraft && rememberDrafts() ? await saveSession() : true;
  return saved && session;
}

async function forgetDrafts() {
  // The request is retained across restarts if the browser temporarily cannot clear IndexedDB.
  try { localStorage.setItem(forgetKey, "pending"); } catch { /* Still try clearing IndexedDB. */ }
  try {
    clearTimeout(sessionTimer);
    await workspace.drain();
    await sessionWrites;
    await recovery.drain();
    await documentStorage.purge();
    localStorage.removeItem(draftKey);
    localStorage.removeItem(wordDraftKey);
    localStorage.removeItem(forgetKey);
    workspace.forget();
    recovery.forget();
    await projects.refresh();
    await templates.load();
    if (libraryProject) showLibrary("all", null, true);
    drawWorkspace();
  } catch {
    settingsProblem("This browser couldn’t remove its saved drafts. MdFlow will retry when reopened.");
    if (!settings.open) announce(settingStatus.textContent, true);
    return false;
  }
  return true;
}

function operationPending() {
  return busy || wordLoading || handoffPending || imagePending || pendingClipboardImages.size > 0 ||
    converter.isBusy() || pendingPreferences > 0;
}

async function prepareUpdateDrafts() {
  if (operationPending() || latex.building()) return false;
  const unsavedContent = workspace.order().some(id => workspace.dirty(workspace.get(id)));
  if (!rememberInput.checked && unsavedContent) {
    const dialog = get("update-draft-dialog");
    dialog.returnValue = "cancel";
    const decision = new Promise(resolve => dialog.addEventListener("close", () => resolve(dialog.returnValue), { once: true }));
    dialog.showModal();
    if (await decision !== "discard") return false;
  }
  if (settings.open) settings.close();
  document.querySelector(".app-shell").inert = true;
  updateFrozen = true;
  if (!rememberInput.checked || await saveDraft()) return true;
  releaseUpdateDrafts();
  return false;
}

function releaseUpdateDrafts() {
  if (!updateFrozen) return;
  document.querySelector(".app-shell").inert = false;
  updateFrozen = false;
}

function captureDraft(workspace) {
  if (activeTab?.kind !== workspace) return null;
  if (workspace === "latex") return latex.capture();
  if (workspace === "markdown") {
    const markdown = editor.state.doc.toString();
    return { ...markdownPublishing, markdown, name: outputName.value.trim() || activeTab.name, images: matchingImages(markdown), template: unavailableTemplate || wordTemplate.value,
      tableStyle: markdownTableStyle.value, starter: markdownIsStarter, autoName: !fixedName };
  }
  if (!word.hasDraft()) return null;
  return { html: word.toHTML(), name: wordName.value.trim() || activeTab.name, template: unavailableTemplate || richTemplate.value, dirty: wordDirty,
    imported: wordImported, originalName: importedName, source: wordSource, sourceDocument: wordSourceDocument,
    diagnostics: wordDiagnostics, ...wordLayout() };
}

function isSavedStarter(draft) {
  if (draft.markdown !== example) return false;
  return draft.starter === true || (draft.starter === undefined
    && draft.name === "Project handoff" && !Object.keys(draft.images || {}).length);
}

function attachDraft(tab) {
  const draft = tab.draft;
  if (tab.kind === "latex") { latex.attach(tab); return; }
  unavailableTemplate = draft.template?.startsWith("custom-") && !templates.get(draft.template) ? draft.template : null;
  get("document-template-warning").hidden = !unavailableTemplate;
  if (tab.kind === "word") {
    initializeWord(draft.html, draft, tab.wordState);
    if (!tab.wordState && tab.sessionView) {
      const { wordAnchor, wordHead, wordTop } = tab.sessionView;
      if (wordAnchor !== undefined && wordHead !== undefined) word.select(wordAnchor, wordHead);
      requestAnimationFrame(() => { if (activeTab === tab) get("word-canvas").scrollTop = wordTop || 0; });
    }
    tab.wordState = null;
  } else {
    markdownImages = Object.assign(Object.create(null), draft.images);
    const { toc, pageNumbers, paper, orientation, header, footer } = draft;
    markdownPublishing = { toc, pageNumbers, paper, orientation, header, footer };
    wordTemplate.value = "modern";
    markdownTableStyle.value = "";
    setOption(wordTemplate, draft.template || "modern");
    setOption(markdownTableStyle, draft.tableStyle || "");
    preview.dataset.template = wordTemplate.value;
    outputName.value = draft.name;
    fixedName = !(draft.autoName || draft.starter);
    sourceName.textContent = "Drop a Markdown or Word file here";
    sourceName.title = "";
    const saved = tab.sessionView;
    const selection = saved?.anchor != null && saved?.head != null ? {
      anchor: Math.min(saved.anchor, draft.markdown.length), head: Math.min(saved.head, draft.markdown.length),
    } : undefined;
    editor.setState(tab.markdownState?.editor || EditorState.create({ doc: draft.markdown, selection, extensions: markdownExtensions }));
    applyPreferences();
    markdownView = restoreMarkdownView(saved);
    markdownScroll = { sourceTop: saved?.sourceTop || 0, sourceLeft: saved?.sourceLeft || 0, previewTop: saved?.previewTop || 0 };
    pendingSourceScroll = true;
    markdownScrollSnapshot = tab.markdownState?.scroll || null;
    markdownIsStarter = isSavedStarter(draft);
    applyTemplateStyles();
    clearPreview("Preparing your preview…", "pending");
    applyMarkdownView();
    updateEditor(true);
  }
}

function wordLayout() {
  return { toc: get("word-toc").checked, pageNumbers: get("word-page-numbers").checked,
    paper: get("word-paper-size").value, orientation: get("word-orientation").value,
    header: get("word-header").value, footer: get("word-footer").value,
    tableStyle: wordTableStyle.value || undefined };
}

function publishingSettings() {
  const template = editingWord ? richTemplate.value : wordTemplate.value;
  if (editingWord) return { ...wordLayout(), template, tableStyle: wordTableStyle.value };
  const profile = templates.get(template);
  const layout = Object.fromEntries(Object.entries(markdownPublishing).filter(([, value]) => value !== undefined));
  return { header: profile?.header || "", footer: profile?.footer || "", pageNumbers: profile?.pageNumbers || false,
    ...layout, template, tableStyle: markdownTableStyle.value };
}

function clearTemplateWarning() {
  unavailableTemplate = null;
  get("document-template-warning").hidden = true;
}

function applyPublishing({ settings: defaults, missing }) {
  clearTemplateWarning();
  const { template, tableStyle, ...layout } = defaults;
  if (editingWord) {
    richTemplate.value = template;
    get("word-paper").dataset.template = template;
    get("word-paper-size").value = layout.paper;
    get("word-orientation").value = layout.orientation;
    get("word-header").value = layout.header;
    get("word-footer").value = layout.footer;
    get("word-page-numbers").checked = layout.pageNumbers;
    get("word-toc").checked = layout.toc;
    wordTableStyle.value = tableStyle;
    applyTemplateStyles();
    wordChanged();
  } else {
    wordTemplate.value = template;
    markdownTableStyle.value = tableStyle;
    markdownPublishing = layout;
    preview.dataset.template = template;
    applyTemplateStyles();
    updateEditor(true);
    scheduleDraft();
  }
  announce(missing ? "The selected template is unavailable. Applied the publishing settings with Modern." : "Publishing settings applied.", missing);
}

function richPayload() {
  return { html: word.toHTML(), ...templatePayload(richTemplate.value), ...wordLayout() };
}

function templatePayload(selection) {
  const profile = templates.get(selection);
  return profile ? { template: "modern", profile } : { template: selection === "none" ? null : selection };
}

function applyTemplateStyles() {
  get("current-preview-template").textContent = wordTemplate.selectedOptions[0]?.textContent || "Template";
  templates.apply(preview, wordTemplate.value);
  templates.apply(get("word-paper"), richTemplate.value);
  preview.dataset.tableStyle = markdownTableStyle.value || templates.get(wordTemplate.value)?.tableStyle || "default";
  get("word-paper").dataset.tableStyle = wordTableStyle.value || templates.get(richTemplate.value)?.tableStyle || "default";
}

const reviewDialog = get("review-dialog");
get("review-close").onclick = () => reviewDialog.close();
let reviewRevision = 0;

function writeDiff(diff, before, next) {
  diff.replaceChildren();
  const summarize = value => value.replace(/data:image\/[\w+.-]+;base64,[A-Za-z0-9+/=]+/g, "[embedded image]");
  const changes = diffLines(summarize(before), summarize(next), { timeout: 700, maxEditLength: 6000 });
  let truncated = !changes;
  let size = 0;
  for (const item of changes || [{ value: summarize(next), added: true }]) {
    const block = document.createElement("span");
    block.className = item.added ? "diff-added" : item.removed ? "diff-removed" : "diff-context";
    const prefix = item.added ? "+ " : item.removed ? "− " : "  ";
    const lines = item.value.replace(/^(?=.)/gm, prefix);
    block.textContent = lines.slice(0, 64000 - size);
    diff.append(block);
    size += block.textContent.length;
    if (size >= 64000) { truncated = true; break; }
  }
  return truncated;
}

function reviewMarkdown(next, { title, images, name, fromWord, target = activeTab?.kind === "markdown" ? activeTab : null } = {}) {
  const source = activeTab;
  const markdown = () => target === activeTab && target ? editor.state.doc.toString() : target?.draft?.markdown || "";
  const before = markdown();
  if (target && next === before) { announce("Markdown is already up to date."); return; }
  const revision = ++reviewRevision;
  const diff = get("review-diff"), status = get("review-status"), apply = get("review-apply");
  get("review-title").textContent = title || "Review Markdown changes";
  status.textContent = fromWord ? "Markdown carries over structure and images. Page layout and some styling are specific to Word." : "";
  if (writeDiff(diff, before, next)) status.textContent += `${status.textContent ? " " : ""}Showing the start of this large change.`;
  apply.disabled = false;
  apply.onclick = async () => {
    if (activeTab !== source || markdown() !== before || (fromWord && word.toHTML() !== fromWord)) {
      status.textContent = "A draft changed while this review was open. Close the review and try again.";
      return;
    }
    apply.disabled = true;
    const attachments = Object.assign(Object.create(null), images);
    if (!target) {
      reviewDialog.close();
      await createDocument("markdown", { markdown: next, name, images: attachments, template: "modern" }, true);
      return;
    }
    if (!await activateDocument(target.id, { internal: true, focus: false })
        || !await recovery.save("markdown", "Before applying Markdown changes")) {
      status.textContent = "Recovery could not be saved. Your draft is still open.";
      apply.disabled = false;
      return;
    }
    if (revision !== reviewRevision || !reviewDialog.open || activeTab !== target || markdown() !== before) return;
    markdownImages = attachments;
    if (name) replaceSource(next, name);
    else editor.dispatch({ changes: { from: 0, to: editor.state.doc.length, insert: next },
      annotations: isolateHistory.of("full"), userEvent: "input.format" });
    reviewDialog.close();
    editor.focus();
    scheduleDraft();
  };
  if (!reviewDialog.open) reviewDialog.showModal();
}

get("clean-markdown").onclick = () => {
  const cleaned = cleanAIFraming(editor.state.doc.toString());
  reviewMarkdown(cleaned, { title: "Review AI cleanup", images: markdownImages });
};

get("review-formatting").onclick = async () => {
  const draft = editor.state.doc;
  let cleaned = cleanMarkdown(draft.toString());
  if (!fileMode && !connectionLost && (cleaned.includes("\\(") || cleaned.includes("\\[") || cleaned.includes("\\begin{"))) {
    try {
      const response = await request("normalize-math", { markdown: cleaned });
      cleaned = (await response.json()).markdown;
    } catch {
      // Local text cleanup is still available if the converter is disconnected.
    }
  }
  if (activeWorkspace !== "markdown") return;
  if (editor.state.doc !== draft) { announce("The Markdown changed. Run Review formatting again.", true); return; }
  reviewMarkdown(cleaned, { title: "Review formatting", images: markdownImages });
};

async function syncWord() {
  if (!word.hasContent()) { announce("Add Word content first.", true); return; }
  const fromWord = word.toHTML();
  const source = activeTab;
  const target = workspace.get(wordSourceDocument);
  try {
    const response = await request("export", { html: fromWord, format: "markdown", embeddedImages: true });
    const next = await response.text();
    if (activeTab !== source || word.toHTML() !== fromWord) throw new Error("A draft changed during conversion. Try again.");
    reviewMarkdown(next, { title: "Sync to Markdown", fromWord, target: target?.draft ? target : null, name: wordName.value });
  } catch (error) { announce(error.message, true); }
}

get("sync-word").onclick = get("sync-open-docx").onclick = syncWord;

async function openConversion(blob, format, name, target, images = {}) {
  const source = format === "markdown-zip" ? "markdown" : format;
  if (target === "markdown" && source === "markdown") {
    reviewMarkdown(await blob.text(), { title: "Open converted Markdown", name, images, target: null });
    return;
  }
  if (target === "word") {
    const sequence = ++importSequence;
    await openWordDraft(async () => {
      if (source === "markdown" && Object.keys(images).length) return request("preview", { markdown: await blob.text(), images });
      const params = new URLSearchParams({ input: source, output: "html", mode: "editor" });
      return request(`convert-file?${params}`, blob, undefined, "application/octet-stream");
    }, { name, template: "none", checkServer: true }, sequence);
    return;
  }
  const params = new URLSearchParams({ input: source, output: "markdown", embeddedImages: "1" });
  const response = await request(`convert-file?${params}`, blob, undefined, "application/octet-stream");
  reviewMarkdown(await response.text(), { title: "Open converted Markdown", name, target: null });
}

function scheduleDraft() {
  if (mountingDocument || !activeTab) return;
  workspace.mark(activeTab, editingWord ? wordName.value : outputName.value);
}

function announce(message, error = false) {
  const status = get("status");
  status.textContent = message;
  status.toggleAttribute("data-error", error);
}

function setPreviewState(state) {
  previewState.dataset.state = state;
  previewState.textContent = stateLabels[state];
  if (state !== "ready") get("equation-warning").hidden = true;
}

function showConnectionNotice() {
  notice.hidden = !fileMode && !connectionLost;
  if (notice.hidden) return;
  get("notice-title").textContent = fileMode ? "Open the app from its Windows launcher" : "The local converter is disconnected";
  get("notice-text").textContent = fileMode
    ? "Double-click Start MdFlow.cmd in File Explorer. Copy your draft before switching tabs."
    : activeWorkspace === "converter"
      ? "Keep this tab open. Start the Windows launcher, then try the file conversion again."
      : editingWord
      ? "Keep this tab open. Start the Windows launcher, then reconnect to download your Word draft."
      : "Keep this tab open. Start the Windows launcher, then retry the preview here.";
  retry.querySelector("span").textContent = editingWord ? "Reconnect" : "Retry preview";
  get("copy-source").hidden = activeWorkspace !== "markdown";
  retry.hidden = fileMode || activeWorkspace === "converter";
}

function updateButtons() {
  const noText = editor.state.doc.length === 0;
  const hasContent = editingWord ? word.hasContent() : canConvert;
  const hasImages = editingWord ? word.hasImages() : Object.keys(matchingImages(editor.state.doc.toString())).length > 0;
  for (const button of exportButtons) {
    const format = button.dataset.export;
    const directSource = !editingWord && format === "markdown";
    button.disabled = busy || (directSource ? noText : !hasContent || fileMode || connectionLost) ||
      (format === "pdf" && !pdfAvailable);
    button.hidden = activeWorkspace === "latex" || format === "markdown-zip" && !hasImages;
  }
  get("pdf-unavailable").hidden = activeWorkspace === "latex" || pdfAvailable;
  downloadMenu.querySelector(".export-publishing").hidden = activeWorkspace === "latex";
  switchWord.disabled = fileMode || wordLoading || (connectionLost && !word.hasDraft());
  get("workspace-word").disabled = fileMode || wordLoading;
  get("replace-word").disabled = wordLoading || connectionLost;
  get("new-word").disabled = wordLoading;
  get("markdown-to-latex").disabled = fileMode || busy || noText;
  get("copy-source").disabled = noText;
  if (activeWorkspace === "converter") converter.refresh();
}

get("markdown-to-latex").onclick = async () => {
  const sourceTab = activeTab;
  if (sourceTab?.kind !== "markdown" || operationPending()) return;
  busy = true;
  updateButtons();
  try {
    const draft = await latex.reviewMarkdown(captureDraft("markdown"));
    if (draft && activeTab === sourceTab) await createDocument("latex", draft, true);
  } catch (error) { announce(error.message, true); }
  finally { busy = false; updateButtons(); }
};

function jumpToHeading(heading) {
  if (!heading) return;
  heading.tabIndex = -1;
  heading.focus({ preventScroll: true });
  const top = heading.getBoundingClientRect().top - previewScroll.getBoundingClientRect().top;
  previewScroll.scrollTop += top - 16;
}

function refreshOutline() {
  const entries = document.createDocumentFragment();
  for (const heading of preview.querySelectorAll("h1, h2, h3, h4, h5, h6")) {
    const title = heading.textContent.trim();
    if (!title) continue;
    const row = document.createElement("li");
    const button = document.createElement("button");
    button.type = "button";
    button.dataset.level = heading.tagName.slice(1);
    button.textContent = title;
    button.addEventListener("click", () => {
      setMarkdownOutline(false);
      showPane(1);
      jumpToHeading(heading);
    });
    row.append(button);
    entries.append(row);
  }
  get("outline-empty").hidden = entries.childNodes.length > 0;
  outlineList.replaceChildren(entries);
}

function clearPreview(message, state) {
  const note = document.createElement("p");
  note.className = "empty-note";
  note.textContent = message;
  preview.replaceChildren(note);
  renderedText = null;
  refreshOutline();
  refreshMissingImages();
  setPreviewState(state);
}

async function request(action, body, signal, binaryType = wordMime) {
  let response;
  const binary = body instanceof Blob;
  try {
    response = await fetch(`/api/${action}`, {
      method: body === undefined ? "GET" : "POST",
      headers: body === undefined ? undefined : { "Content-Type": binary ? binaryType : "application/json" },
      body: binary ? body : JSON.stringify(body),
      signal,
    });
  } catch (error) {
    if (error.name === "AbortError") throw error;
    connectionLost = true;
    showConnectionNotice();
    updateButtons();
    throw new Error("Start the Windows launcher, then reconnect.");
  }
  if (connectionLost) {
    connectionLost = false;
    showConnectionNotice();
    updateButtons();
  }
  if (!response.ok) {
    const problem = await response.json().catch(() => ({}));
    throw new Error(problem.message || "The converter couldn’t complete this action.");
  }
  return response;
}

async function ensureWordServer() {
  const response = await request("status");
  const data = await response.json();
  if (data.protocol !== 13) {
    throw new Error("Close the old Windows launcher and start it again to use the updated app.");
  }
  pdfAvailable = data.pdf === true;
  wordConversionAvailable = data.wordConversion === true;
  updateButtons();
  startUpdates(data);
}

function matchingImages(text) {
  return Object.fromEntries(Object.entries(markdownImages).filter(([target]) => {
    if (!target) return /!\[[^\]]*\]\(\s*\)/.test(text);
    if (text.includes(target)) return true;
    try { return text.includes(encodeURI(target)) || text.includes(decodeURIComponent(target)); }
    catch { return false; }
  }));
}

function refreshMissingImages() {
  const targets = [...new Set(Array.from(preview.querySelectorAll("[data-image-target]"), (item) => item.dataset.imageTarget))];
  const issues = get("image-issues");
  issues.hidden = !targets.length;
  get("image-issue-title").textContent = targets.length === 1
    ? "1 image needs a file" : `${targets.length} images need files`;
  const entries = targets.map((target) => {
    const row = document.createElement("li");
    const label = document.createElement("span");
    label.textContent = target || "Unnamed image";
    const button = document.createElement("button");
    button.type = "button";
    button.className = "button button-outline";
    button.textContent = "Attach file";
    button.addEventListener("click", () => openImageDialog(target));
    row.append(label, button);
    return row;
  });
  get("image-issue-list").replaceChildren(...entries);
  return targets;
}

async function updatePreview(text) {
  const tab = activeTab;
  const controller = new AbortController();
  previewRequest = controller;
  try {
    const response = await request("preview", { markdown: text, images: matchingImages(text) }, controller.signal);
    const html = await response.text();
    if (controller.signal.aborted || tab !== activeTab) return;
    const template = document.createElement("template");
    template.innerHTML = html;
    const heading = template.content.querySelector("h1, h2, h3, h4, h5, h6");
    if (!fixedName) {
      const name = heading?.textContent.trim().slice(0, 160) || tab?.name || "Document";
      if (outputName.value !== name) {
        outputName.value = name;
        scheduleDraft();
      }
    }
    for (const link of template.content.querySelectorAll('a[href]:not([href^="#"])')) {
      link.target = "_blank";
      link.rel = "noopener noreferrer";
    }
    preview.replaceChildren(template.content);
    if (!previewPane.hidden && renderedText === null) previewScroll.scrollTop = markdownScroll.previewTop;
    renderedText = text;
    refreshOutline();
    const targets = refreshMissingImages();
    const report = readDiagnostics(response);
    inspector.preview(text, { targets, warnings: report.equationFallback });
    setPreviewState("ready");
    const warning = get("equation-warning");
    warning.textContent = equationMessage(report.equationFallback);
    warning.hidden = !warning.textContent;
  } catch (error) {
    if (controller.signal.aborted) return;
    inspector.preview(text, null);
    if (connectionLost && renderedText !== null) setPreviewState("error");
    else clearPreview(error.message, "error");
  }
}

function updateEditor(immediate = false) {
  const doc = editor.state.doc;
  const text = doc.toString();
  const hasMarkdown = Boolean(text.trim());
  const withinLimit = text.length <= limit && encoder.encode(text).length <= limit;
  const words = text.match(wordPattern)?.length || 0;
  const lines = doc.length ? doc.lines : 0;
  stats.textContent = `${words.toLocaleString()} ${words === 1 ? "word" : "words"} · ${lines.toLocaleString()} ${lines === 1 ? "line" : "lines"}`;
  clear.textContent = text ? "Clear draft" : "Load example";
  canConvert = hasMarkdown && withinLimit;
  updateButtons();
  clearTimeout(previewTimer);
  previewRequest?.abort();
  const checking = !fileMode && hasMarkdown && withinLimit && (!connectionLost || immediate);
  inspector.update(text, checking ? "pending" : !hasMarkdown ? "empty" : "unavailable", withinLimit);

  if (fileMode) clearPreview("Open the app with the Windows launcher to preview your document.", "error");
  else if (!hasMarkdown) clearPreview("Add Markdown to see your formatted document here.", "empty");
  else if (!withinLimit) clearPreview("Use up to 2 MB of Markdown.", "error");
  else if (connectionLost && !immediate) setPreviewState("error");
  else {
    setPreviewState("pending");
    if (immediate) updatePreview(text);
    else previewTimer = setTimeout(() => updatePreview(text), 280);
  }
}

function captureMarkdownScroll() {
  if (!source.hidden && !pendingSourceScroll) {
    markdownScroll.sourceTop = Math.round(editor.scrollDOM.scrollTop);
    markdownScroll.sourceLeft = Math.round(editor.scrollDOM.scrollLeft);
    markdownScrollSnapshot = { doc: editor.state.doc, effect: editor.scrollSnapshot() };
  }
  if (!previewPane.hidden && renderedText !== null) markdownScroll.previewTop = Math.round(previewScroll.scrollTop);
}

function applyMarkdownView() {
  const mode = effectiveMarkdownView(markdownView, narrowScreen.matches);
  const revealSource = source.hidden || pendingSourceScroll;
  const revealPreview = previewPane.hidden;
  const focused = document.activeElement;
  markdownSplit.dataset.view = mode;
  source.hidden = mode === "preview";
  previewPane.hidden = mode === "edit";
  markdownDivider.hidden = mode !== "split";
  get("split-tab").hidden = narrowScreen.matches;
  viewControls.forEach(button => button.setAttribute("aria-pressed", String(button.id === `${mode}-tab`)));
  const hiddenFocus = (focused === get("split-tab") && narrowScreen.matches) ||
    (source.hidden && source.contains(focused)) || (previewPane.hidden && previewPane.contains(focused)) ||
    (markdownDivider.hidden && focused === markdownDivider);
  if (hiddenFocus) {
    get(`${mode}-tab`).focus({ preventScroll: true });
  }
  if (!source.hidden) {
    if (revealSource) {
      pendingSourceScroll = true;
      const tab = activeTab;
      const snapshot = markdownScrollSnapshot?.doc === editor.state.doc ? markdownScrollSnapshot.effect : null;
      if (snapshot) editor.dispatch({ effects: snapshot });
      editor.requestMeasure({
        key: markdownScroll,
        read: () => markdownScroll,
        write(position) {
          if (activeTab !== tab || source.hidden) return;
          if (!snapshot) {
            editor.scrollDOM.scrollTop = position.sourceTop;
            editor.scrollDOM.scrollLeft = position.sourceLeft;
          }
          pendingSourceScroll = false;
        },
      });
    } else editor.requestMeasure();
  }
  if (revealPreview && !previewPane.hidden && renderedText !== null) previewScroll.scrollTop = markdownScroll.previewTop;
}

function selectMarkdownView(mode) {
  if (activeWorkspaceMenu) activeWorkspaceMenu.open = false;
  captureMarkdownScroll();
  markdownView = chooseMarkdownView(markdownView, mode, narrowScreen.matches);
  applyMarkdownView();
  scheduleSession();
}

function showPane(index) {
  if (markdownSplit.dataset.view !== "split") selectMarkdownView(index === 0 ? "edit" : "preview");
}

function replaceSource(text, importedName = "") {
  fixedName = Boolean(importedName);
  outputName.value = importedName.replace(fileExtension, "").slice(0, 160) || "Document";
  sourceName.textContent = importedName || "Drop a Markdown or Word file here";
  sourceName.title = importedName;
  previewScroll.scrollTop = 0;
  editor.dispatch({ changes: { from: 0, to: editor.state.doc.length, insert: text }, selection: { anchor: 0 }, scrollIntoView: true });
  editor.scrollDOM.scrollTop = 0;
  editor.scrollDOM.scrollLeft = 0;
  updateEditor(true);
  scheduleDraft();
}

function setWorkspace(mode) {
  get("document-template-warning").hidden = true;
  activeWorkspace = mode;
  editingWord = mode === "word";
  const converting = mode === "converter";
  const library = mode === "library";
  get("library-workspace").hidden = !library;
  markdownWorkspace.hidden = mode !== "markdown";
  wordWorkspace.hidden = !editingWord;
  get("latex-workspace").hidden = mode !== "latex";
  converterWorkspace.hidden = !converting;
  for (const context of document.querySelectorAll("[data-command-context]")) {
    context.hidden = context.dataset.commandContext !== mode;
  }
  openFile.querySelector("span").textContent = converting ? "Open files" : "Open file";
  openFile.title = converting ? "Open files" : "Open file";
  openFile.setAttribute("aria-label", openFile.title);
  get("status").hidden = converting;
  get("draft-save-status").hidden = converting || library;
  get("inspector-toggle").hidden = mode !== "markdown";
  if (mode !== "markdown") inspector.close();
  setMarkdownOutline(false);
  documentMore.hidden = converting;
  documentMore.open = false;
  for (const actions of documentMore.querySelectorAll("[data-draft-actions]")) {
    actions.hidden = actions.dataset.draftActions !== mode;
  }
  downloadMenu.hidden = converting || library;
  get("new-document-menu").hidden = !library;
  downloadMenu.open = false;
  if (activeWorkspaceMenu) activeWorkspaceMenu.open = false;
  for (const workspace of ["markdown", "word", "latex", "converter"]) {
    get(`workspace-${workspace}`).setAttribute("aria-pressed", String(workspace === mode));
  }
  for (const control of document.querySelectorAll("[data-library]")) {
    if (library && control.dataset.library === libraryView) control.setAttribute("aria-current", "page");
    else control.removeAttribute("aria-current");
  }
  get("skip-editor").textContent = mode === "latex" ? "Skip to LaTeX editor" : editingWord ? "Skip to Word editor"
    : mode === "converter" ? "Skip to file converter" : library ? "Skip to documents" : "Skip to Markdown editor";
  if (mode !== "word") pageView.reset();
  get("open-docx-note").hidden = !importedName;
  get("open-docx-name").textContent = importedName ? `${importedName} is open in Word editor.` : "";
  showConnectionNotice();
  updateButtons();
  drawWorkspace();
}

function aiSelection() {
  const tab = activeTab;
  if (!tab) return null;
  let range = tab.kind === "latex" ? latex.aiSelection() : tab.kind === "word" ? word.aiSelection() : null;
  if (tab.kind === "markdown") {
    const { doc, selection } = editor.state;
    const { from, to } = selection.main;
    if (from === to) return null;
    const line = doc.lineAt(from);
    const tree = ensureSyntaxTree(editor.state, to, 25);
    const syntax = tree?.resolveInner(from, 1);
    const prefix = /^(?: {0,3}(?:#{1,6}|[-+*]|\d+[.)]) +)?/u.exec(line.text)[0];
    let permitted = Boolean(syntax);
    for (let node = syntax; node; node = node.parent) {
      if (!/^(Document|Paragraph|ATXHeading[1-6]|SetextHeading[12]|BulletList|OrderedList|ListItem)$/u.test(node.name))
        permitted = false;
    }
    const prose = line.text.slice(prefix.length);
    const mathDelimiters = doc.sliceString(0, line.from).match(/^\s*\$\$\s*$/gmu) || [];
    const safe = permitted && to <= line.to && from >= line.from + prefix.length &&
      mathDelimiters.length % 2 === 0 && !/[\\`*_~!\[\]<>|$&]/u.test(prose) &&
      !/^\s*(?:>|:|-{2,}|={2,})/u.test(prose);
    range = { from, to, original: doc.sliceString(from, to), safe, valid: () => editor.state.doc === doc, apply(insert) {
      if (editor.state.doc !== doc || !safe) throw new Error("The Markdown text range has changed.");
      const nextLine = line.text.slice(0, from - line.from) + insert + line.text.slice(to - line.from);
      const nextPrefix = /^(?: {0,3}(?:#{1,6}|[-+*]|\d+[.)]) +)?/u.exec(nextLine)[0];
      if (prefix !== nextPrefix || /^\s*(?:[-=:]{2,}|>)/u.test(nextLine.slice(nextPrefix.length)))
        throw new Error("This replacement could change Markdown structure.");
      editor.dispatch({ changes: { from, to, insert }, annotations: isolateHistory.of("full") });
    } };
  }
  return range && { ...range, label: range.label ? tab.name + " / " + range.label : tab.name,
    id: tab.id, generation: tab.generation, revision: tab.revision || "session" };
}

function validAISelection(target) {
  return activeTab?.id === target.id && activeTab.generation === target.generation && target.valid() &&
    (activeTab.kind !== "latex" || latex.position().latexFile === target.fileId);
}

function aiWordText(html) {
  const template = document.createElement("template");
  template.innerHTML = html;
  template.content.querySelectorAll("script, style, img, video, audio, iframe, object, embed").forEach(node => node.remove());
  for (const node of template.content.querySelectorAll("p, li, h1, h2, h3, h4, h5, h6, td, th, br, pre"))
    node.append(document.createTextNode("\n"));
  return template.content.textContent;
}

function aiFile() {
  if (activeTab.kind === "latex") {
    const file = latex.aiFile();
    return file && { ...file, label: activeTab.name + " / " + file.label };
  }
  return { label: activeTab.name, text: activeTab.kind === "word" ? word.aiText() : editor.state.doc.toString() };
}

function aiSources() {
  const sources = workspace.rows().filter(row => row.id !== activeTab.id).map(row => ({ id: row.id,
    label: row.name + (row.kind === "latex" ? " · main source" : "") }));
  if (activeTab.kind === "latex") {
    for (const file of activeTab.draft.latex.files.filter(file => isLatexText(file.path)))
      sources.unshift({ id: "source:" + file.id, label: activeTab.name + " / " + file.path });
  } else sources.unshift({ id: activeTab.id, label: activeTab.name });
  return sources;
}

async function readAISource(id) {
  if (id === activeTab?.id) return aiFile();
  if (id.startsWith("source:") && activeTab?.kind === "latex") {
    const file = activeTab.draft.latex.files.find(item => item.id === id.slice(7));
    return file && isLatexText(file.path) ? { label: activeTab.name + " / " + file.path, text: file.data } : null;
  }
  const tab = workspace.get(id);
  const item = tab?.draft ? { metadata: tab, draft: tab.draft } : await documentStorage.resolve(id);
  if (!item) return null;
  const { metadata, draft } = item;
  if (metadata.kind === "latex") {
    const main = latexMain(draft.latex);
    return { label: metadata.name + " / " + main.path, text: main.data };
  }
  return { label: metadata.name, text: metadata.kind === "word" ? aiWordText(draft.html) : draft.markdown };
}

function drawWorkspace() {
  const project = projects.find(activeTab ? projects.assigned(activeTab.id) : libraryProject);
  for (const crumb of document.querySelectorAll(".filename").values()) {
    const label = crumb.closest("[data-command-context]")?.querySelector(".breadcrumb");
    if (label) label.textContent = project?.name || "Documents";
  }
  projects.render();
  workspaceUI.render();
  latex.updateDirtyFiles();
  if (activeTab) {
    const previous = get("draft-save-status").title;
    saveState(activeTab.status, activeTab.error);
    if (activeTab.status === "failed" && activeTab.error && previous !== saveProblem(activeTab.error)) {
      announce(saveProblem(activeTab.error), true);
    }
  }
  else saveState("");
}

function viewPosition() {
  if (activeTab?.kind === "latex") return latex.position();
  if (activeTab?.kind === "word") {
    const selection = word.position();
    return { wordAnchor: selection?.anchor, wordHead: selection?.head, wordTop: Math.round(get("word-canvas").scrollTop),
      paged: pageView.active(), pageTop: Math.round(get("word-page-view").scrollTop) };
  }
  const { anchor, head } = editor.state.selection.main;
  captureMarkdownScroll();
  return { anchor, head, ...markdownScroll, ...markdownView };
}

function stashDocument() {
  if (!activeTab) return;
  const tab = activeTab;
  tab.sessionView = viewPosition();
  tab.draft = captureDraft(tab.kind);
  if (tab.kind === "word") {
    tab.paged = pageView.active();
    tab.pageTop = get("word-page-view").scrollTop;
    pageView.reset();
    tab.wordState = word.suspend();
  } else if (tab.kind === "latex") {
    latex.detach();
  } else {
    clearTimeout(previewTimer);
    previewRequest?.abort();
    tab.markdownState = { editor: editor.state, scroll: markdownScrollSnapshot };
  }
}

async function libraryExcerpt({ id, kind }) {
  const draft = workspace.get(id)?.draft;
  if (kind === "latex") {
    const tree = draft?.latex || (await documentStorage.resolve(id))?.draft?.latex;
    if (!tree) return "";
    const main = latexMain(tree);
    return main.path + " · " + tree.files.length + (tree.files.length === 1 ? " source file" : " project files");
  }
  const content = (draft ? draft[kind === "markdown" ? "markdown" : "html"]
    : (await documentStorage.read(id))?.content) || "";
  if (kind === "markdown") {
    return content.slice(0, 6000).split("\n")
      .map(line => line.trim())
      .filter(line => line && !/^(?:#|!\[|<|[-*+>]\s|\||\$\$|---|~~~|```|\[\^)/.test(line))
      .slice(0, 3).join(" ").slice(0, 360);
  }
  const snippet = document.createElement("template");
  snippet.innerHTML = content.slice(0, 8000);
  return Array.from(snippet.content.querySelectorAll("p, li"), item => item.textContent.trim())
    .filter(Boolean).slice(0, 3).join(" ").slice(0, 360);
}

function closeRail() {
  get("workspace-rail").classList.remove("rail-open");
  get("rail-toggle").setAttribute("aria-expanded", "false");
}

async function activateDocument(id, { internal = false, focus = true } = {}) {
  if (!internal && operationPending()) { announce("Wait for the current document action to finish."); return false; }
  const transition = ++tabTransition;
  if (activeTab?.id === id) {
    if (focus) get("open-tab-" + id)?.focus();
    return true;
  }
  let tab;
  try { tab = await workspace.open(id); }
  catch (error) { announce(error.message || "This document could not be opened.", true); return false; }
  if (transition !== tabTransition) return false;
  if (!tab) { announce("That document is no longer available.", true); drawWorkspace(); return false; }
  const previous = activeTab;
  stashDocument();
  mountingDocument = true;
  activeTab = tab;
  try {
    lastOpened[tab.kind] = tab.id;
    setWorkspace(tab.kind);
    const pane = get(tab.kind + "-workspace");
    pane.setAttribute("role", "tabpanel");
    pane.setAttribute("aria-labelledby", "open-tab-" + tab.id);
    attachDraft(tab);
    studio.switchDocument();
    updateButtons();
    if (tab.kind === "word" && (tab.paged ?? tab.sessionView?.paged)) pageView.restore(tab.pageTop || tab.sessionView?.pageTop || 0);
    announce(tab.missingAssets.length ? "Some saved images are unavailable. Export a copy to preserve edits." : "",
      Boolean(tab.missingAssets.length));
    closeRail();
    if (focus) get("open-tab-" + id)?.focus({ preventScroll: true });
    scheduleSession();
    return true;
  } catch (error) {
    activeTab = previous;
    if (previous) { setWorkspace(previous.kind); attachDraft(previous); }
    else setWorkspace("library");
    studio.switchDocument();
    announce(error.message || "This document could not be restored.", true);
    return false;
  } finally { mountingDocument = false; }
}

function leaveEditor(mode) {
  ++tabTransition;
  stashDocument();
  activeTab = null;
  setWorkspace(mode);
  studio.switchDocument();
  closeRail();
  scheduleSession();
}

function showLibrary(view = libraryView, id = null, internal = false) {
  if (!internal && operationPending()) { announce("Wait for the current document action to finish."); return; }
  libraryProject = view === "project" && projects.find(id || libraryProject) ? id || libraryProject : null;
  libraryView = libraryProject ? "project" : view === "project" ? "all" : view;
  leaveEditor("library");
  workspaceUI.view();
  void refreshLibrary();
}

function refreshLibrary() {
  if (!rememberDrafts() || !canSaveDraft) {
    workspaceUI.state(!rememberDrafts() ? "ready" : "error");
    return Promise.resolve();
  }
  if (!libraryRequest) {
    libraryRequest = Promise.all([workspace.refresh(), projects.refresh()]).then(() => { workspaceUI.state("ready"); drawWorkspace(); },
      () => workspaceUI.state("error")).finally(() => { libraryRequest = null; });
  }
  return libraryRequest;
}

async function retryLibrary() {
  if (rememberDrafts() && !canSaveDraft) {
    workspaceUI.state("loading");
    try {
      if (forgetPending() && !await forgetDrafts()) throw new Error("Could not remove previously saved copies.");
      await documentStorage.migrate(legacyFallback());
      canSaveDraft = true;
    } catch { workspaceUI.state("error"); return; }
  }
  await refreshLibrary();
}

async function createDocument(kind, draft = null, internal = false) {
  if (!internal && operationPending()) { announce("Wait for the current document action to finish."); return false; }
  if (kind === "word" && fileMode) { announce("Open MdFlow with its Windows launcher to edit Word documents.", true); return; }
  if (kind === "latex" && !draft) {
    draft = await latex.createDraft();
    if (!draft) return;
  }
  const value = draft || (kind === "word" ? { html: "<p></p>", name: "Untitled Word document", template: "modern" }
    : { markdown: "", name: "Untitled Markdown document", template: "modern", autoName: true });
  if (draft && !value.name) value.name = documentKindName(kind) + " document";
  const project = activeWorkspace === "library" ? libraryProject : activeTab ? projects.assigned(activeTab.id) : null;
  const preset = !draft && projects.defaultFor(project);
  const preference = preset && presetSettings(preset, id => templates.get(id));
  const tab = workspace.create(kind, preference ? { ...value, ...preference.settings } : value, { projectId: project });
  if (await activateDocument(tab.id, { internal: true, focus: false })) {
    if (kind === "word") word.focus();
    else if (kind === "latex") latex.focus();
    else editor.focus();
    if (project && await workspace.flush(tab)) { await projects.refresh(); drawWorkspace(); }
    if (preference?.missing) announce("The project template is unavailable. This document uses Modern.", true);
    return true;
  }
  return false;
}

async function finishClosing(id, deleted = false) {
  const ids = workspace.order();
  const index = ids.indexOf(id);
  const tab = workspace.get(id);
  const selected = activeTab?.id === id;
  if (selected) {
    stashDocument();
    activeTab = null;
  }
  if (!deleted) workspace.drop(id);
  tab?.wordState?.view.destroy();
  if (selected) {
    const next = workspace.order()[Math.max(0, index - 1)];
    if (!next || !await activateDocument(next, { internal: true })) leaveEditor("library");
  } else if (!activeTab) get("library-search").focus();
  scheduleSession();
}

async function closeDocument(id) {
  const tab = workspace.get(id);
  if (!tab || operationPending()) return;
  if (latex.building(id)) { announce("Cancel the LaTeX build before closing this tab."); return; }
  if (workspace.dirty(tab)) {
    clearTimeout(tab.timer);
    const decision = await confirmWorkspace({
      title: "Close " + tab.name + "?",
      text: tab.revision ? "Discarding keeps the last saved copy in the library."
        : "This document has no saved copy. Export it or turn on Remember drafts if you want to keep it.",
      apply: canSaveDraft && rememberDrafts() ? "Save and close" : null,
      discard: true,
      async handle(choice) {
        if (choice === "apply" && !await workspace.flush(tab)) throw new Error(saveProblem(tab.error));
        if (choice === "discard") await tab.tail;
      },
    });
    if (decision === "cancel" || !decision) { workspace.schedule(tab); return; }
  }
  await finishClosing(id);
}

async function restoreVersion(entry, backup) {
  const id = entry.documentId || workspaceIds[entry.workspace];
  if (workspace.row(id) && await activateDocument(id, { internal: true, focus: false })) {
    if (!await backup()) return false;
    activeTab.draft = entry.draft;
    activeTab.markdownState = null;
    if (activeTab.kind === "latex") latex.attach(activeTab, true);
    else attachDraft(activeTab);
    workspace.mark(activeTab, entry.draft.name);
  } else {
    await createDocument(entry.workspace, { ...entry.draft }, true);
  }
  announce("Draft version restored.");
  return true;
}

async function libraryAction(row, action) {
  const name = row.name;
  const id = row.id;
  if (action === "rename") {
    const dialog = get("rename-document");
    const form = get("rename-form");
    const field = get("rename-value");
    const error = get("rename-error");
    const submit = form.querySelector('[type="submit"]');
    const cancel = get("rename-cancel");
    field.value = name;
    error.textContent = "";
    form.onsubmit = async event => {
      event.preventDefault();
      if (submit.disabled) return;
      const next = field.value.trim();
      if (!next) { error.textContent = "Enter a document name."; return; }
      if (next === name) { dialog.close(); return; }
      submit.disabled = cancel.disabled = true;
      try {
        await workspace.modify(id, "rename", next);
        const tab = workspace.get(id);
        if (tab?.draft) { tab.draft.name = next; tab.draft.autoName = false; }
        if (tab && activeTab === tab) {
          (tab.kind === "latex" ? get("latex-name") : tab.kind === "word" ? wordName : outputName).value = next;
          fixedName = true;
        }
        dialog.close();
      } catch (reason) { error.textContent = saveProblem(reason); }
      finally { submit.disabled = cancel.disabled = false; }
    };
    dialog.oncancel = event => { if (submit.disabled) event.preventDefault(); };
    cancel.onclick = () => dialog.close();
    dialog.showModal();
    field.select();
    return;
  }
  if (action === "delete") {
    if (latex.building(id)) { announce("Cancel the LaTeX build before deleting this document."); return; }
    await confirmWorkspace({
      title: "Delete " + name + "?",
      text: "The document will be removed from this device and its tab will close. Existing versions may still be available in History.",
      apply: "Delete document",
      async handle() {
        const tab = workspace.get(id);
        await workspace.remove(id);
        studio.remove(id);
        await projects.refresh();
        drawWorkspace();
        tab?.wordState?.view.destroy();
        announce("Document deleted.");
        scheduleSession();
        get("library-search").focus();
      },
    });
    return;
  }
  try {
    if (action === "favorite") await workspace.modify(id, "favorite", !row.favorite);
    else if (action === "duplicate") {
      const title = name.slice(0, 150) + " copy";
      if (!rememberDrafts() && workspace.get(id)?.draft) {
        await createDocument(row.kind, { ...structuredClone(workspace.get(id).draft), name: title });
      } else {
        const copy = await workspace.modify(id, "duplicate", title);
        await projects.refresh();
        await activateDocument(copy.id);
      }
    }
  } catch (error) { announce(saveProblem(error), true); }
}

function wordChanged() {
  if (mountingDocument || activeTab?.kind !== "word") return;
  wordDirty = true;
  updateButtons();
  scheduleDraft();
  pageView.refresh();
}

function updateWordBranding(previous = null) {
  const profile = templates.get(richTemplate.value);
  const defaults = { header: profile?.header || "", footer: profile?.footer || "", pageNumbers: profile?.pageNumbers === true };
  for (const [key, id] of Object.entries(layoutBranding)) {
    const control = get(id);
    const property = key === "pageNumbers" ? "checked" : "value";
    if (!previous || control[property] === previous[key]) control[property] = defaults[key];
  }
  wordBrandingDefaults = defaults;
}

function initializeWord(html, { name, template, imported = false, originalName = "", dirty = false, source = null, sourceDocument = null, toc = false,
  paper = "Letter", orientation = "portrait", header, footer, pageNumbers, tableStyle = "", diagnostics = {} }, state) {
  pageView.reset();
  if (state) word.resume(state);
  else word.load(html);
  wordName.value = name?.slice(0, 160) || "Document";
  richTemplate.value = "modern";
  setOption(richTemplate, template);
  get("word-paper").dataset.template = richTemplate.value;
  wordDiagnostics = diagnostics && typeof diagnostics === "object" ? diagnostics : {};
  const warnings = diagnosticMessages(wordDiagnostics);
  if (imported) warnings.unshift("Imported as editable content. Keep the original for Word-specific layout and markup.");
  const importNote = get("word-import-note");
  importNote.textContent = warnings.join(" ");
  importNote.hidden = !warnings.length;
  if (!state) get("word-canvas").scrollTop = 0;
  wordImported = imported;
  importedName = originalName;
  get("open-docx-note").hidden = !originalName;
  get("open-docx-name").textContent = originalName ? originalName + " is open in Word editor." : "";
  wordDirty = dirty;
  wordSource = typeof source === "string" ? source : null;
  wordSourceDocument = sourceDocument;
  get("word-toc").checked = toc;
  updateWordBranding();
  if (typeof pageNumbers === "boolean") get("word-page-numbers").checked = pageNumbers;
  setOption(get("word-paper-size"), paper);
  setOption(get("word-orientation"), orientation);
  if (typeof header === "string") get("word-header").value = header;
  if (typeof footer === "string") get("word-footer").value = footer;
  setOption(wordTableStyle, tableStyle);
  applyTemplateStyles();
}

async function openWordDraft(getHTML, details, sequence, isCurrent = () => true, replace = null) {
  wordLoading = true;
  wordLoadingSequence = sequence;
  updateButtons();
  announce(details.imported ? "Opening Word file…" : "Preparing the Word editor…");
  try {
    if (details.checkServer) await ensureWordServer();
    const response = await getHTML();
    const html = typeof response === "string" ? response : await response.text();
    if (sequence !== importSequence) return;
    if (!isCurrent()) throw new Error("The workspace changed. Open Word editor again to use the latest draft.");
    const draft = { html, ...details, diagnostics: typeof response === "string" ? {} : readDiagnostics(response) };
    if (replace) {
      if (!await recovery.save("word", "Before replacing the Word draft") || activeTab !== replace || !isCurrent()) return;
      initializeWord(html, draft);
      scheduleDraft();
      word.focus();
    } else await createDocument("word", draft, true);
    announce(details.imported ? `Opened ${details.originalName}.` : "");
    scheduleDraft();
  } catch (error) {
    if (sequence === importSequence) announce(error.message, true);
  } finally {
    if (wordLoadingSequence === sequence) {
      wordLoading = false;
      updateButtons();
    }
  }
}

function handoffSource(draft) {
  const { markdown, name, images, template, tableStyle, paper, orientation, header, footer, pageNumbers, toc } = draft;
  const data = [markdown, name, template, tableStyle, templates.get(template),
    Object.keys(images).sort().map(key => [key, images[key]])];
  const publishing = [paper, orientation, header, footer, pageNumbers, toc];
  if (publishing.some(value => value !== undefined)) data.push(publishing);
  return JSON.stringify(data);
}

async function createWordFromMarkdown({ replace = false } = {}) {
  if (wordLoading || handoffPending) return;
  const from = activeTab;
  const markdownTab = from?.kind === "markdown" ? from : workspace.get(lastOpened.markdown);
  const snapshot = markdownTab === from ? captureDraft("markdown") : markdownTab?.draft;
  if (!snapshot || snapshot.starter || !snapshot.markdown.trim()) {
    if (replace) announce("Open a Markdown document with content first.", true);
    else {
      const last = workspace.get(lastOpened.word);
      if (last) await activateDocument(last.id);
      else await createDocument("word");
    }
    return;
  }
  handoffPending = true;
  const initialSequence = importSequence;
  const signature = handoffSource(snapshot);
  const isCurrent = () => activeTab === from &&
    handoffSource(markdownTab === from ? captureDraft("markdown") : markdownTab.draft) === signature;
  try {
    const digest = await crypto.subtle.digest("SHA-256", encoder.encode(signature));
    const origin = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
    if (initialSequence !== importSequence || !isCurrent()) return;
    if (!replace) {
      const existing = workspace.order().map(id => workspace.get(id)).find(tab =>
        tab.kind === "word" && tab.draft?.sourceDocument === markdownTab.id && tab.draft?.source === origin);
      if (existing) { await activateDocument(existing.id, { internal: true }); return; }
    }
    const { markdown, images, name, template, tableStyle, paper, orientation, header, footer, pageNumbers, toc } = snapshot;
    await openWordDraft(() => request("preview", { markdown, images }),
      { name, template, tableStyle, paper, orientation, header, footer, pageNumbers, toc, source: origin, sourceDocument: markdownTab.id, checkServer: true },
      ++importSequence, isCurrent, replace ? from : null);
  } catch (error) {
    if (initialSequence === importSequence) announce(error.message, true);
  } finally {
    handoffPending = false;
  }
}

function applyFormatting(format) {
  const { doc, selection } = editor.state;
  const { from, to } = selection.main;
  if (format === "heading" || format === "list") {
    const firstLine = doc.lineAt(from);
    const lastLine = doc.lineAt(Math.max(from, to - 1));
    const prefix = format === "heading" ? "## " : "- ";
    const existing = format === "heading" ? /^#{1,6}[ \t]+/ : /^[-*+][ \t]+/;
    const selectedLines = doc.sliceString(firstLine.from, lastLine.to).split("\n");
    const remove = selectedLines.every((line) => existing.test(line));
    const insert = selectedLines.map((line) => remove ? line.replace(existing, "") : prefix + line.replace(existing, "")).join("\n");
    editor.dispatch({
      changes: { from: firstLine.from, to: lastLine.to, insert },
      selection: { anchor: firstLine.from + (remove ? 0 : prefix.length), head: firstLine.from + insert.length },
      scrollIntoView: true,
      userEvent: "input.format",
    });
  } else {
    const selected = doc.sliceString(from, to);
    const text = selected.trim();
    const contentFrom = text ? from + selected.length - selected.trimStart().length : from;
    const contentTo = contentFrom + text.length;
    const mark = format === "bold" ? "**" : "*";
    const link = format === "link";
    const insert = link ? `[${text || "Link text"}](https://)` : `${mark}${text}${mark}`;
    const start = contentFrom + (link ? 1 : mark.length);
    const anchor = link && text ? contentFrom + text.length + 3 : start;
    const head = link ? (text ? contentFrom + insert.length - 1 : start + "Link text".length) : start + text.length;
    editor.dispatch({
      changes: { from: contentFrom, to: contentTo, insert },
      selection: { anchor, head },
      scrollIntoView: true,
      userEvent: "input.format",
    });
  }
  editor.focus();
  return true;
}

async function readFile(file) {
  if (!file) return;
  if (wordLoading) {
    announce("Wait for the current Word file to finish opening.");
    return;
  }
  const sequence = ++importSequence;
  if (/\.(?:tex|zip)$/i.test(file.name)) {
    try {
      const draft = await latex.importFile(file);
      if (draft && sequence === importSequence) await createDocument("latex", draft, true);
    } catch (error) {
      if (sequence === importSequence) announce(error.message, true);
    }
    return;
  }
  if (/\.docx$/i.test(file.name)) {
    if (fileMode) {
      announce("Open the app from its Windows launcher to import Word files.", true);
      return;
    }
    if (file.size > wordLimit) {
      announce("Choose a Word file up to 10 MB.", true);
      return;
    }
    return openWordDraft(() => request("word/import", file), {
      name: `${file.name.slice(0, -5).slice(0, 93)}-edited`,
      originalName: file.name,
      template: editingWord ? richTemplate.value : wordTemplate.value,
      imported: true,
      checkServer: true,
    }, sequence);
  }
  if (!fileExtension.test(file.name)) {
    announce("Choose a Markdown, Word, TeX, or LaTeX source ZIP file.", true);
    return;
  }
  if (file.size > limit) {
    announce("Use a Markdown file up to 2 MB.", true);
    return;
  }
  try {
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (sequence !== importSequence) return;
    const bom = bytes[0] === 255 && bytes[1] === 254 ? "utf-16le" :
      bytes[0] === 254 && bytes[1] === 255 ? "utf-16be" : "utf-8";
    const text = new TextDecoder(bom, { fatal: true }).decode(bytes);
    if (text.includes("\0")) throw new Error("Invalid text");
    await createDocument("markdown", { markdown: text, name: file.name.replace(fileExtension, ""), template: "modern" }, true);
    announce(`Opened ${file.name}.`);
  } catch {
    if (sequence === importSequence) announce("This file could not be read. Save it as UTF-8 text and try again.", true);
  }
}

function safeFilename(value, extension, stripExtension = true) {
  let base = value.trim();
  if (stripExtension) base = base.replace(/\.(?:docx|md|markdown|pdf|html?|txt|tex|zip)$/i, "");
  let filename = Array.from(base
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, "-")).slice(0, 100).join("");
  filename = filename.replace(/[. ]+$/g, "") || "Document";
  if (/^(con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])(?:\.|$)/i.test(filename)) filename = `_${filename}`;
  return `${filename}.${extension}`;
}

function downloadFile(blob, filename, showStatus = true) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
  if (showStatus) announce(`Download started for ${filename}.`);
}

async function exportDocument(format, extra = {}) {
  const selected = exportButtons.find((button) => button.dataset.export === format);
  if (!selected || selected.disabled) return;
  downloadMenu.open = false;
  const name = editingWord ? wordName.value : outputName.value;
  const filename = safeFilename(name, formatExtensions[format]);
  if (!editingWord && format === "markdown") {
    downloadFile(new Blob([editor.state.doc.toString()], { type: "text/markdown;charset=utf-8" }), filename);
    return;
  }
  busy = true;
  updateButtons();
  downloadLabel.textContent = "Preparing…";
  announce("");
  try {
    const text = editor.state.doc.toString();
    const source = editingWord
      ? richPayload()
      : { markdown: text, images: matchingImages(text), ...templatePayload(wordTemplate.value), ...markdownPublishing,
        tableStyle: markdownTableStyle.value || undefined };
    await ensureWordServer();
    const response = await request("export", { ...source, ...extra, format, title: name });
    const warning = diagnosticMessages(readDiagnostics(response)).join(" ");
    downloadFile(await response.blob(), filename, !warning);
    if (warning) announce("Downloaded " + filename + ". " + warning);
  } catch (error) {
    if (connectionLost) setPreviewState("error");
    announce(error.message, true);
  } finally {
    busy = false;
    downloadLabel.textContent = "Export";
    updateButtons();
  }
}

function openImageDialog(reference = null) {
  imageDialogVersion++;
  imageReference = reference;
  get("image-form").reset();
  get("image-error").hidden = true;
  get("image-heading").textContent = reference === null ? "Insert image" : "Attach image file";
  get("image-submit").textContent = reference === null ? "Insert image" : "Attach file";
  get("image-reference").hidden = reference === null;
  get("image-reference").textContent = reference || "";
  get("image-alt-field").hidden = reference !== null;
  imageDialog.showModal();
}

function imagePath(file, extension, uri, reserved = new Set()) {
  const stem = file.name.replace(/\.[^.]+$/, "").toLowerCase()
    .replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 48) || "image";
  let target = `images/${stem}.${extension}`;
  for (let index = 2; reserved.has(target) || (markdownImages[target] && markdownImages[target] !== uri); index++) {
    target = `images/${stem}-${index}.${extension}`;
  }
  return target;
}

function imageBudget(attachments) {
  return Object.keys(attachments).length <= 20
    && [...new Set(Object.values(attachments))].reduce((sum, value) => sum + value.length * .75, 0) <= 12 * 1024 * 1024;
}

function pasteMarkdownPictures(event, view) {
  const data = event.clipboardData;
  if (!data || !data.types.some(type => ["text/html", "text/markdown", "Files"].includes(type))) return false;
  const explicit = data.getData("text/markdown");
  const plain = explicit || data.getData("text/plain");
  let pictures, rich, useRich;
  try {
    rich = sanitizeClipboard(data.getData("text/html"));
    pictures = clipboardPictures(data, rich);
    useRich = !explicit && preferRichClipboard(plain, rich);
  } catch { return false; }
  if (!pictures.length && !useRich && !explicit) return false;
  const reserved = new Set(pendingClipboardImages);
  for (const picture of pictures) {
    const file = picture.file || { name: "pasted-image" };
    picture.target = imagePath(file, file.type === "image/jpeg" ? "jpg" : "png", undefined, reserved);
    reserved.add(picture.target);
  }
  let text;
  try {
    text = (useRich && renderClipboardMarkdown(rich, pictures))
      || (pictures.length ? insertPictureReferences(plain, pictures) : plain);
  } catch { return false; }
  if (!text) return false;
  view.dispatch(view.state.replaceSelection(text), { annotations: isolateHistory.of("full"), userEvent: "input.paste" });
  if (pictures.length) {
    for (const picture of pictures) pendingClipboardImages.add(picture.target);
    void attachClipboardPictures(pictures, markdownImages);
  }
  return true;
}

async function attachClipboardPictures(pictures, attachmentStore) {
  let omitted = false;
  try {
    for (const { file, target } of pictures) {
      if (!file) continue;
      try {
        const { uri } = await readLocalImage(file);
        if (markdownImages !== attachmentStore) return;
        if (!imageBudget({ ...matchingImages(editor.state.doc.toString()), [target]: uri })) {
          omitted = true;
          continue;
        }
        attachmentStore[target] = uri;
      } catch {
        omitted = true;
      }
    }
  } finally {
    for (const picture of pictures) pendingClipboardImages.delete(picture.target);
  }
  if (markdownImages !== attachmentStore) return;
  updateEditor(true);
  scheduleDraft();
  if (omitted) announce("Some images could not be attached. Use Missing images to add a supported file.", true);
}

async function applyImage(event) {
  event.preventDefault();
  if (imagePending) return;
  const submit = get("image-submit");
  const errorNote = get("image-error");
  const reference = imageReference;
  const version = imageDialogVersion;
  const inWord = editingWord;
  const alt = get("image-alt").value.trim();
  imagePending = true;
  submit.disabled = true;
  errorNote.hidden = true;
  try {
    const file = get("image-file").files[0];
    const { uri, extension } = await readLocalImage(file);
    if (!imageDialog.open || version !== imageDialogVersion) return;
    if (inWord) {
      word.insertImage(uri, alt);
    } else {
      const target = reference ?? imagePath(file, extension, uri);
      const text = editor.state.doc.toString();
      const attached = { ...matchingImages(text), [target]: uri };
      if (!imageBudget(attached)) {
        throw new Error("Use up to 20 images and 12 MB of images per draft.");
      }
      markdownImages[target] = uri;
      if (reference === null) {
        const { from, to } = editor.state.selection.main;
        const label = alt.replace(/[\\[\]]/g, "\\$&");
        const markdown = `![${label}](${target})`;
        editor.dispatch({ changes: { from, to, insert: markdown }, selection: { anchor: from + markdown.length } });
      }
      updateEditor(true);
      scheduleDraft();
    }
    imageDialog.close();
    if (inWord) word.focus();
    else editor.focus();
    announce(reference === null ? "Image inserted." : "Image attached.");
  } catch (error) {
    if (version === imageDialogVersion) {
      errorNote.textContent = error.message;
      errorNote.hidden = false;
    }
  } finally {
    imagePending = false;
    submit.disabled = false;
  }
}

async function copyMarkdown() {
  try {
    await navigator.clipboard.writeText(editor.state.doc.toString());
    announce("Markdown copied.");
  } catch {
    showPane(0);
    editor.dispatch({ selection: { anchor: 0, head: editor.state.doc.length } });
    editor.focus();
    announce("Markdown selected. Press Ctrl+C to copy.");
  }
}

openFile.addEventListener("click", () => activeWorkspace === "converter" ? converter.choose() : fileInput.click());
fileInput.addEventListener("change", () => {
  readFile(fileInput.files[0]);
  fileInput.value = "";
});
outputName.addEventListener("input", () => { fixedName = true; scheduleDraft(); });
clear.addEventListener("click", async () => {
  importSequence++;
  if (!await recovery.save("markdown", "Before clearing Markdown")) return;
  markdownImages = Object.create(null);
  replaceSource(editor.state.doc.length ? "" : example);
  announce("");
  editor.focus();
});
for (const button of exportButtons) {
  button.addEventListener("click", () => {
    const format = button.dataset.export;
    if (format !== "pdf") {
      exportDocument(format);
      return;
    }
    downloadMenu.open = false;
    const root = editingWord ? get("word-paper") : preview;
    const layout = editingWord ? wordLayout() : markdownPublishing;
    get("pdf-paper").value = layout.paper || "Letter";
    get("pdf-orientation").value = layout.orientation || "portrait";
    get("wide-table-hint").hidden = !Array.from(root.querySelectorAll("tr")).some((row) => row.cells.length >= 8);
    pdfDialog.showModal();
  });
}
for (const button of downloadMenu.querySelectorAll("[data-latex-export]")) {
  button.onclick = async () => {
    if (activeWorkspace !== "latex" || button.disabled) return;
    downloadMenu.open = false;
    const title = latex.capture().name.replace(/\.tex$/i, "");
    try {
      await latex.exportFile(button.dataset.latexExport,
        (extension, suffix = "") => safeFilename((suffix ? Array.from(title).slice(0, 100 - suffix.length).join("") : title) + suffix, extension));
    }
    catch (error) { announce(error.message, true); }
  };
}
const topMenus = [documentMore, downloadMenu, get("new-document-menu")];
for (const menu of topMenus) {
  menu.addEventListener("toggle", () => {
    if (!menu.open) return;
    for (const other of topMenus) {
      if (other !== menu) other.open = false;
    }
    if (activeWorkspaceMenu) activeWorkspaceMenu.open = false;
  });
  menu.addEventListener("keydown", event => {
    if (event.key !== "Escape" || !menu.open) return;
    event.preventDefault();
    menu.open = false;
    menu.querySelector("summary").focus();
  });
}
documentMore.addEventListener("click", event => {
  if (event.target.closest("button")) documentMore.open = false;
});
get("load-sample").addEventListener("change", () => { documentMore.open = false; });

const workspaceMenus = Array.from(document.querySelectorAll(".app-main details")).filter(menu =>
  menu.querySelector(":scope > .word-popover"));
const appMain = get("app-main");
let activeWorkspaceMenu = null;

function positionWorkspaceMenu() {
  if (!activeWorkspaceMenu?.open) return;
  const anchor = activeWorkspaceMenu.querySelector("summary").getBoundingClientRect();
  const panel = activeWorkspaceMenu.querySelector(":scope > .word-popover");
  const bounds = appMain.getBoundingClientRect();
  if (anchor.bottom < bounds.top || anchor.top > bounds.bottom) {
    activeWorkspaceMenu.open = false;
    return;
  }
  const inset = 8;
  const gap = 4;
  panel.style.maxHeight = "";
  const width = panel.offsetWidth;
  const naturalHeight = panel.offsetHeight;
  const above = anchor.top - bounds.top - inset - gap;
  const below = bounds.bottom - anchor.bottom - inset - gap;
  const opensUp = naturalHeight > below && above > below;
  const height = Math.min(naturalHeight, Math.max(0, opensUp ? above : below));
  panel.style.maxHeight = `${height}px`;
  panel.style.left = `${Math.max(bounds.left + inset, Math.min(anchor.left, bounds.right - width - inset))}px`;
  panel.style.top = `${opensUp ? anchor.top - gap - height : anchor.bottom + gap}px`;
}

for (const menu of workspaceMenus) {
  menu.addEventListener("toggle", () => {
    if (!menu.open) {
      if (activeWorkspaceMenu === menu) activeWorkspaceMenu = null;
      return;
    }
    for (const topMenu of topMenus) topMenu.open = false;
    if (activeWorkspaceMenu && activeWorkspaceMenu !== menu) activeWorkspaceMenu.open = false;
    activeWorkspaceMenu = menu;
    positionWorkspaceMenu();
  });
  menu.addEventListener("keydown", event => {
    if (event.key !== "Escape" || !menu.open || event.defaultPrevented) return;
    event.preventDefault();
    const section = event.target.closest(".editor-tool-section[open]");
    if (section) {
      section.open = false;
      section.querySelector("summary").focus();
      return;
    }
    menu.open = false;
    menu.querySelector("summary").focus();
  });
  for (const section of menu.querySelectorAll(".editor-tool-section")) {
    section.addEventListener("toggle", () => {
      if (activeWorkspaceMenu === menu) positionWorkspaceMenu();
    });
  }
}
document.addEventListener("pointerdown", event => {
  for (const menu of topMenus) {
    if (menu.open && !menu.contains(event.target)) menu.open = false;
  }
  if (activeWorkspaceMenu?.open && !activeWorkspaceMenu.contains(event.target)) activeWorkspaceMenu.open = false;
});
for (const id of ["markdown-format", "word-format"]) {
  const menu = get(id);
  menu.addEventListener("click", event => {
    if (event.target.closest("button") && !menu.contains(document.activeElement)) menu.open = false;
  });
}
get("markdown-more").addEventListener("change", () => { get("markdown-format").open = false; });
window.addEventListener("resize", positionWorkspaceMenu);
appMain.addEventListener("scroll", positionWorkspaceMenu, { passive: true });

get("pdf-form").addEventListener("submit", (event) => {
  event.preventDefault();
  pdfDialog.close();
  const layout = { paper: get("pdf-paper").value, orientation: get("pdf-orientation").value };
  if (editingWord) {
    const changed = get("word-paper-size").value !== layout.paper || get("word-orientation").value !== layout.orientation;
    get("word-paper-size").value = layout.paper;
    get("word-orientation").value = layout.orientation;
    if (changed) wordChanged();
  }
  exportDocument("pdf", layout);
});
for (const button of document.querySelectorAll("[data-close]")) {
  button.addEventListener("click", () => get(button.dataset.close).close());
}
get("markdown-image").addEventListener("click", () => openImageDialog());
get("word-image").addEventListener("click", () => openImageDialog());
get("image-form").addEventListener("submit", applyImage);
get("copy-source").addEventListener("click", copyMarkdown);
retry.addEventListener("click", async () => {
  if (editingWord) {
    try {
      await ensureWordServer();
      announce("Converter connected. You can download the Word draft.");
    } catch (error) {
      announce(error.message, true);
    }
    return;
  }
  if (canConvert) {
    updateEditor(true);
    return;
  }
  try {
    await request("preview", { markdown: "" });
    updateEditor();
  } catch (error) {
    announce(error.message, true);
  }
});
get("find").addEventListener("click", () => openSearchPanel(editor));
for (const button of document.querySelectorAll("[data-format]")) {
  button.addEventListener("click", () => applyFormatting(button.dataset.format));
}

wordTemplate.addEventListener("change", () => {
  clearTemplateWarning();
  preview.dataset.template = wordTemplate.value;
  applyTemplateStyles();
  scheduleDraft();
});
markdownTableStyle.addEventListener("change", () => {
  applyTemplateStyles();
  scheduleDraft();
});
function openEditorKind(kind) {
  const last = workspace.get(lastOpened[kind]) || workspace.order().map(id => workspace.get(id)).find(tab => tab.kind === kind);
  if (last) return activateDocument(last.id);
  if (kind === "markdown") return createDocument(kind, { markdown: example, name: "Project handoff", starter: true, template: "modern" });
  return createDocument(kind);
}
switchWord.addEventListener("click", () => void createWordFromMarkdown());
get("workspace-word").addEventListener("click", () => {
  if (activeWorkspace === "markdown") void createWordFromMarkdown();
  else void openEditorKind("word");
});
get("workspace-markdown").addEventListener("click", () => void openEditorKind("markdown"));
get("workspace-latex").addEventListener("click", () => void openEditorKind("latex"));
get("workspace-converter").addEventListener("click", () => {
  if (!operationPending()) leaveEditor("converter");
});
get("replace-word").addEventListener("click", () => void createWordFromMarkdown({ replace: true }));
get("new-word").addEventListener("click", () => void createDocument("word"));
wordName.addEventListener("input", wordChanged);
get("word-toc").addEventListener("change", wordChanged);
get("word-page-numbers").addEventListener("change", wordChanged);
for (const id of ["word-paper-size", "word-orientation", "word-header", "word-footer"]) get(id).addEventListener("input", wordChanged);
wordTableStyle.addEventListener("change", () => {
  applyTemplateStyles();
  wordChanged();
});
richTemplate.addEventListener("change", () => {
  clearTemplateWarning();
  get("word-paper").dataset.template = richTemplate.value;
  updateWordBranding(wordBrandingDefaults);
  applyTemplateStyles();
  wordChanged();
});
function setMarkdownOutline(visible) {
  outline.hidden = !visible;
  outlineToggle.setAttribute("aria-expanded", String(visible));
}

outlineToggle.addEventListener("click", () => {
  const visible = outline.hidden;
  if (visible) inspector.close();
  setMarkdownOutline(visible);
  if (visible) (outlineList.querySelector("button") || outline).focus({ preventScroll: true });
});
outline.addEventListener("keydown", event => {
  if (event.key !== "Escape") return;
  event.stopPropagation();
  setMarkdownOutline(false);
  outlineToggle.focus({ preventScroll: true });
});
get("inspector-toggle").addEventListener("click", () => {
  if (get("inspector-toggle").getAttribute("aria-expanded") === "true") setMarkdownOutline(false);
});
preview.addEventListener("click", (event) => {
  const link = event.target.closest?.('a[href^="#"]');
  if (!link) return;
  event.preventDefault();
  const id = link.getAttribute("href").slice(1);
  const target = document.getElementById(id);
  if (target && preview.contains(target)) jumpToHeading(target);
});

for (const destination of [source, wordWorkspace]) {
  destination.addEventListener("dragover", (event) => {
    if (!event.dataTransfer.types.includes("Files")) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "copy";
    destination.setAttribute("data-dragging", "");
  }, true);
  destination.addEventListener("dragleave", (event) => {
    if (!destination.contains(event.relatedTarget)) destination.removeAttribute("data-dragging");
  });
  destination.addEventListener("drop", (event) => {
    if (!event.dataTransfer.types.includes("Files")) return;
    event.preventDefault();
    event.stopPropagation();
    destination.removeAttribute("data-dragging");
    if (event.dataTransfer.files.length > 1) {
      announce("Drop one file at a time.", true);
      return;
    }
    readFile(event.dataTransfer.files[0]);
  }, true);
}

for (const [index, control] of viewControls.entries()) {
  control.addEventListener("click", () => selectMarkdownView(markdownViews[index]));
}
narrowScreen.addEventListener("change", () => {
  if (activeWorkspace !== "markdown") return;
  captureMarkdownScroll();
  applyMarkdownView();
});
get("skip-editor").addEventListener("click", (event) => {
  event.preventDefault();
  if (activeWorkspace === "converter") {
    converter.focus();
    return;
  }
  if (activeWorkspace === "library") { get("library-search").focus(); return; }
  if (activeWorkspace === "latex") { latex.focus(); return; }
  if (editingWord) {
    word.focus();
    return;
  }
  showPane(0);
  editor.focus();
});

get("settings").addEventListener("click", () => settings.showModal());
get("close-settings").addEventListener("click", () => settings.close());
for (const button of document.querySelectorAll("[data-library]")) {
  button.onclick = () => showLibrary(button.dataset.library);
}
for (const button of document.querySelectorAll("[data-new-kind]")) {
  button.onclick = () => {
    get("new-document-menu").open = false;
    void createDocument(button.dataset.newKind);
  };
}
get("new-tab").onclick = () => void createDocument("markdown");
get("rail-toggle").onclick = () => {
  const open = get("workspace-rail").classList.toggle("rail-open");
  get("rail-toggle").setAttribute("aria-expanded", String(open));
};
function moveTab(direction, edge) {
  const ids = workspace.order();
  if (!ids.length) return;
  const current = ids.indexOf(activeTab?.id);
  const index = edge === "Home" ? 0 : edge === "End" ? ids.length - 1
    : current < 0 ? (direction > 0 ? 0 : ids.length - 1) : (current + direction + ids.length) % ids.length;
  void activateDocument(ids[index]);
}

const openCommands = setupCommands(() => {
  const items = [];
  const add = (label, icon, run, hint) => items.push({ label, icon, run, hint, group: "Commands" });
  add("New Markdown document", "code", () => void createDocument("markdown"));
  if (!fileMode) add("New Word document", "page", () => void createDocument("word"));
  add("New LaTeX document", "latex", () => void createDocument("latex"));
  add("Open file", "folder", () => fileInput.click());
  add("Show document library", "library", () => showLibrary("all"));
  if (studio.available) add("AI Studio settings", "settings", studio.openSettings);
  if (workspace.order().length > 1) {
    add("Next document tab", "arrow", () => moveTab(1), "Ctrl Tab");
    add("Previous document tab", "arrow", () => moveTab(-1), "Ctrl Shift Tab");
  }
  if (activeTab) {
    if (studio.enabled()) add("Toggle Assistant", "assistant", () => studio.open(), "Ctrl Shift I");
    if (activeTab.kind === "latex") add("Compile LaTeX document", "latex", () => void latex.compile(), "Ctrl Enter");
    add("Close current tab", "close", () => void closeDocument(activeTab.id));
    if (canSaveDraft && rememberDrafts()) add("Save current document", "check", async () => {
      const tab = activeTab;
      if (!await workspace.flush(tab)) announce(saveProblem(tab.error), true);
    });
    if (activeTab.kind === "markdown") add("Open Inspector", "search", () => get("inspector-toggle").click());
    if (!downloadMenu.hidden) add("Export current document", "download", () => { downloadMenu.open = true; download.focus(); });
  }
  const documents = [...workspace.rows()].sort((a, b) => b.updatedAt - a.updatedAt);
  return [...documents.map(row => ({ label: row.name, icon: row.kind === "word" ? "page" : row.kind === "latex" ? "latex" : "code",
    group: "Documents", hint: documentKindName(row.kind), run: () => void activateDocument(row.id) })), ...items];
});

document.addEventListener("keydown", event => {
  if (document.querySelector("dialog[open]")) return;
  if (!event.defaultPrevented && activeWorkspace === "latex" && (event.ctrlKey || event.metaKey) && event.key === "Enter") {
    event.preventDefault();
    void latex.compile();
    return;
  }
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k" && !event.shiftKey) {
    event.preventDefault();
    openCommands();
    return;
  }
  if (event.key === "Escape" && get("workspace-rail").classList.contains("rail-open")) {
    closeRail();
    get("rail-toggle").focus();
  }
  const focusedTab = event.target.closest("#document-tabs [role=tab]");
  if (event.ctrlKey && event.key === "Tab" || focusedTab && ["ArrowRight", "ArrowLeft", "Home", "End"].includes(event.key)) {
    if (!workspace.order().length) return;
    event.preventDefault();
    moveTab(event.shiftKey || event.key === "ArrowLeft" ? -1 : 1, event.key);
  }
});
for (const control of [themeInput, solidSurfaces, fontInput, sizeInput, wrapInput, linesInput]) {
  control.addEventListener("change", () => { applyPreferences(); savePreferences(); });
}
rememberInput.addEventListener("change", async () => {
  const enabled = rememberInput.checked;
  if (!enabled && rememberDraftsPreference()) {
    rememberInput.checked = true;
    const decision = await confirmWorkspace({
      title: "Turn off Remember drafts?",
      text: "This removes saved documents, projects, presets, and history from this device. Open documents stay available until you close them. Templates saved separately in Settings are kept.",
      apply: "Turn off and remove saved copies",
      async handle() { await Promise.all(workspace.order().map(id => workspace.open(id))); },
    });
    if (decision !== "apply") return;
    rememberInput.checked = false;
  }
  canSaveDraft = false;
  clearTimeout(sessionTimer);
  savePreferences();
  saveState("");
  if (!enabled) {
    studio.clearChats();
    try { localStorage.setItem(forgetKey, "pending"); } catch { /* Still try clearing IndexedDB. */ }
  }
  pendingPreferences++;
  preferenceWrites = preferenceWrites.catch(() => {}).then(async () => {
    if (!enabled) { await forgetDrafts(); return; }
    if (!rememberDrafts()) return;
    try {
      if (forgetPending() && !await forgetDrafts()) { saveState("failed"); return; }
      await workspace.drain();
      await documentStorage.migrate(legacyFallback());
      if (!rememberDrafts()) return;
      canSaveDraft = true;
      await refreshLibrary();
    } catch (error) {
      saveState("failed", error);
      return;
    }
    try { await recovery.remember(); }
    catch { settingsProblem("Could not update saved recovery history."); }
    if (rememberDrafts()) await saveDraft();
  }).finally(() => pendingPreferences--);
});
window.addEventListener("storage", ({ key }) => {
  if (key !== preferenceKey || !rememberInput.checked || rememberDrafts()) return;
  rememberInput.checked = false;
  studio.clearChats();
  canSaveDraft = false;
  clearTimeout(sessionTimer);
  void Promise.all([workspace.drain(), recovery.drain()]).then(() => {
    if (rememberDrafts()) return;
    workspace.forget();
    recovery.forget();
    void projects.refresh().then(() => {
      if (libraryProject) showLibrary("all", null, true);
      drawWorkspace();
    });
  });
  saveState("");
});
systemDark.addEventListener("change", applyTheme);
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "hidden") saveDraft();
});
window.addEventListener("pagehide", saveDraft);
const desktopHost = window.chrome?.webview;
let resumeAfterClose;
desktopHost?.addEventListener("message", async ({ data }) => {
  if (data?.type === "resume-after-close") {
    resumeAfterClose?.();
    resumeAfterClose = undefined;
    return;
  }
  if (data?.type !== "flush-before-close") return;
  const shell = document.querySelector(".app-shell");
  const previousInert = shell.inert;
  const previousFocus = document.activeElement;
  shell.inert = true;
  resumeAfterClose = () => {
    shell.inert = previousInert;
    if (previousFocus?.isConnected) previousFocus.focus();
  };
  const ready = !operationPending() && !latex.building() && (rememberInput.checked ? await saveDraft()
    : !workspace.order().some(id => workspace.dirty(workspace.get(id))));
  desktopHost.postMessage({ type: "draft-flushed", ready });
});

setOption(themeInput, preferences.theme);
solidSurfaces.checked = preferences.solidSurfaces === true;
applyTheme();
setOption(fontInput, preferences.font);
setOption(sizeInput, preferences.size);
wrapInput.checked = preferences.wrap !== false;
linesInput.checked = preferences.lines !== false;
rememberInput.checked = preferences.remember === true;
rememberInput.disabled = fileMode;
if (fileMode) get("draft-detail").textContent = "Open the app from the Windows launcher to remember a draft.";
function legacyFallback() {
  if (!rememberDrafts()) return {};
  const markdown = readStorage(draftKey);
  const word = readStorage(wordDraftKey);
  return { markdown: typeof markdown.markdown === "string" ? markdown : null,
    word: typeof word.html === "string" ? word : null };
}

function forgetPending() {
  try { return localStorage.getItem(forgetKey) === "pending"; }
  catch { return false; }
}

async function initializeWorkspace() {
  const shell = document.querySelector(".app-shell");
  shell.inert = true;
  let recoveryWarning = "";
  if (!fileMode) await templates.load();
  if (!fileMode && !rememberInput.checked && forgetPending()) await forgetDrafts();
  applyPreferences();
  setWorkspace("library");
  if (rememberDrafts()) {
    try {
      await documentStorage.migrate(legacyFallback());
      await workspace.refresh();
      const { session, legacyWorkspace } = await documentStorage.readSession();
      canSaveDraft = true;
      await projects.refresh();
      workspaceUI.state("ready");
      const prior = session || {
        open: [workspaceIds.markdown, workspaceIds.word].filter(id => workspace.row(id)),
        active: workspaceIds[legacyWorkspace], view: legacyWorkspace === "converter" ? "converter" : "editor", sort: "edited",
      };
      workspace.restore(prior.open);
      for (const id of workspace.order()) workspace.get(id).sessionView = prior.views?.[id];
      libraryProject = prior.view === "project" && projects.find(prior.projectId) ? prior.projectId : null;
      libraryView = libraryProject ? "project" : ["all", "recent", "favorites"].includes(prior.view) ? prior.view : "all";
      librarySort = prior.sort;
      workspaceUI.sort(librarySort);
      if (prior.view === "converter") setWorkspace("converter");
      else if (prior.view === "editor" && workspace.order().length) {
        const id = workspace.get(prior.active) ? prior.active : workspace.order()[0];
        if (await activateDocument(id, { internal: true, focus: false }) && !activeTab.missingAssets.length) {
          announce("Restored your saved drafts.");
        }
      } else setWorkspace("library");
      try { await recovery.load(); }
      catch { recoveryWarning = "Saved draft history couldn’t be read."; }
    } catch (error) {
      recoveryWarning = "Saved drafts couldn’t be read. Changes will stay in this session. Export a copy before closing.";
      workspaceUI.state("error");
      if (error.name !== "BlockedError" && error.name !== "TimeoutError") {
        const [saved] = await Promise.all([loadDrafts().catch(() => null), recovery.loadLegacy().catch(() => {})]);
        const rich = saved?.word || recoveredWord, markdown = saved?.markdown || recovered;
        const candidates = [];
        if (typeof markdown.markdown === "string") candidates.push(workspace.recover("markdown", markdown));
        if (typeof rich.html === "string") candidates.push(workspace.recover("word", rich));
        const target = candidates.find(tab => tab.kind === saved?.workspace) || candidates[0];
        if (target) await activateDocument(target.id, { internal: true, focus: false });
      }
    }
  } else workspaceUI.state("ready");
  shell.inert = false;
  if (!fileMode) {
    try { await ensureWordServer(); }
    catch (error) { announce(error.message, true); }
  }
  if (activeWorkspace === "markdown") updateEditor(true);
  if (recoveryWarning) { settingsProblem(recoveryWarning); announce(recoveryWarning, true); }
}

initializeWorkspace();
