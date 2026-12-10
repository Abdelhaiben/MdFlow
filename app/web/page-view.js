const get = id => document.getElementById(id);

export async function pdfLibrary() {
  const address = new URL("vendor/pdf.min.mjs", location.href).href;
  const pdfjs = await import(address);
  pdfjs.GlobalWorkerOptions.workerSrc = new URL("vendor/pdf.worker.min.mjs", location.href).href;
  return pdfjs;
}

export function setupPageView({ getPDF, onViewChange, onPageState }) {
  const paged = get("word-paged"), edit = get("word-continuous");
  const viewport = get("word-page-view"), pages = get("word-pages"), status = get("word-page-status");
  const back = get("word-page-return"), retry = get("word-page-retry");
  const approximate = get("word-page-approximate");
  let active = false, version = 0, controller, loading, observer, timer, scrollFrame;
  let currentPage = 0, totalPages = 0;
  let approximateLayout = false;

  function stop() {
    version++;
    clearTimeout(timer);
    controller?.abort();
    observer?.disconnect();
    cancelAnimationFrame(scrollFrame);
    scrollFrame = null;
    currentPage = totalPages = 0;
    onPageState({ page: 0, total: 0, preview: active });
    loading?.destroy().catch(() => {});
    loading = null;
  }

  function showProblem(text) {
    status.textContent = text;
    back.hidden = retry.hidden = false;
  }

  async function render(top = 0, useApproximation = false) {
    stop();
    const id = version;
    const request = controller = new AbortController();
    pages.replaceChildren();
    back.hidden = retry.hidden = approximate.hidden = true;
    status.textContent = "Preparing the current document…";
    try {
      const [pdfjs, result] = await Promise.all([pdfLibrary(), getPDF(request.signal, useApproximation)]);
      if (id !== version) return;
      loading = pdfjs.getDocument({ data: result.bytes, isEvalSupported: false, disableFontFace: true });
      const pdf = await loading.promise;
      const first = (await pdf.getPage(1)).getViewport({ scale: 1 });
      if (id !== version) return;
      status.textContent = (useApproximation ? "Approximate layout · " : "") + pdf.numPages + (pdf.numPages === 1 ? " page" : " pages") +
        (result.staticObjects ? " · Embedded equations use their saved pictures." : "");
      observer = new IntersectionObserver((entries, watcher) => {
        for (const { isIntersecting, target } of entries) {
          if (!isIntersecting) continue;
          watcher.unobserve(target);
          paint(target).catch(() => { if (id === version) showProblem("Some pages couldn’t be displayed."); });
        }
      }, { root: viewport, rootMargin: "360px" });
      for (let number = 1; number <= pdf.numPages; number++) {
        const sheet = document.createElement("div"), canvas = document.createElement("canvas");
        sheet.className = "word-sheet";
        sheet.style.setProperty("--word-sheet-width", first.width * 4 / 3 + "px");
        canvas.width = first.width;
        canvas.height = first.height;
        canvas.dataset.page = number;
        canvas.setAttribute("aria-label", "Page " + number);
        sheet.append(canvas);
        pages.append(sheet);
        observer.observe(canvas);
      }
      totalPages = pdf.numPages;
      approximateLayout = useApproximation;
      viewport.scrollTop = top;
      reportPage();
      async function paint(canvas) {
        const page = await pdf.getPage(Number(canvas.dataset.page));
        if (id !== version) return;
        const view = page.getViewport({ scale: 1.5 });
        canvas.parentElement.style.setProperty("--word-sheet-width", view.width * 8 / 9 + "px");
        canvas.width = view.width;
        canvas.height = view.height;
        await page.render({ canvas, viewport: view }).promise;
        page.cleanup();
      }
    } catch (error) {
      if (id === version && !request.signal.aborted) {
        showProblem(error.message || "Page View couldn’t open.");
        approximate.hidden = !error.canApproximate || useApproximation;
      }
    }
  }

  function reportPage() {
    scrollFrame = null;
    if (!totalPages) return;
    // Page elements stay in document order; a binary search avoids measuring every page on scroll.
    const line = viewport.getBoundingClientRect().top + Math.min(64, viewport.clientHeight / 3);
    let first = 0, last = totalPages - 1;
    while (first < last) {
      const middle = Math.floor((first + last) / 2);
      if (pages.children[middle].getBoundingClientRect().bottom < line) first = middle + 1;
      else last = middle;
    }
    const page = first + 1;
    if (currentPage === page) return;
    currentPage = page;
    onPageState({ page, total: totalPages, preview: true, approximate: approximateLayout });
  }

  function show(enabled, top) {
    active = enabled;
    paged.setAttribute("aria-pressed", String(active));
    edit.setAttribute("aria-pressed", String(!active));
    viewport.hidden = !active;
    get("word-toolbar").hidden = active;
    get("word-edit-layout").hidden = active;
    if (active) {
      get("word-table-context").hidden = true;
      void render(top);
    } else {
      stop();
      pages.replaceChildren();
    }
  }

  paged.onclick = () => { if (!active) { show(true); onViewChange(); } };
  edit.onclick = () => { show(false); onViewChange(); };
  back.onclick = () => { edit.click(); edit.focus(); };
  retry.onclick = () => { viewport.focus(); void render(viewport.scrollTop); };
  approximate.onclick = () => { viewport.focus(); void render(0, true); };
  viewport.addEventListener("scroll", () => {
    onViewChange();
    if (scrollFrame == null) scrollFrame = requestAnimationFrame(reportPage);
  }, { passive: true });
  return {
    active: () => active, reset: () => show(false), restore: top => show(true, top),
    goTo(page) {
      if (!totalPages || !Number.isFinite(page)) return;
      pages.children[Math.max(1, Math.min(totalPages, Math.trunc(page))) - 1].scrollIntoView({ block: "start", inline: "nearest" });
      reportPage();
    },
    refresh() {
      if (!active) return;
      const top = viewport.scrollTop;
      stop();
      pages.replaceChildren();
      status.textContent = "Updating Page View…";
      timer = setTimeout(() => void render(top), 350);
    },
  };
}
