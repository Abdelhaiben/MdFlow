const get = id => document.getElementById(id);
const levels = ["50", "75", "100", "125", "150", "200"];
const pageSetup = (width, height) => {
  const narrow = Math.min(width, height), long = Math.max(width, height);
  const name = Math.abs(narrow - 595.28) < 2 && Math.abs(long - 841.89) < 2 ? "A4" :
    Math.abs(narrow - 612) < 2 && Math.abs(long - 792) < 2 ? "Letter" : Math.round(width) + " × " + Math.round(height) + " pt";
  return name + " · " + (width > height ? "Landscape" : "Portrait");
};

export function setupWordStudio({ current, goTo, templates, family }) {
  const frame = get("word-studio-body"), panel = get("word-inspector"), toggle = get("word-inspector-toggle");
  const workspace = get("word-workspace"), paper = get("word-paper"), canvas = paper.parentElement;
  const ruler = get("word-ruler");
  const printControls = get("word-print-controls"), screenControls = get("word-screen-controls");
  const select = get("word-zoom"), previous = get("word-page-prev"), next = get("word-page-next"), number = get("word-page-number");
  const pageNavigation = get("word-page-navigation"), zoomControls = select.parentElement;
  let pages = { page: 0, total: 0, preview: false };
  let rulerWidth = 0;

  function renderRuler() {
    const sections = current()?.nativeWord?.model.sections;
    const section = sections?.[0];
    const width = section?.width;
    ruler.hidden = pages.preview || !paper.hasAttribute("data-native-paper") || !(width > 0) ||
      sections.some(page => page.width !== width || page.margins.left !== section.margins.left ||
        page.margins.right !== section.margins.right);
    if (ruler.hidden) return;
    ruler.setAttribute("aria-label", "Page ruler in centimetres, " + (width * 2.54 / 72).toFixed(1) + " centimetres wide");
    ruler.style.setProperty("--ruler-page-width", width + "pt");
    ruler.style.setProperty("--ruler-left", section.margins.left * 100 / width + "%");
    ruler.style.setProperty("--ruler-right", section.margins.right * 100 / width + "%");
    if (rulerWidth === width) return;
    rulerWidth = width;
    const centimeters = width * 2.54 / 72;
    ruler.replaceChildren(...Array.from({ length: Math.floor(centimeters) }, (_, index) => {
      const mark = document.createElement("span");
      mark.style.insetInlineStart = (index + 1) * 100 / centimeters + "%";
      mark.textContent = String(index + 1);
      return mark;
    }));
  }
  function close(restoreFocus = false) {
    if (panel.hidden) return;
    panel.hidden = true;
    frame.removeAttribute("data-inspector");
    toggle.setAttribute("aria-expanded", "false");
    if (restoreFocus) toggle.focus();
  }

  function render() {
    renderRuler();
    if (panel.hidden) return;
    const tab = current();
    if (tab?.kind !== "word") { close(); return; }
    const native = tab.wordOriginal, model = tab.nativeWord?.model;
    get("word-inspector-name").textContent = tab.name;
    get("word-inspector-source").textContent = native?.design === "original" || tab.verifiedWordDesign ?
      "Native DOCX preserved" : "Word document";
    const setup = model?.sections[0];
    const paper = get("word-paper-size").value, orientation = get("word-orientation").selectedOptions[0]?.textContent;
    get("word-inspector-paper").textContent = setup ? pageSetup(setup.width, setup.height) :
      native?.design === "original" ? "See Page View" : [paper, orientation].filter(Boolean).join(" · ");
    get("word-inspector-revision").textContent = tab.revision ? String(tab.revision) : "Session only";
    get("word-inspector-pages-row").hidden = !pages.total;
    get("word-inspector-pages").textContent = pages.total ? pages.total + (pages.approximate ? " (approximate)" : "") : "";
    get("word-inspector-styles").hidden = pages.preview;
    get("word-inspector-layout").hidden = Boolean(model);
  }

  function updatePages(state) {
    pages = state;
    const container = state.preview ? printControls : screenControls;
    if (pageNavigation.parentElement !== container) container.append(pageNavigation, zoomControls);
    printControls.hidden = !state.preview;
    pageNavigation.hidden = !state.total;
    number.max = String(state.total);
    if (document.activeElement !== number || !state.total) number.value = state.page || "";
    get("word-page-total").textContent = state.total ? "of " + state.total : "";
    previous.disabled = state.page <= 1;
    next.disabled = state.page >= state.total;
    render();
  }

  function setZoom() {
    const fit = select.value === "fit";
    workspace.toggleAttribute("data-fit-word", fit);
    let scale = Number(select.value) / 100;
    if (fit) {
      const style = getComputedStyle(canvas);
      const available = canvas.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
      scale = available > 0 && paper.offsetWidth ? Math.min(1, available / paper.offsetWidth) : 1;
    }
    if (workspace.style.getPropertyValue("--word-zoom") !== String(scale)) {
      workspace.style.setProperty("--word-zoom", scale);
      canvas.dispatchEvent(new Event("word-zoom"));
    }
    get("word-zoom-out").disabled = select.value === levels[0];
    get("word-zoom-in").disabled = select.value === levels.at(-1);
  }
  function stepZoom(delta) {
    const level = select.value === "fit" ? levels.indexOf("100") : levels.indexOf(select.value);
    select.value = levels[Math.max(0, Math.min(levels.length - 1, level + delta))];
    setZoom();
  }

  toggle.onclick = () => {
    if (!panel.hidden) { close(true); return; }
    if (get("ai-panel").hidden === false) {
      get("ai-close").click();
      if (!get("ai-panel").hidden) return;
    }
    get("word-layout-menu").open = false;
    panel.hidden = false;
    frame.setAttribute("data-inspector", "");
    toggle.setAttribute("aria-expanded", "true");
    render();
    get("word-inspector-close").focus();
  };
  get("word-inspector-close").onclick = () => close(true);
  panel.addEventListener("keydown", event => {
    if (event.key === "Escape") { event.stopPropagation(); close(true); }
  });
  const assistant = get("ai-panel");
  new MutationObserver(() => { if (!assistant.hidden) close(); }).observe(assistant, { attributes: true, attributeFilter: ["hidden"] });
  get("word-inspector-paragraph").onclick = () => {
    get("word-format").open = true;
    get("paragraph-menu").open = true;
    get("paragraph-align").focus();
  };
  get("word-inspector-templates").onclick = templates;
  get("word-inspector-family").onclick = family;
  get("word-inspector-layout").onclick = () => {
    get("word-layout-menu").open = true;
    get("word-paper-size").focus();
  };
  previous.onclick = () => goTo(pages.page - 1);
  next.onclick = () => goTo(pages.page + 1);
  number.onchange = () => {
    const page = Number.isFinite(number.valueAsNumber) ? Math.max(1, Math.min(pages.total, Math.trunc(number.valueAsNumber))) : pages.page;
    number.value = page;
    goTo(page);
  };
  select.onchange = setZoom;
  get("word-zoom-out").onclick = () => stepZoom(-1);
  get("word-zoom-in").onclick = () => stepZoom(1);
  const layout = new ResizeObserver(() => { if (select.value === "fit") setZoom(); });
  layout.observe(canvas);
  const paperSetup = new MutationObserver(() => {
    if (select.value === "fit") setZoom();
    renderRuler();
  });
  paperSetup.observe(paper, { attributes: true, attributeFilter: ["data-native-paper", "style"] });
  setZoom();

  return { close, render, updatePages, selection(text) { get("word-inspector-selection").textContent = text; } };
}
