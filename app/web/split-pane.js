export function setupSplitPane({ grid, divider, preference, onResize, onSave,
  widthProperty = "--markdown-width", leadingName = "Markdown", trailingName = "Preview", minimumWidth = 300 }) {
  let share = Number.isFinite(preference) && preference > 0 && preference < 1 ? preference : 0.5;
  let drag = null;

  function limits() {
    const width = grid.clientWidth - divider.offsetWidth;
    const minimum = Math.min(minimumWidth, width / 2);
    return { width, minimum, maximum: width - minimum };
  }

  function render(fraction = share) {
    if (!divider.offsetWidth) return;
    const { width, minimum, maximum } = limits();
    const left = Math.max(minimum, Math.min(maximum, width * fraction));
    const percent = value => Math.round(value / width * 100);
    grid.style.setProperty(widthProperty, left + "px");
    divider.setAttribute("aria-valuemin", String(percent(minimum)));
    divider.setAttribute("aria-valuemax", String(percent(maximum)));
    divider.setAttribute("aria-valuenow", String(percent(left)));
    divider.setAttribute("aria-valuetext", leadingName + " " + percent(left) + "%, " + trailingName + " " + (100 - percent(left)) + "%");
    onResize();
    return left;
  }

  function moveTo(left) {
    const { width, minimum, maximum } = limits();
    return Math.max(minimum, Math.min(maximum, left)) / width;
  }

  divider.addEventListener("pointerdown", event => {
    if (!event.isPrimary || event.button !== 0) return;
    event.preventDefault();
    divider.focus({ preventScroll: true });
    drag = { id: event.pointerId, x: event.clientX, left: render(), next: null };
    divider.setPointerCapture(event.pointerId);
  });
  divider.addEventListener("pointermove", event => {
    if (drag?.id !== event.pointerId || Math.abs(event.clientX - drag.x) < 2 && drag.next === null) return;
    drag.next = moveTo(drag.left + event.clientX - drag.x);
    grid.toggleAttribute("data-resizing", true);
    render(drag.next);
  });
  function finish(event) {
    if (drag?.id !== event.pointerId) return;
    const next = event.type === "pointerup" ? drag.next : null;
    drag = null;
    grid.removeAttribute("data-resizing");
    if (next !== null) {
      share = next;
      onSave(share);
    }
    render();
  }
  for (const type of ["pointerup", "pointercancel", "lostpointercapture"]) {
    divider.addEventListener(type, finish);
  }

  divider.addEventListener("keydown", event => {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    event.preventDefault();
    share = moveTo(render() + (event.key === "ArrowLeft" ? -16 : 16));
    render();
    onSave(share);
  });
  new ResizeObserver(() => render(drag?.next ?? share)).observe(grid);
  render();
}
