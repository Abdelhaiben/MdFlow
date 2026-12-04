import {
  SearchQuery, closeSearchPanel, findNext, findPrevious, getSearchQuery,
  replaceAll, replaceNext, selectMatches, setSearchQuery,
} from "@codemirror/search";
import { runScopeHandlers } from "@codemirror/view";

export function createMarkdownSearch(view) {
  const dom = document.getElementById("markdown-search-template").content.firstElementChild.cloneNode(true);
  const field = name => dom.querySelector(`[name="${name}"]`);
  const find = field("search");
  const replacement = field("replace");
  const matchCase = field("case");
  const regex = field("regex");
  const wholeWord = field("word");
  const replaceRow = dom.querySelector(".markdown-search-replace");
  const error = dom.querySelector(".markdown-search-error");
  const commands = { previous: findPrevious, next: findNext, select: selectMatches, replace: replaceNext, replaceAll };
  const buttons = Array.from(dom.querySelectorAll("[data-search-command]"));
  let query;

  function refresh() {
    for (const button of buttons) button.disabled = !query.valid;
    replaceRow.hidden = view.state.readOnly;
    const invalid = Boolean(query.search && query.regexp && !query.valid);
    find.setAttribute("aria-invalid", String(invalid));
    if (invalid) find.setAttribute("aria-describedby", error.id);
    else find.removeAttribute("aria-describedby");
    error.hidden = !invalid;
  }

  function display(newQuery) {
    query = newQuery;
    find.value = query.search;
    replacement.value = query.replace;
    matchCase.checked = query.caseSensitive;
    regex.checked = query.regexp;
    wholeWord.checked = query.wholeWord;
    refresh();
  }

  function commit() {
    const next = new SearchQuery({
      search: find.value, replace: replacement.value, caseSensitive: matchCase.checked,
      regexp: regex.checked, wholeWord: wholeWord.checked, literal: query.literal, test: query.test,
    });
    if (next.eq(query)) return;
    query = next;
    view.dispatch({ effects: setSearchQuery.of(query) });
    refresh();
  }

  dom.addEventListener("input", event => { if (!event.isComposing) commit(); });
  dom.addEventListener("compositionend", commit);
  for (const button of buttons) button.addEventListener("click", () => commands[button.dataset.searchCommand](view));
  field("close").addEventListener("click", () => closeSearchPanel(view));
  dom.addEventListener("keydown", event => {
    if (event.isComposing) return;
    if (runScopeHandlers(view, event, "search-panel")) {
      event.preventDefault();
    } else if (event.key === "Enter" && (event.target === find || event.target === replacement)) {
      event.preventDefault();
      if (event.target === replacement) replaceNext(view);
      else (event.shiftKey ? findPrevious : findNext)(view);
    }
  });

  display(getSearchQuery(view.state));
  return {
    dom,
    mount() { find.focus(); find.select(); },
    update({ state, startState }) {
      const next = getSearchQuery(state);
      if (!next.eq(query)) display(next);
      else if (state.readOnly !== startState.readOnly) refresh();
    },
  };
}
