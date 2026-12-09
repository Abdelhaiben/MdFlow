import { pdfLibrary } from "./page-view.js";

const get = id => document.getElementById(id);
export const decodeLatexBytes = data => Uint8Array.from(atob(data), char => char.charCodeAt(0));

export function setupLatexPDF() {
  const viewport = get("latex-pdf-viewport"), paper = get("latex-pdf-paper");
  const pageInput = get("latex-page"), pageCount = get("latex-page-count"), zoom = get("latex-zoom");
  const status = get("latex-pdf-status"), searchStatus = get("latex-pdf-search-status");
  const message = get("latex-pdf-message"), retry = get("latex-pdf-retry");
  const pageControls = get("latex-page-controls"), search = get("latex-pdf-search");
  const previous = get("latex-page-previous"), next = get("latex-page-next"), find = get("latex-pdf-find");
  let documentTask, paint, layer, pdfjs, pdf, bytes, version = 0, rendered = 0, searching = 0, page = 1, mode = "width";
  let match = null;

  function notice(text = "", canRetry = false) {
    status.textContent = text;
    retry.hidden = !canRetry;
    message.hidden = !text;
  }

  function controls() {
    pageControls.hidden = search.hidden = zoom.hidden = !pdf;
    previous.disabled = !pdf || page <= 1;
    next.disabled = !pdf || page >= pdf.numPages;
    pageInput.disabled = zoom.disabled = find.disabled = !pdf;
    pageInput.value = pdf ? page : "";
    pageInput.max = pdf?.numPages || 1;
    pageCount.textContent = pdf ? "of " + pdf.numPages : "";
    zoom.value = mode;
  }

  function clearPaint() {
    paint?.cancel();
    layer?.cancel();
    globalThis.CSS?.highlights?.delete("mdflow-pdf-match");
  }

  function highlight() {
    const registry = globalThis.CSS?.highlights;
    if (!registry || !globalThis.Highlight) return false;
    registry.delete("mdflow-pdf-match");
    if (!match || match.page !== page || !layer) return false;
    const lengths = layer.textContentItemsStr;
    let offset = 0;
    const range = document.createRange();
    let started = false;
    for (let i = 0; i < lengths.length; i++) {
      const length = lengths[i].length;
      const textNode = layer.textDivs[i]?.firstChild;
      if (textNode?.nodeType === Node.TEXT_NODE) {
        if (!started && match.start < offset + length) {
          range.setStart(textNode, Math.max(0, match.start - offset));
          started = true;
        }
        if (started && match.end <= offset + length) {
          range.setEnd(textNode, match.end - offset);
          registry.set("mdflow-pdf-match", new Highlight(range));
          if (match.reveal) {
            const location = range.getBoundingClientRect();
            const visible = viewport.getBoundingClientRect();
            if (location.top < visible.top || location.bottom > visible.bottom) viewport.scrollTop += location.top - visible.top - 24;
            match.reveal = false;
          }
          return true;
        }
      }
      offset += length + 1;
    }
    return false;
  }

  async function render(resetScroll = false) {
    if (!pdf || !viewport.clientWidth) return;
    const id = ++rendered;
    clearPaint();
    controls();
    try {
      const sheet = await pdf.getPage(page);
      if (id !== rendered) return;
      const natural = sheet.getViewport({ scale: 1 });
      const fitWidth = (viewport.clientWidth - 28) / natural.width;
      const fitPage = Math.min(fitWidth, (viewport.clientHeight - 28) / natural.height);
      const scale = Math.max(0.15, Math.min(3, mode === "width" ? fitWidth : mode === "page" ? fitPage : Number(mode)));
      const view = sheet.getViewport({ scale });
      const resolution = Math.min(devicePixelRatio, 2, 4096 / Math.max(view.width, view.height));
      const canvas = document.createElement("canvas");
      const text = document.createElement("div");
      text.className = "textLayer";
      canvas.width = Math.ceil(view.width * resolution);
      canvas.height = Math.ceil(view.height * resolution);
      canvas.style.width = view.width + "px";
      canvas.style.height = view.height + "px";
      canvas.setAttribute("role", "img");
      canvas.setAttribute("aria-label", "PDF page " + page);
      const renderTask = sheet.render({ canvas, viewport: view, transform: [resolution, 0, 0, resolution, 0, 0] });
      paint = renderTask;
      await renderTask.promise;
      if (id !== rendered) return;
      paper.style.setProperty("--total-scale-factor", scale * sheet.userUnit);
      paper.replaceChildren(canvas, text);
      notice();
      if (resetScroll) viewport.scrollTo(0, 0);
      layer = new pdfjs.TextLayer({ textContentSource: sheet.streamTextContent(), container: text, viewport: view });
      await layer.render();
      if (id === rendered) highlight();
    } catch (error) {
      if (id === rendered) notice("The PDF was built, but this page couldn’t be displayed. You can also export the PDF.", true);
    }
  }

  async function show(data, position = {}) {
    if (data && data === bytes) return;
    bytes = data;
    const revision = ++version;
    rendered++;
    searching++;
    clearPaint();
    documentTask?.destroy().catch(() => {});
    documentTask = pdf = layer = null;
    paper.replaceChildren();
    notice(data ? "Opening PDF…" : "");
    searchStatus.textContent = "";
    match = null;
    get("latex-pdf-query").value = "";
    page = position.page || 1;
    mode = position.zoom || "width";
    controls();
    if (!data) return;
    try {
      pdfjs = await pdfLibrary();
      if (revision !== version) return;
      documentTask = pdfjs.getDocument({ data: data.slice(), isEvalSupported: false, disableFontFace: true, enableXfa: false });
      const result = await documentTask.promise;
      if (revision !== version) return;
      pdf = result;
      page = Math.min(page, pdf.numPages);
      controls();
      await render(true);
    } catch {
      if (revision === version) notice("The PDF was built, but the preview couldn’t open it. You can also export a copy.", true);
    }
  }

  function go(number) {
    if (!pdf) return;
    page = Math.max(1, Math.min(pdf.numPages, Math.trunc(number) || page));
    void render(true);
  }

  get("latex-pdf-search").onsubmit = async event => {
    event.preventDefault();
    const value = get("latex-pdf-query").value.trim().toLowerCase();
    const revision = ++searching;
    const current = pdf;
    if (!current || !value) return;
    const start = page;
    const last = match?.query === value && match.page === page ? match : null;
    match = null;
    searchStatus.textContent = "Searching PDF…";
    try {
      for (let index = 0; index < current.numPages + Number(Boolean(last)); index++) {
        const number = (start + index - 1) % current.numPages + 1;
        const sheet = await current.getPage(number);
        const text = await sheet.getTextContent();
        if (revision !== searching) return;
        const textContent = text.items.filter(item => typeof item.str === "string").map(item => item.str).join(" ");
        const position = textContent.toLowerCase().indexOf(value, index === 0 && last ? last.end : 0);
        if (position >= 0 && (index < current.numPages || position <= last.start)) {
          match = { query: value, page: number, start: position, end: position + value.length, reveal: true };
          searchStatus.textContent = "Match on page " + number + ".";
          go(number);
          return;
        }
      }
      if (revision === searching) {
        globalThis.CSS?.highlights?.delete("mdflow-pdf-match");
        searchStatus.textContent = "No matching text.";
      }
    } catch {
      if (revision === searching) searchStatus.textContent = "PDF text could not be searched.";
    }
  };
  previous.onclick = () => go(page - 1);
  next.onclick = () => go(page + 1);
  pageInput.onchange = () => go(Number(pageInput.value));
  zoom.onchange = () => { mode = zoom.value; void render(); };
  retry.onclick = () => {
    if (pdf) { notice("Rendering PDF…"); void render(); }
    else {
      const data = bytes;
      bytes = null;
      void show(data, { page, zoom: mode });
    }
  };
  let size;
  new ResizeObserver(() => {
    const nextSize = viewport.clientWidth + ":" + viewport.clientHeight;
    if (size !== nextSize) { size = nextSize; void render(); }
  }).observe(viewport);
  return { show, position: () => ({ page, zoom: mode }) };
}
