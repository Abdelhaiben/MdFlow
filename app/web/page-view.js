const get = id => document.getElementById(id);

export async function pdfLibrary() {
  const address = new URL("vendor/pdf.min.mjs", location.href).href;
  const pdfjs = await import(address);
  pdfjs.GlobalWorkerOptions.workerSrc = new URL("vendor/pdf.worker.min.mjs", location.href).href;
  return pdfjs;
}

export function setupPageView({ getPDF, available, hasContent }) {
  const paged = get("word-paged"), continuous = get("word-continuous");
  const viewport = get("word-page-view"), pages = get("word-pages"), status = get("word-page-status");
  let active = false;
  let revision = 0;
  let timer;
  let controller;
  let task;
  let observer;
  let requestedTop = 0;

  function stop() {
    revision++;
    clearTimeout(timer);
    controller?.abort();
    observer?.disconnect();
    task?.destroy().catch(() => {});
    task = null;
  }

  async function render() {
    stop();
    const version = revision;
    pages.replaceChildren();
    if (!available()) { status.textContent = "Install Chrome or Edge to preview PDF pages, or switch back to Edit."; return; }
    if (!hasContent()) { status.textContent = "Add content in Edit to preview pages."; return; }
    const request = new AbortController();
    controller = request;
    status.textContent = "Preparing page preview…";
    try {
      const [pdfjs, bytes] = await Promise.all([pdfLibrary(), getPDF(request.signal)]);
      if (revision !== version) return;
      const loading = pdfjs.getDocument({ data: bytes, isEvalSupported: false, disableFontFace: true });
      task = loading;
      const pdf = await loading.promise;
      if (revision !== version) return;
      const count = pdf.numPages;
      status.textContent = `${count} ${count === 1 ? "page" : "pages"}`;
      const first = (await pdf.getPage(1)).getViewport({ scale: 1 });
      if (revision !== version) return;
      observer = new IntersectionObserver((entries, watcher) => {
        for (const { isIntersecting, target } of entries) if (isIntersecting) {
          watcher.unobserve(target);
          renderPage(target).catch(() => { if (revision === version) status.textContent = "Some pages could not be displayed. Try downloading the PDF."; });
        }
      }, { root: viewport, rootMargin: "360px" });
      for (let number = 1; number <= count; number++) {
        const canvas = document.createElement("canvas");
        canvas.width = first.width;
        canvas.height = first.height;
        canvas.dataset.page = number;
        canvas.setAttribute("aria-label", `Page ${number}`);
        pages.append(canvas);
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
        await page.render({ canvas, viewport: view }).promise;
        page.cleanup();
      }
    } catch (error) {
      if (revision === version && !request.signal.aborted) status.textContent = error.message || "The page preview could not be opened.";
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
    else { stop(); pages.replaceChildren(); }
  }
  paged.onclick = () => show(true);
  continuous.onclick = () => show(false);
  return { refresh() { if (active) { stop(); timer = setTimeout(render, 350); } }, reset: () => show(false),
    active: () => active, restore(top) { requestedTop = top; show(true); } };
}
