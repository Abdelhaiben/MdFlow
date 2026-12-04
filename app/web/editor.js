import { minimalSetup } from "codemirror";
import { isolateHistory } from "@codemirror/commands";
import { markdown } from "@codemirror/lang-markdown";
import { HighlightStyle, syntaxHighlighting } from "@codemirror/language";
import { openSearchPanel, search, searchKeymap } from "@codemirror/search";
import { Compartment, EditorState, Prec } from "@codemirror/state";
import { EditorView, highlightActiveLine, highlightActiveLineGutter, keymap, lineNumbers } from "@codemirror/view";
import { tags } from "@lezer/highlight";
import { createWordEditor } from "./word-editor.js";
import { deleteDrafts, loadDrafts, storeDrafts } from "./draft-storage.js";
import { readLocalImage } from "./local-images.js";
import { clipboardPictures, insertPictureReferences } from "./clipboard-images.js";
import { setupConverter } from "./file-converter.js";
import { diffLines } from "diff";
import { setupRecovery } from "./recovery.js";
import { setupMarkdownTools, cleanAIFraming, cleanMarkdown } from "./markdown-tools.js";
import { setupPageView } from "./page-view.js";
import { setupTemplates } from "./templates.js";
import { createMarkdownSearch } from "./markdown-search.js";
import { setupUpdates } from "./updates.js";
import { setupSplitPane } from "./split-pane.js";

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
const fontInput = get("editor-font");
const sizeInput = get("editor-size");
const wrapInput = get("editor-wrap");
const linesInput = get("editor-lines");
const rememberInput = get("remember-draft");
const tabs = [get("edit-tab"), get("preview-tab")];

const fileMode = location.protocol === "file:";
const narrowScreen = matchMedia("(max-width: 850px)");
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
let draftTimer;
let activePane = 0;
let importSequence = 0;
let renderedText = null;
let editingWord = false;
let activeWorkspace = "markdown";
let wordDirty = false;
let wordImported = false;
let wordSource = null;
let wordRevision = 0;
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

const editor = new EditorView({
  doc: typeof recovered.markdown === "string" ? recovered.markdown : example,
  parent: editorMount,
  extensions: [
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
      if (update.docChanged) {
        markdownIsStarter = false;
        announce("");
        updateEditor();
        scheduleDraft();
      }
    }),
  ],
});
const word = createWordEditor({ onChange: wordChanged, styleNonce });
const recovery = setupRecovery({ capture: captureDraft, restore: restoreDraft,
  persistent: () => !fileMode && rememberInput.checked, report: announce });
const markdownTools = setupMarkdownTools({ editor, preview: previewScroll,
  visible: () => !narrowScreen.matches && activeWorkspace === "markdown", sync: get("sync-scroll"),
  async replace(text, name) {
    if (!await recovery.save("markdown", "Before loading a sample")) return;
    markdownImages = Object.create(null);
    replaceSource(text, name);
  },
});
setupSplitPane({ grid: get("markdown-split"), divider: get("markdown-divider"), preference: markdownShare,
  onResize: () => editor.requestMeasure(),
  onSave(value) { markdownShare = value; savePreferences(); },
});
const pageView = setupPageView({ available: () => pdfAvailable && !fileMode, hasContent: () => word.hasContent(),
  async getPDF(signal) {
    const response = await request("export", { ...richPayload(), format: "pdf", title: wordName.value }, signal);
    return new Uint8Array(await response.arrayBuffer());
  },
});
const templates = setupTemplates({ request, fileMode, selectors: [wordTemplate, richTemplate], saved(id) {
  const select = editingWord ? richTemplate : wordTemplate;
  select.value = id;
  select.dispatchEvent(new Event("change"));
  announce("Template saved.");
} });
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
  editorMount.dataset.font = fontInput.value;
  editorMount.dataset.size = sizeInput.value;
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

