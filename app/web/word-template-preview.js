import { pdfLibrary } from "./page-view.js";

export function setupWordTemplatePreview({ request, viewport, canvas, status, previous, next, pages, fallback }) {
  let original, abort, loading, renderTask, pdf, page, version = 0, drawing = 0;
  let staticObjects = false;

  function clear() {
    version++;
    drawing++;
    original = pdf = null;
    abort?.abort();
    renderTask?.cancel();
    loading?.destroy().catch(() => {});
    viewport.hidden = pages.hidden = true;
    status.textContent = "";
  }

  async function paint(number) {
    const revision = version, frame = ++drawing;
    renderTask?.cancel();
    try {
      const sheet = await pdf.getPage(number);
      if (revision !== version || frame !== drawing) return;
      const size = sheet.getViewport({ scale: 1 });
      const view = sheet.getViewport({ scale: Math.min(2.5, 1600 / Math.max(size.width, size.height)) });
      canvas.width = Math.ceil(view.width);
      canvas.height = Math.ceil(view.height);
      canvas.setAttribute("aria-label", "Word page " + number + " of " + pdf.numPages);
      renderTask = sheet.render({ canvas, viewport: view });
      await renderTask.promise;
      if (revision !== version || frame !== drawing) return;
      page = number;
      previous.disabled = page === 1;
      next.disabled = page === pdf.numPages;
      viewport.hidden = false;
      pages.hidden = pdf.numPages < 2;
      status.textContent = "Page " + page + " of " + pdf.numPages +
        (staticObjects ? " · Embedded equations use their saved pictures." : "");
    } catch (error) {
      if (revision === version && frame === drawing) fallback("This Word page couldn’t be displayed.");
    }
  }

  async function show(file) {
    if (file === original) return;
    clear();
    original = file;
    const revision = version;
    abort = new AbortController();
    status.textContent = "Rendering the imported Word pages…";
    try {
      const response = await request("template-studio/word-preview", file, abort.signal);
      const [engine, data] = await Promise.all([pdfLibrary(), response.arrayBuffer()]);
      if (revision !== version) return;
      staticObjects = response.headers.get("X-Conversion-Mode") === "word-static-objects";
      loading = engine.getDocument({ data: new Uint8Array(data), isEvalSupported: false, disableFontFace: true });
      const opened = await loading.promise;
      if (revision !== version) return;
      pdf = opened;
      await paint(1);
    } catch (error) {
      if (revision === version) fallback(error.message);
    }
  }

  previous.onclick = () => void paint(page - 1);
  next.onclick = () => void paint(page + 1);
  return { show, clear };
}
