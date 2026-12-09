import { confirmMotion, moveChrome } from "./workspace-motion.js";

const get = id => document.getElementById(id);

export function setupPreferences() {
  const dialog = get("settings-dialog");
  const category = get("preferences-category");
  const buttons = [...dialog.querySelectorAll("[data-preference]")];
  const scroll = dialog.querySelector(".preferences-scroll");
  function select(key) {
    category.value = key;
    for (const button of buttons) {
      const current = button.dataset.preference === key;
      if (current) button.setAttribute("aria-current", "page");
      else button.removeAttribute("aria-current");
      get("preferences-" + button.dataset.preference).hidden = !current;
    }
    scroll.scrollTop = 0;
    dialog.dispatchEvent(new CustomEvent("preferences-category", { detail: key }));
  }
  for (const button of buttons) button.onclick = () => select(button.dataset.preference);
  category.onchange = () => select(category.value);
  return function open(key = category.value) {
    if (!dialog.open) dialog.showModal();
    select(key);
    get("preferences-" + key + "-title").focus({ preventScroll: true });
  };
}

export function setupWorkspaceLayout({ active, focusEditor }) {
  const shell = document.querySelector(".app-shell");
  const context = shell.querySelector(".command-context");
  const rail = get("workspace-rail"), railButton = get("rail-toggle");
  const sidebar = get("layout-sidebar"), compact = get("layout-toolbar");
  const viewMenu = get("view-menu"), exit = get("exit-focus"), enter = get("enter-focus");
  const drawer = matchMedia("(max-width: 760px)");
  const key = "mdflow:workspace-layout";
  let inFocus = false;
  try {
    const saved = JSON.parse(localStorage.getItem(key));
    sidebar.checked = saved?.collapsed === true;
    compact.checked = saved?.compact === true;
  } catch { /* Keep layout choices for this session. */ }

  function paint() {
    shell.toggleAttribute("data-sidebar-collapsed", sidebar.checked && !drawer.matches);
    shell.toggleAttribute("data-toolbar-compact", compact.checked);
    shell.toggleAttribute("data-focus-mode", inFocus);
    railButton.setAttribute("aria-expanded", String(drawer.matches ? rail.classList.contains("rail-open") : !sidebar.checked));
    const label = drawer.matches ? "Navigation" : sidebar.checked ? "Expand sidebar" : "Collapse sidebar";
    railButton.setAttribute("aria-label", label);
    railButton.title = label;
    enter.disabled = !active();
    exit.hidden = !inFocus;
    sidebar.disabled = drawer.matches;
  }
  function closeRail() {
    rail.classList.remove("rail-open");
    paint();
  }
  function store() {
    try { localStorage.setItem(key, JSON.stringify({ collapsed: sidebar.checked, compact: compact.checked })); }
    catch { /* Keep layout choices for this session. */ }
    moveChrome([context, rail.querySelector(".brand img")], paint);
  }
  function setFocus(next, restoreFocus = true) {
    if (next && !active()) return;
    viewMenu.open = false;
    moveChrome([context], () => {
      inFocus = next;
      closeRail();
    });
    if (next) confirmMotion(exit);
    if (restoreFocus) {
      if (inFocus) focusEditor();
      else viewMenu.querySelector("summary").focus();
    }
  }

  sidebar.onchange = compact.onchange = store;
  enter.onclick = () => setFocus(true);
  exit.onclick = () => setFocus(false);
  drawer.addEventListener("change", closeRail);
  railButton.onclick = () => {
    if (drawer.matches) {
      const open = rail.classList.toggle("rail-open");
      paint();
      if (open) rail.querySelector("button")?.focus();
    } else {
      sidebar.checked = !sidebar.checked;
      store();
    }
  };
  document.addEventListener("pointerdown", event => {
    if (rail.classList.contains("rail-open") && !rail.contains(event.target) && !railButton.contains(event.target)) closeRail();
  });
  viewMenu.addEventListener("focusout", event => {
    if (!viewMenu.contains(event.relatedTarget)) viewMenu.open = false;
  });
  paint();
  return {
    closeRail,
    update() {
      if (!active() && inFocus) setFocus(false, false);
      else paint();
    },
    toggleFocus() { setFocus(!inFocus); },
    escape() {
      if (viewMenu.open) { viewMenu.open = false; viewMenu.querySelector("summary").focus(); }
      else if (rail.classList.contains("rail-open")) { closeRail(); railButton.focus(); }
      else if (inFocus) setFocus(false);
      else return false;
      return true;
    },
  };
}
