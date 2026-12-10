import { selectDocuments } from "./workspace-documents.js";
import { documentKindName as typeName } from "./latex-model.js";
import { confirmMotion } from "./workspace-motion.js";

const get = id => document.getElementById(id);
const node = (tag, className, text) => {
  const result = document.createElement(tag);
  result.className = className;
  result.textContent = text || "";
  return result;
};
const icon = name => '<svg class="icon" aria-hidden="true"><use href="#i-' + name + '"/></svg>';
const button = (label, className, action) => {
  const item = node("button", className, label);
  item.type = "button";
  item.onclick = action;
  return item;
};
const types = { word: "page", markdown: "code", latex: "latex" };
const headings = { all: "Documents", recent: "Recent", favorites: "Favorites" };
const dateFormat = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" });

export function confirmWorkspace({ title, text, apply, items = [], discard = false, destructive = false, handle }) {
  const dialog = get("workspace-confirm");
  const form = dialog.querySelector("form");
  const primary = get("workspace-confirm-apply");
  const status = get("workspace-confirm-status");
  get("workspace-confirm-title").textContent = title;
  get("workspace-confirm-text").textContent = text;
  const list = get("workspace-confirm-items");
  list.hidden = !items.length;
  list.open = items.length <= 4;
  list.querySelector("ul").replaceChildren(...items.map(item => node("li", "", item)));
  get("workspace-discard").hidden = !discard;
  primary.hidden = !apply;
  primary.classList.toggle("button-destructive", destructive);
  primary.textContent = apply || "";
  status.hidden = true;
  dialog.returnValue = "cancel";
  return new Promise(resolve => {
    const restore = document.activeElement;
    let waiting = false;
    const prevent = event => { if (waiting) event.preventDefault(); };
    const submit = async event => {
      const choice = event.submitter.value;
      if (waiting) { event.preventDefault(); return; }
      if (!handle || choice === "cancel") return;
      event.preventDefault();
      waiting = true;
      for (const item of form.querySelectorAll("button")) item.disabled = true;
      status.hidden = true;
      try {
        await handle(choice);
        dialog.close(choice);
      } catch (error) {
        status.textContent = error.message;
        status.hidden = false;
      } finally {
        for (const item of form.querySelectorAll("button")) item.disabled = false;
        waiting = false;
      }
    };
    form.addEventListener("submit", submit);
    dialog.addEventListener("cancel", prevent);
    dialog.addEventListener("close", () => {
      form.removeEventListener("submit", submit);
      dialog.removeEventListener("cancel", prevent);
      if (restore?.isConnected) restore.focus({ preventScroll: true });
      resolve(dialog.returnValue);
    }, { once: true });
    dialog.showModal();
  });
}

