const get = id => document.getElementById(id);

export async function pdfLibrary() {
  const address = new URL("vendor/pdf.min.mjs", location.href).href;
  const pdfjs = await import(address);
  pdfjs.GlobalWorkerOptions.workerSrc = new URL("vendor/pdf.worker.min.mjs", location.href).href;
  return pdfjs;
}

export function setupPageView({ context, defaultSource, getPDF, draftAvailable, hasContent, attachOriginal, editText, undoText, onViewChange }) {
  const paged = get("word-paged"), continuous = get("word-continuous");
  const viewport = get("word-page-view"), pages = get("word-pages"), status = get("word-page-status");
  const returnToEdit = get("word-page-return"), retry = get("word-page-retry");
  const picker = get("word-page-controls"), sourceControls = get("word-page-sources");
  const original = get("word-page-original"), draft = get("word-page-draft");
  const attach = get("word-page-attach"), input = get("word-page-file");
  const edit = get("word-page-edit"), undo = get("word-page-undo"), dialog = get("word-page-editor");
  const find = get("word-page-find"), replacement = get("word-page-replacement"), editError = get("word-page-edit-error");
  const editApply = get("word-page-edit-apply"), editCancel = get("word-page-edit-cancel");
  let active = false;
  let revision = 0;
  let timer;
  let controller;
  let task;
  let observer;
  let sizeObserver;
  const textLayers = new Set();
  let selectedText = "";
  let editing = false;
  let requestedTop = 0;
  let selectedSource = null;

  function stop() {
    revision++;
    clearTimeout(timer);
    controller?.abort();
    observer?.disconnect();
    sizeObserver?.disconnect();
    for (const layer of textLayers) layer.cancel();
    textLayers.clear();
    task?.destroy().catch(() => {});
    task = null;
  }

  function pageError(message) {
    status.textContent = message;
    returnToEdit.hidden = retry.hidden = false;
  }

  async function render() {
    stop();
    const version = revision;
    pages.replaceChildren();
    returnToEdit.hidden = retry.hidden = true;
    const owner = context();
    const hasOriginal = Boolean(owner?.wordOriginal);
    original.textContent = owner?.wordOriginal?.edited ? "Word layout" : "Original";
    sourceControls.hidden = !hasOriginal;
    attach.hidden = hasOriginal || !owner?.canAttach;
    edit.hidden = undo.hidden = true;
    selectedText = "";
    picker.hidden = sourceControls.hidden && attach.hidden;
    delete viewport.dataset.source;
    const request = new AbortController();
    controller = request;
    status.textContent = "Preparing page preview…";
    try {
      const preferred = await defaultSource(owner?.wordOriginal);
      const source = selectedSource ?? preferred;
      if (revision !== version) return;
      viewport.dataset.source = source;
      original.setAttribute("aria-pressed", String(source === "original"));
      draft.setAttribute("aria-pressed", String(source === "draft"));
      if (source === "draft" && (!draftAvailable() || !hasContent())) {
        status.textContent = draftAvailable() ? "Add text in Edit to see how it fits on a page." :
          "Draft preview needs Chrome or Edge to generate pages. You can keep working in Edit.";
        returnToEdit.hidden = false;
        return;
      }
      status.textContent = source === "original" ? "Preparing the original Word pages…" : "Preparing the draft preview…";
      const [pdfjs, { bytes, staticObjects }] = await Promise.all([pdfLibrary(), getPDF(source, owner?.wordOriginal, request.signal)]);
      if (revision !== version) return;
      const loading = pdfjs.getDocument({ data: bytes, isEvalSupported: false, disableFontFace: true });
      task = loading;
      const pdf = await loading.promise;
      if (revision !== version) return;
      const count = pdf.numPages;
      status.textContent = (source === "original" ? owner.wordOriginal.edited ? "Word layout" : "Original Word layout" : "Draft preview") +
        ` · ${count} ${count === 1 ? "page" : "pages"}` + (staticObjects ? " · Embedded equations use their saved pictures." : "");
      const first = (await pdf.getPage(1)).getViewport({ scale: 1 });
      if (revision !== version) return;
      const canEdit = source === "original" && (preferred === "original" || owner.wordOriginal.baseline === null);
      edit.hidden = !canEdit;
      undo.hidden = !canEdit || !owner.canUndo;
      if (source === "original") sizeObserver = new ResizeObserver(entries => {
        for (const { target, contentRect } of entries) {
          const { pageWidth, userUnit } = target.dataset;
          if (pageWidth) target.style.setProperty("--total-scale-factor", contentRect.width * Number(userUnit) / Number(pageWidth));
        }
      });
      observer = new IntersectionObserver((entries, watcher) => {
        for (const { isIntersecting, target } of entries) if (isIntersecting) {
          watcher.unobserve(target);
          renderPage(target).catch(() => {
            if (revision === version) pageError("Some PDF pages couldn’t be displayed. You can also export a PDF.");
          });
        }
      }, { root: viewport, rootMargin: "360px" });
      for (let number = 1; number <= count; number++) {
        const sheet = document.createElement("div"), canvas = document.createElement("canvas");
        sheet.className = "word-sheet";
        canvas.width = first.width;
        canvas.height = first.height;
        canvas.dataset.page = number;
        canvas.setAttribute("aria-label", `Page ${number}`);
        sheet.append(canvas);
        pages.append(sheet);
        observer.observe(canvas);
      }
      viewport.scrollTop = requestedTop;
      requestedTop = 0;

      async function renderPage(canvas) {
        const page = await pdf.getPage(Number(canvas.dataset.page));
        if (revision !== version) return;
        const view = page.getViewport({ scale: 1.5 });
        canvas.width = view.width;
        canvas.height = view.height;
        canvas.style.aspectRatio = view.width + " / " + view.height;
        await page.render({ canvas, viewport: view }).promise;
        if (revision === version && source === "original") {
          const sheet = canvas.parentElement;
          const text = document.createElement("div");
          text.className = "textLayer";
          sheet.dataset.pageWidth = page.getViewport({ scale: 1 }).width;
          sheet.dataset.userUnit = page.userUnit;
          sheet.append(text);
          sizeObserver.observe(sheet);
          const layer = new pdfjs.TextLayer({ textContentSource: page.streamTextContent(), container: text, viewport: view });
          textLayers.add(layer);
          try { await layer.render(); } finally { textLayers.delete(layer); }
        }
        page.cleanup();
      }
    } catch (error) {
      if (revision === version && !request.signal.aborted)
        pageError(error.message || "The page preview couldn’t be opened.");
    }
  }

  function show(enabled) {
    active = enabled;
    paged.setAttribute("aria-pressed", String(active));
    continuous.setAttribute("aria-pressed", String(!active));
    viewport.hidden = !active;
    get("word-toolbar").hidden = active;
    get("word-edit-layout").hidden = active;
    if (active) get("word-table-context").hidden = true;
    if (active) render();
    else {
      stop();
      selectedSource = null;
      delete viewport.dataset.source;
      pages.replaceChildren();
    }
  }
  paged.onclick = () => { if (!active) { requestedTop = 0; show(true); onViewChange(); } };
  continuous.onclick = () => { show(false); onViewChange(); };
  returnToEdit.onclick = () => { continuous.click(); continuous.focus(); };
  retry.onclick = () => { viewport.focus(); void render(); };
  original.onclick = () => select("original");
  draft.onclick = () => select("draft");
  attach.onclick = () => input.click();
  input.onchange = async () => {
    const file = input.files[0];
    input.value = "";
    if (!file || attach.disabled) return;
    const version = revision;
    attach.disabled = true;
    status.textContent = "Checking the original DOCX…";
    try {
      await attachOriginal(file);
      if (active && version === revision) {
        select("original");
        original.focus();
      }
    } catch (error) {
      if (active && version === revision) status.textContent = error.message;
    } finally { attach.disabled = false; }
  };
  document.addEventListener("selectionchange", () => {
    if (!active || edit.hidden) return;
    const selection = getSelection();
    if (selection.isCollapsed || !selection.rangeCount) return;
    const range = selection.getRangeAt(0);
    const layer = node => (node.nodeType === Node.TEXT_NODE ? node.parentElement : node).closest?.(".textLayer");
    const start = layer(range.startContainer);
    if (start && start === layer(range.endContainer) && pages.contains(start)) selectedText = selection.toString().trim();
    else selectedText = "";
  });
  edit.onclick = () => {
    find.value = selectedText.replace(/\s+/g, " ").slice(0, 4000);
    replacement.value = find.value;
    editError.textContent = "";
    dialog.showModal();
    if (find.value) replacement.select();
    else find.focus();
  };
  editCancel.onclick = () => dialog.close();
  dialog.addEventListener("cancel", event => { if (editing) event.preventDefault(); });
  dialog.addEventListener("close", () => { if (!edit.hidden) edit.focus({ preventScroll: true }); });
  get("word-page-editor-form").onsubmit = async event => {
    event.preventDefault();
    if (editing) return;
    editing = editApply.disabled = editCancel.disabled = find.readOnly = replacement.readOnly = true;
    editError.textContent = "Saving and rendering the Word pages…";
    try {
      await editText(find.value, replacement.value);
      dialog.close();
      viewport.focus({ preventScroll: true });
      requestedTop = viewport.scrollTop;
      void render();
    } catch (error) {
      editError.textContent = error.message;
    } finally { editing = editApply.disabled = editCancel.disabled = find.readOnly = replacement.readOnly = false; }
  };
  undo.onclick = async () => {
    undo.disabled = true;
    const before = status.textContent;
    status.textContent = "Restoring the previous Word text…";
    try {
      await undoText();
      requestedTop = viewport.scrollTop;
      void render();
    } catch (error) { status.textContent = error.message || before; }
    finally { undo.disabled = false; }
  };
  viewport.addEventListener("scroll", onViewChange, { passive: true });

  function select(source) {
    if (viewport.dataset.source === source && pages.childElementCount) return;
    selectedSource = source;
    requestedTop = 0;
    void render();
  }

  return { refresh() { if (active) { requestedTop = viewport.scrollTop; stop(); timer = setTimeout(render, 350); } }, reset: () => show(false),
    active: () => active, source: () => active ? viewport.dataset.source : undefined, restore(top) { requestedTop = top; show(true); } };
}