async function saveDraft() {
  clearTimeout(draftTimer);
  if (fileMode || !rememberInput.checked || readStorage(preferenceKey).remember !== true) return false;
  try {
    await storeDrafts({
      markdown: captureDraft("markdown"), word: captureDraft("word"), workspace: activeWorkspace,
    });
    localStorage.removeItem(draftKey);
    localStorage.removeItem(wordDraftKey);
    return true;
  } catch {
    settingsProblem("This browser couldn’t save the drafts. Download a copy to keep your work.");
    if (!settings.open) announce(settingStatus.textContent, true);
    return false;
  }
}

async function prepareUpdateDrafts() {
  if (busy || wordLoading || imagePending || pendingClipboardImages.size) return false;
  const unsavedContent = (!markdownIsStarter && editor.state.doc.toString().trim()) || word.hasContent();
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
  if (workspace === "markdown") {
    const markdown = editor.state.doc.toString();
    return { markdown, name: outputName.value, images: matchingImages(markdown), template: wordTemplate.value,
      tableStyle: markdownTableStyle.value, starter: markdownIsStarter };
  }
  if (!word.hasDraft()) return null;
  return { html: word.toHTML(), name: wordName.value, template: richTemplate.value, dirty: wordDirty,
    imported: wordImported, originalName: importedName, source: wordSource, ...wordLayout() };
}

function isSavedStarter(draft) {
  if (draft.markdown !== example) return false;
  return draft.starter === true || (draft.starter === undefined
    && draft.name === "Project handoff" && !Object.keys(draft.images || {}).length);
}

function restoreDraft(workspace, draft) {
  if (workspace === "word") initializeWord(draft.html, draft);
  else {
    markdownImages = Object.assign(Object.create(null), draft.images);
    setOption(wordTemplate, draft.template || "modern");
    setOption(markdownTableStyle, draft.tableStyle || "");
    preview.dataset.template = wordTemplate.value;
    replaceSource(draft.markdown, draft.name);
    markdownIsStarter = isSavedStarter(draft);
    applyTemplateStyles();
  }
  setWorkspace(workspace);
  scheduleDraft();
  announce("Draft version restored.");
}

function wordLayout() {
  return { toc: get("word-toc").checked, pageNumbers: get("word-page-numbers").checked,
    paper: get("word-paper-size").value, orientation: get("word-orientation").value,
    header: get("word-header").value, footer: get("word-footer").value,
    tableStyle: wordTableStyle.value || undefined };
}

function richPayload() {
  return { html: word.toHTML(), ...templatePayload(richTemplate.value), ...wordLayout() };
}

function templatePayload(selection) {
  const profile = templates.get(selection);
  return profile ? { template: "modern", profile } : { template: selection === "none" ? null : selection };
}

function applyTemplateStyles() {
  templates.apply(preview, wordTemplate.value);
  templates.apply(get("word-paper"), richTemplate.value);
  preview.dataset.tableStyle = markdownTableStyle.value || templates.get(wordTemplate.value)?.tableStyle || "default";
  get("word-paper").dataset.tableStyle = wordTableStyle.value || templates.get(richTemplate.value)?.tableStyle || "default";
}

