import { selectDocuments } from "./workspace-documents.js";
import { documentKindName as typeName } from "./latex-model.js";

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

export function confirmWorkspace({ title, text, apply, discard = false, handle }) {
  const dialog = get("workspace-confirm");
  const form = dialog.querySelector("form");
  const primary = get("workspace-confirm-apply");
  const status = get("workspace-confirm-status");
  get("workspace-confirm-title").textContent = title;
  get("workspace-confirm-text").textContent = text;
  get("workspace-discard").hidden = !discard;
  primary.hidden = !apply;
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

export function setupWorkspaceUI({ model, current, open, close, action, create, scope, selectSort, retry, readExcerpt, move }) {
  const tabList = get("document-tabs");
  const libraryList = get("library-list");
  const search = get("library-search");
  const sort = get("library-sort");
  let libraryState = "loading";
  let libraryKey;
  let tabKey;
  let debounce;
  let selected;
  let detailKey;
  const detail = get("library-detail");
  const detailsOpen = get("library-detail-open");
  const detailQuery = matchMedia("(max-width: 840px)");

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
    if (active) get("open-tab-" + active)?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }

  function rowFor(row) {
    const item = node("li", "library-row");
    item.dataset.row = row.id;
    const main = button("", "library-open", () => void open(row.id));
    const kind = node("span", "library-type");
    kind.innerHTML = icon(types[row.kind]);
    const copy = node("span", "library-copy");
    copy.append(node("strong", "", row.name), node("span", "", typeName(row.kind) + " · " + dateFormat.format(row.updatedAt)));
    main.append(kind, copy);
    main.title = row.name;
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
    for (const [command, label] of [["rename", "Rename"], ["move", "Move to project…"], ["duplicate", "Duplicate"], ["delete", "Delete"]]) {
      actions.append(button(label, "", () => { more.open = false; summary.focus(); void (command === "move" ? move(row) : action(row, command)); }));
    }
    more.append(summary, actions);
    item.append(main, favorite, more);
    return item;
  }

  function drawLibrary() {
    if (get("library-workspace").hidden) return;
    const { view, project, projectIds } = current();
    const filter = { view, projectIds, search: search.value, sort: sort.value };
    const rows = selectDocuments(model.rows(), filter);
    const key = JSON.stringify([libraryState, filter.view, filter.search, filter.sort, project, rows]);
    if (key === libraryKey) return;
    libraryKey = key;
    const previous = document.activeElement?.closest("[data-row]")?.dataset.row;
    const previousAction = document.activeElement?.dataset.libraryAction;
    get("library-title").textContent = project?.name || headings[view] || headings.all;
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
      if (filter.search.trim()) {
        content.push(node("h2", "", "No matching documents"),
          button("Clear search", "button button-outline", () => { search.value = ""; drawLibrary(); search.focus(); }));
      } else if (project) {
        content.push(node("h2", "", "This project is empty"),
          node("p", "", "Create a document here or move one from All Documents."));
        const actions = node("div", "library-empty-actions");
        actions.append(button("New Markdown document", "button button-primary", () => create("markdown")),
          button("New Word document", "button button-outline", () => create("word")),
          button("New LaTeX document", "button button-outline", () => create("latex")));
        content.push(actions);
      } else if (view !== "all") {
        content.push(node("h2", "", view === "favorites" ? "No favorites yet" : "No recently edited documents"),
          button("Browse documents", "button button-outline", () => scope("all")));
      } else {
        content.push(node("h2", "", "Start a document"), node("p", "", "Write in Markdown or open a file you already have."));
        const actions = node("div", "library-empty-actions");
        actions.append(button("New Markdown document", "button button-primary", () => create("markdown")),
          button("Open file", "button button-outline", () => get("file").click()));
        content.push(actions);
      }
    }
    state.replaceChildren(...content);
    state.hidden = !content.length;
    libraryList.replaceChildren(...rows.map(rowFor));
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