export function setupWorkspaceUI({ model, current, open, close, action, create, scope, selectSort, retry, readExcerpt, move,
  removeSelected, projectFor, durable }) {
  const tabList = get("document-tabs");
  const libraryList = get("library-list");
  const search = get("library-search");
  const sort = get("library-sort");
  const collectionBar = get("library-projects");
  const workspace = get("library-workspace");
  let kind = "";
  let collectionKey;
  let libraryState = "loading";
  let libraryKey;
  let tabKey;
  let lastActive;
  let debounce;
  let selected;
  let detailKey;
  let visibleRows = [], selectionMode = false, anchor, filterKey, activeMenu;
  const selection = new Set();
  const selectionButton = get("library-select");
  const notice = get("library-selection-notice");
  const detail = get("library-detail");
  const detailsOpen = get("library-detail-open");
  const detailQuery = matchMedia("(max-width: 840px)");

  const typeButtons = [...get("library-type-filter").querySelectorAll("button")];
  for (const button of typeButtons) button.onclick = () => {
    kind = button.dataset.libraryType;
    for (const item of typeButtons) item.setAttribute("aria-pressed", String(item === button));
    drawLibrary();
  };
  const displays = [...get("library-display").querySelectorAll("button")];
  for (const button of displays) button.onclick = () => {
    workspace.dataset.display = button.dataset.libraryDisplay;
    for (const item of displays) item.setAttribute("aria-pressed", String(item === button));
  };
  get("project-new-document").onclick = create;
  get("project-open-file").onclick = () => get("file").click();
  get("project-presets").onclick = () => get("presets-manage").click();

  function renderCollections(collections, total, visible) {
    collectionBar.hidden = !visible;
    if (!visible) return;
    const counts = new Map();
    for (const row of model.rows()) {
      const id = projectFor(row.id)?.id;
      if (id) counts.set(id, (counts.get(id) || 0) + 1);
    }
    const cards = [{ id: null, name: "All documents", count: total },
      ...collections.map(project => ({ ...project, count: counts.get(project.id) || 0 }))];
    const key = JSON.stringify(cards);
    if (key === collectionKey) return;
    collectionKey = key;
    const focused = document.activeElement?.closest(".library-collection")?.dataset.collection;
    collectionBar.replaceChildren(...cards.map(({ id, name, count }) => {
      const card = button("", "library-collection", () => scope(id ? "project" : "all", id));
      card.dataset.collection = id || "";
      if (!id) card.setAttribute("aria-current", "page");
      const mark = node("span", "library-collection-icon");
      mark.innerHTML = icon(id ? "folder" : "library");
      const title = node("span", "library-collection-title");
      title.append(node("strong", "", name), node("small", "", count + (count === 1 ? " document" : " documents")));
      card.append(mark, title);
      return card;
    }));
    if (focused !== undefined) collectionBar.querySelector('[data-collection="' + CSS.escape(focused) + '"]')?.focus();
  }

  function syncSelection() {
    selectionButton.setAttribute("aria-pressed", String(selectionMode));
    selectionButton.textContent = selectionMode ? "Done" : "Select";
    get("library-batch").hidden = !selectionMode;
    const count = get("library-selected-count");
    const label = selection.size + " selected";
    if (count.textContent !== label) {
      count.textContent = label;
      if (selectionMode) confirmMotion(count);
    }
    get("library-clear").disabled = get("library-delete-selected").disabled = !selection.size;
    get("library-move-selected").disabled = !selection.size || !durable();
    get("library-move-selected").title = durable() ? "" : "Turn on Remember draft in Settings to move documents.";
    for (const item of libraryList.children) {
      const checkbox = item.querySelector(".library-checkbox");
      checkbox.hidden = !selectionMode;
      checkbox.checked = selection.has(item.dataset.row);
      item.toggleAttribute("data-batch-selected", checkbox.checked);
    }
  }

  function clearSelection(message = "") {
    selection.clear();
    anchor = null;
    notice.textContent = message;
    syncSelection();
  }

  function choose(row, event, checked = !selection.has(row.id)) {
    selectionMode = true;
    notice.textContent = "";
    const to = visibleRows.findIndex(item => item.id === row.id);
    const from = event.shiftKey ? visibleRows.findIndex(item => item.id === anchor) : -1;
    const range = from < 0 ? [row] : visibleRows.slice(Math.min(from, to), Math.max(from, to) + 1);
    for (const item of range) {
      if (checked) selection.add(item.id);
      else selection.delete(item.id);
    }
    if (from < 0) anchor = row.id;
    syncSelection();
  }

  function selectAll() {
    selectionMode = true;
    notice.textContent = "";
    for (const row of visibleRows) selection.add(row.id);
    syncSelection();
  }
  const selectedRows = () => visibleRows.filter(row => selection.has(row.id));
  selectionButton.onclick = () => { selectionMode = !selectionMode; clearSelection(); };
  get("library-select-all").onclick = selectAll;
  get("library-clear").onclick = () => clearSelection();
  get("library-move-selected").onclick = () => move(selectedRows());
  get("library-delete-selected").onclick = async () => {
    if (await removeSelected(selectedRows())) { selectionMode = false; clearSelection(); }
  };
  get("library-workspace").addEventListener("keydown", event => {
    if (event.ctrlKey && event.key.toLowerCase() === "a" && (libraryList.contains(event.target) || selectionMode) &&
        (!event.target.closest("input") || event.target.type === "checkbox")) {
      event.preventDefault();
      selectAll();
    }
  });
  document.addEventListener("pointerdown", event => {
    if (activeMenu && !activeMenu.contains(event.target)) activeMenu.open = false;
  });
  window.addEventListener("resize", () => { if (activeMenu) activeMenu.open = false; });
  get("library-workspace").addEventListener("scroll", event => {
    if (activeMenu && !activeMenu.contains(event.target)) activeMenu.open = false;
  }, true);

  function selectDetail(row) {
    selected = row?.id;
    detail.hidden = !row || detailQuery.matches;
    const key = row && !detail.hidden ? JSON.stringify([row.id, row.name, row.revision, row.updatedAt]) : null;
    if (key === detailKey) return;
    detailKey = key;
    const excerpt = get("library-detail-excerpt");
    excerpt.textContent = "";
    if (!key) return;
    get("library-detail-title").textContent = row.name;
    get("library-detail-meta").textContent = typeName(row.kind) + " · " + dateFormat.format(row.updatedAt);
    for (const item of libraryList.children) item.toggleAttribute("data-selected", item.dataset.row === selected);
    void readExcerpt(row).then(text => {
      if (detailKey === key) excerpt.textContent = text || "No text to preview.";
    }).catch(() => {
      if (detailKey === key) excerpt.textContent = "Preview unavailable. Open the document to view it.";
    });
  }

  detailsOpen.onclick = () => { if (selected) void open(selected); };
  detailQuery.addEventListener("change", () => { libraryKey = undefined; drawLibrary(); });

  function renderTabs() {
    const ids = model.order();
    const active = current().active;
    const data = ids.map(id => {
      const tab = model.get(id);
      return [id, tab.kind, tab.name, model.dirty(tab), tab.status === "failed", id === active];
    });
    const key = JSON.stringify(data);
    get("document-tabstrip").hidden = !ids.length;
    if (tabKey === key) return;
    tabKey = key;
    const previous = document.activeElement?.dataset.tabAction;
    tabList.replaceChildren(...data.map(([id, kind, title, dirty, failed, selected]) => {
      const item = node("div", "workspace-tab");
      item.dataset.kind = kind;
      item.toggleAttribute("data-selected", selected);
      const openTab = button("", "workspace-tab-title", () => void open(id));
      openTab.innerHTML = icon(types[kind]);
      openTab.append(node("span", "", title));
      openTab.id = "open-tab-" + id;
      openTab.dataset.tabAction = id;
      openTab.dataset.documentId = id;
      openTab.setAttribute("role", "tab");
      openTab.setAttribute("aria-selected", String(selected));
      openTab.setAttribute("aria-controls", kind + "-workspace");
      openTab.setAttribute("aria-label", title + ", " + typeName(kind) + (failed ? ", save failed" : dirty ? ", unsaved changes" : ""));
      openTab.title = title;
      openTab.tabIndex = selected || !active && id === ids[0] ? 0 : -1;
      if (dirty) {
        const marker = node("span", failed ? "tab-dirty tab-failed" : "tab-dirty");
        marker.setAttribute("aria-hidden", "true");
        openTab.append(marker);
      }
      const closeTab = button("", "tab-close button-quiet", () => void close(id));
      closeTab.innerHTML = icon("close");
      closeTab.setAttribute("aria-label", "Close " + title);
      closeTab.dataset.tabAction = "close:" + id;
      item.append(openTab, closeTab);
      return item;
    }));
    if (previous) tabList.querySelector('[data-tab-action="' + CSS.escape(previous) + '"]')?.focus({ preventScroll: true });
    if (active) {
      const target = get("open-tab-" + active);
      target?.scrollIntoView({ block: "nearest", inline: "nearest" });
      if (active !== lastActive) confirmMotion(target);
    }
    lastActive = active;
  }

  function rowFor(row) {
    const item = node("li", "library-row");
    item.dataset.row = row.id;
    item.dataset.kind = row.kind;
    const main = button("", "library-open", event => {
      if (event.ctrlKey || event.metaKey || event.shiftKey || selectionMode) choose(row, event);
      else if (event.detail === 0 || detailQuery.matches) void open(row.id);
      else selectDetail(row);
    });
    main.ondblclick = () => { if (!selectionMode && !detailQuery.matches) void open(row.id); };
    const kind = node("span", "library-type");
    kind.innerHTML = icon(types[row.kind]);
    const copy = node("span", "library-copy");
    const project = projectFor(row.id);
    const tab = model.get(row.id);
    const save = tab?.status === "failed" ? "Save failed" : tab?.status === "saving" ? "Saving…" :
      row.revision ? "Saved locally" : "Session only";
    copy.append(node("strong", "", row.name), node("span", "", [typeName(row.kind), project?.name || "Unassigned",
      dateFormat.format(row.updatedAt), save].join(" · ")));
    main.append(kind, copy);
    main.title = row.name + " — " + (detailQuery.matches ? "Open" : "Double-click or press Enter to open");
    main.dataset.libraryAction = "open";
    main.onfocus = () => selectDetail(row);
    const favorite = button("", "button icon-button button-quiet library-favorite", () => void action(row, "favorite"));
    favorite.innerHTML = icon("star");
    favorite.setAttribute("aria-label", "Favorite " + row.name);
    favorite.setAttribute("aria-pressed", String(row.favorite));
    favorite.dataset.libraryAction = "favorite";
    const more = node("details", "library-row-menu");
    const summary = node("summary", "button button-quiet icon-button");
    summary.innerHTML = icon("more");
    summary.setAttribute("aria-label", "Actions for " + row.name);
    summary.dataset.libraryAction = "more";
    const actions = node("div", "library-row-actions");
    for (const [command, label] of [["open", "Open"], ["rename", "Rename"], ["duplicate", "Duplicate"], ["move", "Move to project…"],
      ["favorite", row.favorite ? "Remove from favorites" : "Add to favorites"], ["delete", "Delete draft…"]]) {
      const entry = button(label, "", () => {
        more.open = false;
        summary.focus();
        if (command === "open") void open(row.id);
        else if (command === "move") move([row]);
        else void action(row, command);
      });
      entry.disabled = command === "move" && !durable();
      actions.append(entry);
    }
    more.ontoggle = () => {
      if (!more.open) { if (activeMenu === more) activeMenu = null; return; }
      if (activeMenu && activeMenu !== more) activeMenu.open = false;
      activeMenu = more;
      const bounds = summary.getBoundingClientRect();
      const height = actions.offsetHeight;
      actions.style.top = Math.max(6, bounds.bottom + height + 8 > innerHeight ? bounds.top - height - 4 : bounds.bottom + 4) + "px";
      actions.style.left = Math.max(6, bounds.right - actions.offsetWidth) + "px";
    };
    more.onkeydown = event => {
      if (event.key === "Escape" && more.open) { event.preventDefault(); more.open = false; summary.focus(); }
    };
    item.oncontextmenu = event => { event.preventDefault(); more.open = true; summary.focus(); };
    const checkbox = node("input", "library-checkbox");
    checkbox.type = "checkbox";
    checkbox.dataset.libraryAction = "select";
    checkbox.setAttribute("aria-label", "Select " + row.name);
    checkbox.onclick = event => choose(row, event, checkbox.checked);
    more.append(summary, actions);
    item.append(checkbox, main, favorite, more);
    return item;
  }

  function drawLibrary() {
    if (get("library-workspace").hidden) return;
    const { view, project, projectIds, collections, preset } = current();
    const filter = { view, projectIds, kind, search: search.value, sort: sort.value };
    const rows = selectDocuments(model.rows(), filter);
    renderCollections(collections, model.rows().length, view === "all" && libraryState === "ready");
    const key = JSON.stringify([libraryState, filter.view, filter.search, filter.sort, kind, project, preset, rows, projectIds?.size, durable(),
      rows.map(row => [projectFor(row.id)?.name, model.get(row.id)?.status])]);
    if (key === libraryKey) return;
    libraryKey = key;
    visibleRows = rows;
    const nextFilter = JSON.stringify([filter.view, filter.search.trim(), kind, project?.id]);
    if (nextFilter !== filterKey) {
      const cleared = selection.size > 0;
      selectionMode = false;
      clearSelection(cleared ? "Selection cleared when the view changed." : "");
      filterKey = nextFilter;
    } else {
      const ids = new Set(rows.map(row => row.id));
      for (const id of selection) if (!ids.has(id)) selection.delete(id);
    }
    const previous = document.activeElement?.closest("[data-row]")?.dataset.row;
    const previousAction = document.activeElement?.dataset.libraryAction;
    get("library-title").textContent = project?.name || headings[view] || headings.all;
    get("library-heading-symbol").setAttribute("href", "#i-" + (project ? "folder" : view === "favorites" ? "star" : view === "recent" ? "history" : "library"));
    get("library-subtitle").textContent = project ? "Project workspace" :
      view === "favorites" ? "Documents you’ve starred." : view === "recent" ? "Documents edited in the last seven days." : "Browse and organize your documents.";
    get("project-actions").hidden = get("project-summary").hidden = !project;
    if (project) {
      const count = projectIds.size;
      get("project-document-count").textContent = count + (count === 1 ? " document" : " documents");
      get("project-active-preset").textContent = preset ? "Default preset · " + preset.name : "No default preset";
    }
    get("library-location").textContent = get("library-title").textContent;
    get("library-count").textContent = libraryState !== "ready" ? "" : rows.length + (rows.length === 1 ? " document" : " documents");
    const state = get("library-state");
    const content = [];
    if (libraryState === "loading") content.push(node("p", "", "Loading documents…"));
    else if (libraryState === "error") {
      content.push(node("h2", "", "Saved documents are unavailable"),
        node("p", "", "Try opening the library again."), button("Retry", "button button-outline", retry));
    } else if (!rows.length) {
      const iconBox = node("div", "library-empty-icon");
      iconBox.innerHTML = icon("library");
      content.push(iconBox);
      if (filter.search.trim() || kind) {
        content.push(node("h2", "", "No matching documents"),
          button("Clear filters", "button button-outline", () => { search.value = ""; typeButtons[0].click(); search.focus(); }));
      } else if (project) {
        content.push(node("h2", "", "This project is empty"),
          node("p", "", "Create a document here or select documents in the library to move them into this project."),
          button("New document", "button button-primary", create));
      } else if (view !== "all") {
        content.push(node("h2", "", view === "favorites" ? "No favorites yet" : "No recently edited documents"),
          button("Browse documents", "button button-outline", () => scope("all")));
      } else {
        content.push(node("h2", "", "Start a document"),
          node("p", "", "Write in Markdown, format pages in Word, or typeset a paper in LaTeX."));
        const actions = node("div", "library-empty-actions");
        actions.append(button("New document", "button button-primary", create),
          button("Open file", "button button-outline", () => get("file").click()));
        content.push(actions);
        if (!durable()) content.push(node("p", "library-storage-hint", "New drafts stay in this session until you enable local draft storage."),
          button("Set up local storage", "text-action", () => get("project-storage-settings").click()));
      }
    }
    state.replaceChildren(...content);
    state.hidden = !content.length;
    libraryList.replaceChildren(...rows.map(rowFor));
    selectionButton.hidden = libraryState !== "ready" || !rows.length;
    if (!rows.length) selectionMode = false;
    syncSelection();
    get("library-columns").hidden = libraryState !== "ready" || !rows.length;
    selectDetail(libraryState === "ready" ? rows.find(row => row.id === selected) || rows[0] : undefined);
    for (const item of libraryList.children) item.toggleAttribute("data-selected", !detail.hidden && item.dataset.row === selected);
    if (previous && previousAction) {
      const row = libraryList.querySelector('[data-row="' + CSS.escape(previous) + '"]');
      row?.querySelector('[data-library-action="' + previousAction + '"]')?.focus({ preventScroll: true });
    }
  }

  search.addEventListener("input", () => { clearTimeout(debounce); debounce = setTimeout(drawLibrary, 90); });
  sort.addEventListener("change", () => { selectSort(sort.value); drawLibrary(); });

  return {
    render() { renderTabs(); drawLibrary(); },
    view() { libraryKey = undefined; drawLibrary(); },
    sort(value) { sort.value = value; },
    state(value) { libraryState = value; drawLibrary(); },
  };
}