function markdownWithImages(text) {
  return Object.fromEntries(Array.from(new Set(text.match(/data:image\/(?:png|jpeg);base64,[A-Za-z0-9+/]+={0,2}/g) || [])).map(uri => [uri, uri]));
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

function reviewMarkdown(next, { title, images, name, fromWord } = {}) {
  const before = editor.state.doc.toString();
  if (next === before) { announce("Markdown is already up to date."); return; }
  const revision = ++reviewRevision;
  const diff = get("review-diff"), status = get("review-status"), apply = get("review-apply");
  get("review-title").textContent = title || "Review Markdown changes";
  status.textContent = fromWord ? "Markdown carries over structure and images. Page layout and some styling are specific to Word." : "";
  if (writeDiff(diff, before, next)) status.textContent += `${status.textContent ? " " : ""}Showing the start of this large change.`;
  apply.disabled = false;
  apply.onclick = async () => {
    if (editor.state.doc.toString() !== before || (fromWord && word.toHTML() !== fromWord)) {
      status.textContent = "A draft changed while this review was open. Close the review and try again.";
      return;
    }
    apply.disabled = true;
    if (!await recovery.save("markdown", "Before applying Markdown changes")) {
      status.textContent = "Recovery could not be saved. Your draft is still open.";
      apply.disabled = false;
      return;
    }
    if (revision !== reviewRevision || !reviewDialog.open || editor.state.doc.toString() !== before || (fromWord && word.toHTML() !== fromWord)) return;
    markdownImages = Object.assign(Object.create(null), images || {}, markdownWithImages(next));
    if (name) replaceSource(next, name);
    else editor.dispatch({ changes: { from: 0, to: editor.state.doc.length, insert: next },
      annotations: isolateHistory.of("full"), userEvent: "input.format" });
    setWorkspace("markdown");
    reviewDialog.close();
    editor.focus();
    scheduleDraft();
  };
  if (!reviewDialog.open) reviewDialog.showModal();
}

get("clean-markdown").onclick = async () => {
  const draft = editor.state.doc;
  let cleaned = cleanMarkdown(cleanAIFraming(draft.toString()));
  if (!fileMode && !connectionLost && (cleaned.includes("\\(") || cleaned.includes("\\[") || cleaned.includes("\\begin{"))) {
    try {
      const response = await request("normalize-math", { markdown: cleaned });
      cleaned = (await response.json()).markdown;
    } catch {
      // Local text cleanup is still available if the converter is disconnected.
    }
  }
  if (activeWorkspace !== "markdown") return;
  if (editor.state.doc !== draft) { announce("The Markdown changed. Run Review cleanup again.", true); return; }
  reviewMarkdown(cleaned, { title: "Review cleanup", images: markdownImages });
};

async function syncWord() {
  if (!word.hasContent()) { announce("Add Word content first.", true); return; }
  const fromWord = word.toHTML();
  const fromMarkdown = editor.state.doc.toString();
  try {
    const response = await request("export", { html: fromWord, format: "markdown", embeddedImages: true });
    const next = await response.text();
    if (word.toHTML() !== fromWord || editor.state.doc.toString() !== fromMarkdown) throw new Error("A draft changed during conversion. Try again.");
    reviewMarkdown(next, { title: "Sync to Markdown", fromWord });
  } catch (error) { announce(error.message, true); }
}

get("sync-word").onclick = get("sync-open-docx").onclick = syncWord;

async function openConversion(blob, format, name, target, images = {}) {
  const source = format === "markdown-zip" ? "markdown" : format;
  if (target === "markdown" && source === "markdown") {
    reviewMarkdown(await blob.text(), { title: "Open converted Markdown", name, images });
    return;
  }
  if (target === "word") {
    const sequence = ++importSequence;
    await openWordDraft(async () => {
      if (source === "markdown" && Object.keys(images).length) return (await request("preview", { markdown: await blob.text(), images })).text();
      const params = new URLSearchParams({ input: source, output: "html", mode: "editor" });
      return (await request(`convert-file?${params}`, blob, undefined, "application/octet-stream")).text();
    }, { name, template: "none", checkServer: true }, sequence);
    return;
  }
  const params = new URLSearchParams({ input: source, output: "markdown", embeddedImages: "1" });
  const response = await request(`convert-file?${params}`, blob, undefined, "application/octet-stream");
  reviewMarkdown(await response.text(), { title: "Open converted Markdown", name });
}

function scheduleDraft() {
  clearTimeout(draftTimer);
  if (rememberInput.checked) draftTimer = setTimeout(saveDraft, 350);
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

function equationWarning(response) {
  const count = Number(response.headers.get("X-Equation-Warnings"));
  return count === 1 ? "1 equation could not be rendered. Its TeX is still included."
    : count > 1 ? count + " equations could not be rendered. Their TeX is still included." : "";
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
    if (format === "markdown-zip") button.hidden = !hasImages;
  }
  get("pdf-unavailable").hidden = pdfAvailable;
  switchWord.disabled = fileMode || wordLoading || (connectionLost && !word.hasDraft());
  get("workspace-word").disabled = switchWord.disabled;
  get("replace-word").disabled = wordLoading || connectionLost;
  get("new-word").disabled = wordLoading;
  get("copy-source").disabled = noText;
  if (activeWorkspace === "converter") converter.refresh();
}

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
    button.addEventListener("click", () => jumpToHeading(heading));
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
}

async function updatePreview(text) {
  const controller = new AbortController();
  previewRequest = controller;
  try {
    const response = await request("preview", { markdown: text, images: matchingImages(text) }, controller.signal);
    const html = await response.text();
    if (controller.signal.aborted) return;
    const template = document.createElement("template");
    template.innerHTML = html;
    const heading = template.content.querySelector("h1, h2, h3, h4, h5, h6");
    if (!fixedName) {
      outputName.value = heading?.textContent.trim().slice(0, 160) || "Document";
      scheduleDraft();
    }
    for (const link of template.content.querySelectorAll('a[href]:not([href^="#"])')) {
      link.target = "_blank";
      link.rel = "noopener noreferrer";
    }
    preview.replaceChildren(template.content);
    renderedText = text;
    refreshOutline();
    refreshMissingImages();
    setPreviewState("ready");
    const warning = get("equation-warning");
    warning.textContent = equationWarning(response);
    warning.hidden = !warning.textContent;
  } catch (error) {
    if (controller.signal.aborted) return;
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

function showPane(index) {
  if (activeWorkspaceMenu) activeWorkspaceMenu.open = false;
  activePane = index;
  tabs.forEach((tab, position) => {
    tab.setAttribute("aria-selected", String(position === index));
    tab.tabIndex = position === index ? 0 : -1;
    const pane = position === 0 ? source : previewPane;
    pane.hidden = narrowScreen.matches && position !== index;
    if (narrowScreen.matches) pane.setAttribute("role", "tabpanel");
    else pane.removeAttribute("role");
    pane.setAttribute("aria-labelledby", narrowScreen.matches ? tab.id : `${position === 0 ? "source" : "preview"}-title`);
  });
  if (!source.hidden) editor.requestMeasure();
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
  activeWorkspace = mode;
  editingWord = mode === "word";
  const converting = mode === "converter";
  markdownWorkspace.hidden = mode !== "markdown";
  wordWorkspace.hidden = !editingWord;
  converterWorkspace.hidden = !converting;
  for (const context of document.querySelectorAll("[data-command-context]")) {
    context.hidden = context.dataset.commandContext !== mode;
  }
  openFile.querySelector("span").textContent = converting ? "Open files" : "Open file";
  openFile.title = converting ? "Open files" : "Open file";
  get("status").hidden = converting;
  documentMore.hidden = converting;
  documentMore.open = false;
  for (const actions of documentMore.querySelectorAll("[data-draft-actions]")) {
    actions.hidden = actions.dataset.draftActions !== mode;
  }
  downloadMenu.hidden = converting;
  downloadMenu.open = false;
  if (activeWorkspaceMenu) activeWorkspaceMenu.open = false;
  for (const workspace of ["markdown", "word", "converter"]) {
    get(`workspace-${workspace}`).setAttribute("aria-pressed", String(workspace === mode));
  }
  get("skip-editor").textContent = editingWord ? "Skip to Word editor"
    : mode === "converter" ? "Skip to file converter" : "Skip to Markdown editor";
  if (mode === "markdown") showPane(activePane);
  if (mode !== "word") pageView.reset();
  get("open-docx-note").hidden = !importedName;
  get("open-docx-name").textContent = importedName ? `${importedName} is open in Word editor.` : "";
  showConnectionNotice();
  updateButtons();
  scheduleDraft();
}

function wordChanged() {
  wordRevision++;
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

function initializeWord(html, { name, template, imported = false, originalName = "", dirty = false, source = null, toc = false,
  paper = "Letter", orientation = "portrait", header, footer, pageNumbers, tableStyle = "" }) {
  pageView.reset();
  word.load(html);
  wordName.value = name?.slice(0, 160) || "Document";
  richTemplate.value = "modern";
  setOption(richTemplate, template);
  get("word-paper").dataset.template = richTemplate.value;
  get("word-import-note").hidden = !imported;
  get("word-canvas").scrollTop = 0;
  wordImported = imported;
  importedName = originalName;
  wordDirty = dirty;
  wordSource = typeof source === "string" ? source : null;
  wordRevision++;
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

async function openWordDraft(getHTML, details, sequence, isCurrent = () => true) {
  wordLoading = true;
  wordLoadingSequence = sequence;
  updateButtons();
  announce(details.imported ? "Opening Word file…" : "Preparing the Word editor…");
  try {
    if (details.checkServer) await ensureWordServer();
    const html = await getHTML();
    if (sequence !== importSequence) return;
    if (!isCurrent()) throw new Error("The workspace changed. Open Word editor again to use the latest draft.");
    if (!await recovery.save("word", "Before replacing the Word draft") || sequence !== importSequence) return;
    if (!isCurrent()) throw new Error("The workspace changed. Open Word editor again to use the latest draft.");
    initializeWord(html, details);
    setWorkspace("word");
    word.focus();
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
  const { markdown, name, images, template, tableStyle } = draft;
  return JSON.stringify([markdown, name, template, tableStyle, templates.get(template),
    Object.keys(images).sort().map(key => [key, images[key]])]);
}

function showExistingWord() {
  if (!word.hasDraft()) initializeWord("<p></p>", { name: "Document", template: "modern" });
  setWorkspace("word");
  word.focus();
  announce("");
}

function chooseWordDraft() {
  const dialog = get("word-handoff-dialog");
  return new Promise(resolve => {
    dialog.returnValue = "cancel";
    dialog.addEventListener("close", () => resolve(dialog.returnValue), { once: true });
    dialog.showModal();
  });
}

async function createWordFromMarkdown({ confirmConflict }) {
  if (wordLoading || handoffPending) return;
  const snapshot = captureDraft("markdown");
  if (confirmConflict && (snapshot.starter || !snapshot.markdown.trim())) {
    showExistingWord();
    return;
  }
  handoffPending = true;
  const from = activeWorkspace, beforeWord = wordRevision;
  const initialSequence = importSequence;
  const signature = handoffSource(snapshot);
  const isCurrent = () => activeWorkspace === from && wordRevision === beforeWord
    && handoffSource(captureDraft("markdown")) === signature;
  try {
    const digest = await crypto.subtle.digest("SHA-256", encoder.encode(signature));
    const origin = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
    if (initialSequence !== importSequence || !isCurrent()) return;
    if (confirmConflict && word.hasDraft()) {
      if (wordSource === origin) { showExistingWord(); return; }
      if (wordDirty || wordImported || (wordSource === null && word.hasContent())) {
        const choice = await chooseWordDraft();
        if (initialSequence !== importSequence || !isCurrent()) return;
        if (choice === "word") { showExistingWord(); return; }
        if (choice !== "markdown") return;
      }
    }
    const { markdown, images, name, template, tableStyle } = snapshot;
    const hasSource = !snapshot.starter && Boolean(markdown.trim());
    await openWordDraft(async () => hasSource ? (await request("preview", { markdown, images })).text() : "<p></p>",
      { name: hasSource ? name : "Document", template, tableStyle, source: hasSource ? origin : null,
        checkServer: hasSource }, ++importSequence, isCurrent);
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
  if (/\.docx$/i.test(file.name)) {
    if (fileMode) {
      announce("Open the app from its Windows launcher to import Word files.", true);
      return;
    }
    if (file.size > wordLimit) {
      announce("Choose a Word file up to 10 MB.", true);
      return;
    }
    return openWordDraft(async () => (await request("word/import", file)).text(), {
      name: `${file.name.slice(0, -5).slice(0, 93)}-edited`,
      originalName: file.name,
      template: editingWord ? richTemplate.value : wordTemplate.value,
      imported: true,
      checkServer: true,
    }, sequence);
  }
  if (!fileExtension.test(file.name)) {
    announce("Choose a Markdown, text, or .docx Word file.", true);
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
    if (!await recovery.save("markdown", "Before opening a file") || sequence !== importSequence) return;
    setWorkspace("markdown");
    showPane(0);
    markdownImages = Object.create(null);
    replaceSource(text, file.name);
    announce(`Opened ${file.name}.`);
  } catch {
    if (sequence === importSequence) announce("This file could not be read. Save it as UTF-8 text and try again.", true);
  }
}

function safeFilename(value, extension, stripExtension = true) {
  let base = value.trim();
  if (stripExtension) base = base.replace(/\.(?:docx|md|markdown|pdf|html?|txt|zip)$/i, "");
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
      : { markdown: text, images: matchingImages(text), ...templatePayload(wordTemplate.value),
        tableStyle: markdownTableStyle.value || undefined };
    await ensureWordServer();
    const response = await request("export", { ...source, ...extra, format, title: name });
    const warning = equationWarning(response);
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
  if (!data || !data.types.some(type => type === "text/html" || type === "Files")) return false;
  const pictures = clipboardPictures(data);
  if (!pictures.length) return false;
  for (const picture of pictures) {
    const file = picture.file || { name: "pasted-image" };
    picture.target = imagePath(file, file.type === "image/jpeg" ? "jpg" : "png", undefined, pendingClipboardImages);
    pendingClipboardImages.add(picture.target);
  }
  const text = insertPictureReferences(data.getData("text/plain"), pictures);
  if (text) view.dispatch(view.state.replaceSelection(text), { annotations: isolateHistory.of("full"), userEvent: "input.paste" });
  const attachmentStore = markdownImages;
  void attachClipboardPictures(pictures, attachmentStore);
  return Boolean(text);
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
    if (editingWord) {
      get("pdf-paper").value = get("word-paper-size").value;
      get("pdf-orientation").value = get("word-orientation").value;
    }
    get("wide-table-hint").hidden = !Array.from(root.querySelectorAll("tr")).some((row) => row.cells.length >= 8);
    pdfDialog.showModal();
  });
}
const topMenus = [documentMore, downloadMenu];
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
  preview.dataset.template = wordTemplate.value;
  applyTemplateStyles();
  scheduleDraft();
});
markdownTableStyle.addEventListener("change", () => {
  applyTemplateStyles();
  scheduleDraft();
});
function openWordWorkspace() {
  if (wordLoading || handoffPending) return;
  if (activeWorkspace === "markdown") createWordFromMarkdown({ confirmConflict: true });
  else showExistingWord();
}
switchWord.addEventListener("click", openWordWorkspace);
get("workspace-word").addEventListener("click", openWordWorkspace);
get("workspace-markdown").addEventListener("click", () => setWorkspace("markdown"));
get("workspace-converter").addEventListener("click", () => setWorkspace("converter"));
get("replace-word").addEventListener("click", () => createWordFromMarkdown({ confirmConflict: false }));
get("new-word").addEventListener("click", () => {
  openWordDraft(async () => "<p></p>", {
    name: "Document",
    template: richTemplate.value,
  }, ++importSequence);
});
wordName.addEventListener("input", wordChanged);
get("word-toc").addEventListener("change", wordChanged);
get("word-page-numbers").addEventListener("change", wordChanged);
for (const id of ["word-paper-size", "word-orientation", "word-header", "word-footer"]) get(id).addEventListener("input", wordChanged);
wordTableStyle.addEventListener("change", () => {
  applyTemplateStyles();
  wordChanged();
});
richTemplate.addEventListener("change", () => {
  get("word-paper").dataset.template = richTemplate.value;
  updateWordBranding(wordBrandingDefaults);
  applyTemplateStyles();
  wordChanged();
});
outlineToggle.addEventListener("click", () => {
  const visible = outline.hidden;
  outline.hidden = !visible;
  outlineToggle.setAttribute("aria-expanded", String(visible));
  get("preview-layout").toggleAttribute("data-outline", visible);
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

for (const [index, tab] of tabs.entries()) {
  tab.addEventListener("click", () => showPane(index));
  tab.addEventListener("keydown", (event) => {
    const target = { ArrowLeft: 0, ArrowRight: 1, Home: 0, End: 1 }[event.key];
    if (target === undefined) return;
    event.preventDefault();
    showPane(target);
    tabs[target].focus();
  });
}
narrowScreen.addEventListener("change", () => showPane(activePane));
get("skip-editor").addEventListener("click", (event) => {
  event.preventDefault();
  if (activeWorkspace === "converter") {
    converter.focus();
    return;
  }
  if (editingWord) {
    word.focus();
    return;
  }
  showPane(0);
  editor.focus();
});

get("settings").addEventListener("click", () => settings.showModal());
get("close-settings").addEventListener("click", () => settings.close());
for (const control of [themeInput, fontInput, sizeInput, wrapInput, linesInput]) {
  control.addEventListener("change", () => { applyPreferences(); savePreferences(); });
}
rememberInput.addEventListener("change", async () => {
  savePreferences();
  try { await recovery.remember(rememberInput.checked); }
  catch { settingsProblem("Could not update saved recovery history."); }
  if (rememberInput.checked) saveDraft();
  else {
    clearTimeout(draftTimer);
    try {
      await deleteDrafts();
      localStorage.removeItem(draftKey);
      localStorage.removeItem(wordDraftKey);
    } catch { settingsProblem("This browser couldn’t remove its saved drafts."); }
  }
});
systemDark.addEventListener("change", applyTheme);
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "hidden") saveDraft();
});
window.addEventListener("pagehide", saveDraft);
const desktopHost = window.chrome?.webview;
desktopHost?.addEventListener("message", async ({ data }) => {
  if (data?.type !== "flush-before-close") return;
  await saveDraft();
  desktopHost.postMessage("draft-flushed");
});

setOption(themeInput, preferences.theme);
applyTheme();
setOption(fontInput, preferences.font);
setOption(sizeInput, preferences.size);
wrapInput.checked = preferences.wrap !== false;
linesInput.checked = preferences.lines !== false;
rememberInput.checked = preferences.remember === true;
rememberInput.disabled = fileMode;
if (fileMode) get("draft-detail").textContent = "Open the app from the Windows launcher to remember a draft.";
async function initializeWorkspace() {
  let saved = null;
  if (!fileMode) await templates.load();
  if (!fileMode && rememberInput.checked) {
    const shell = document.querySelector(".app-shell");
    shell.inert = true;
    try { [saved] = await Promise.all([loadDrafts(), recovery.load()]); }
    catch { settingsProblem("The browser’s saved drafts couldn’t be read."); }
    shell.inert = false;
  }
  const markdown = saved?.markdown || recovered;
  const rich = saved?.word || recoveredWord;
  if (typeof markdown.markdown === "string") {
    markdownImages = Object.assign(Object.create(null), markdown.images);
    if (saved) editor.dispatch({ changes: { from: 0, to: editor.state.doc.length, insert: markdown.markdown } });
    fixedName = typeof markdown.name === "string";
    if (fixedName) outputName.value = markdown.name.slice(0, 160);
    setOption(wordTemplate, markdown.template);
    setOption(markdownTableStyle, markdown.tableStyle || "");
    preview.dataset.template = wordTemplate.value;
    markdownIsStarter = isSavedStarter(markdown);
  }
  let restoredWord = false;
  if (typeof rich.html === "string") {
    try {
      initializeWord(rich.html, {
        name: typeof rich.name === "string" ? rich.name : "Document",
        template: rich.template,
        imported: rich.imported === true,
        originalName: rich.originalName,
        dirty: rich.dirty === true,
        source: rich.source,
        toc: rich.toc === true,
        pageNumbers: rich.pageNumbers === true,
        paper: rich.paper, orientation: rich.orientation, header: rich.header, footer: rich.footer, tableStyle: rich.tableStyle,
      });
      restoredWord = true;
    } catch {
      settingsProblem("The saved Word draft couldn’t be restored.");
    }
  }
  applyPreferences();
  applyTemplateStyles();
  setWorkspace(saved?.workspace === "word" && restoredWord ? "word" : saved?.workspace === "converter" ? "converter" : "markdown");
  if (!fileMode) {
    try { await ensureWordServer(); }
    catch (error) { announce(error.message, true); }
  }
  updateEditor(true);
  if (restoredWord) announce("Restored your saved drafts.");
  else if (typeof markdown.markdown === "string") announce("Restored your saved Markdown draft.");
}

initializeWorkspace();