export function setupCommands(getItems) {
  const dialog = get("command-palette");
  const query = get("command-query");
  const results = get("command-results");
  let selection = 0;
  let choices = [];
  let previous;

  function render() {
    const search = query.value.trim().toLocaleLowerCase();
    choices = getItems().filter(item => item.label.toLocaleLowerCase().includes(search)).slice(0, 14);
    selection = Math.max(0, Math.min(selection, choices.length - 1));
    let group;
    const entries = [];
    choices.forEach((item, index) => {
      if (item.group !== group) {
        group = item.group;
        entries.push(node("h3", "command-group", group));
      }
      const control = button("", "command-item", () => run(index));
      control.toggleAttribute("data-selected", index === selection);
      control.innerHTML = icon(item.icon);
      control.append(node("span", "", item.label));
      if (item.hint) control.append(node("kbd", "", item.hint));
      entries.push(control);
    });
    results.replaceChildren(...(entries.length ? entries : [node("p", "command-empty", "No matching commands or documents.")]));
    get("command-selection").textContent = choices[selection]?.label || "No matching commands or documents.";
  }

  function run(index) {
    const action = choices[index]?.run;
    if (!action) return;
    dialog.close("run");
    action();
  }

  function open() {
    if (document.querySelector("dialog[open]")) return;
    previous = document.activeElement;
    query.value = "";
    selection = 0;
    dialog.returnValue = "";
    render();
    dialog.showModal();
    query.focus();
  }

  query.addEventListener("input", () => { selection = 0; render(); });
  query.addEventListener("keydown", event => {
    if (event.key === "Enter") { event.preventDefault(); run(selection); return; }
    if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
    event.preventDefault();
    selection += event.key === "ArrowDown" ? 1 : -1;
    render();
    results.querySelector("[data-selected]")?.scrollIntoView({ block: "nearest" });
  });
  dialog.addEventListener("close", () => { if (dialog.returnValue !== "run") previous?.focus({ preventScroll: true }); });
  get("commands-close").onclick = () => dialog.close();
  get("commands-open").onclick = open;
  return open;
}
