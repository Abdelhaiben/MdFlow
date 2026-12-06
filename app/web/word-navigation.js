import { Extension } from "@tiptap/core";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";

const navigationKey = new PluginKey("wordNavigation");
const get = (id) => document.getElementById(id);
const words = /[\p{L}\p{N}]+(?:[’'-][\p{L}\p{N}]+)*/gu;

export const WordNavigationDecorations = Extension.create({
  name: "wordNavigationDecorations",
  addProseMirrorPlugins() {
    return [new Plugin({
      key: navigationKey,
      state: {
        init: () => DecorationSet.empty,
        apply(transaction, previous) {
          const markers = transaction.getMeta(navigationKey);
          return markers ?? previous.map(transaction.mapping, transaction.doc);
        },
      },
      props: { decorations: (state) => navigationKey.getState(state) },
    })];
  },
});

function findMatches(document, query) {
  if (!query) return [];
  const pattern = new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "giu");
  const matches = [];
  document.descendants((node, position) => {
    if (!node.isTextblock) return;
    const text = node.textBetween(0, node.content.size, "", "\0");
    for (const match of text.matchAll(pattern)) {
      const start = position + 1 + match.index;
      matches.push({ from: start, to: start + match[0].length });
    }
    return false;
  });
  return matches;
}

export function setupWordNavigation(getEditor) {
  const aside = get("word-navigation");
  const toggle = get("word-navigation-toggle");
  const find = get("word-find-text");
  const replace = get("word-replace-text");
  const count = get("word-find-count");
  const outline = get("word-outline-list");
  let matches = [];
  let selected = 0;

  function describe() {
    const total = matches.length;
    count.textContent = !find.value ? "" : total ? `${selected + 1} of ${total} matches` : "No matches";
    for (const id of ["word-find-previous", "word-find-next", "word-replace-one", "word-replace-all"]) {
      get(id).disabled = total === 0;
    }
  }

  function drawMatches() {
    const editor = getEditor();
    if (!editor) return;
    const marks = matches.map(({ from, to }, index) => Decoration.inline(from, to, {
      class: index === selected ? "word-find-current" : "word-find-hit",
    }));
    editor.view.dispatch(editor.state.tr.setMeta(navigationKey, DecorationSet.create(editor.state.doc, marks)));
    describe();
  }

  function scrollToMatch() {
    const editor = getEditor();
    if (!editor || !matches.length) return;
    const canvas = get("word-canvas");
    const { top, bottom } = editor.view.coordsAtPos(matches[selected].from);
    const bounds = canvas.getBoundingClientRect();
    if (top < bounds.top + 18 || bottom > bounds.bottom - 18) {
      canvas.scrollTop += top - bounds.top - 30;
    }
  }

  function refresh(reset = false) {
    const editor = getEditor();
    if (!editor) return;
    const doc = editor.state.doc;
    const text = doc.textBetween(0, doc.content.size, "\n", "");
    const total = text.match(words)?.length || 0;
    get("word-count").textContent = `${total.toLocaleString()} ${total === 1 ? "word" : "words"} · ${Array.from(text).length.toLocaleString()} characters · ${Math.ceil(total / 200)} min read`;
    if (aside.hidden) return;
    const headings = [];
    const sections = [];
    doc.descendants((node, pos) => {
      if (node.type.name === "heading" && node.attrs.level <= 3 && node.textContent.trim()) sections.push([node, pos]);
    });
    const boundaries = Array(4).fill(doc.content.size);
    for (let index = sections.length - 1; index >= 0; index--) {
      const [node, pos] = sections[index];
      sections[index].push(boundaries[node.attrs.level]);
      for (let level = node.attrs.level; level <= 3; level++) boundaries[level] = pos;
    }
    sections.forEach(([node, pos, end]) => {
      const row = document.createElement("li");
      const button = document.createElement("button");
      button.type = "button";
      button.dataset.level = String(node.attrs.level);
      button.textContent = node.textContent;
      const size = doc.textBetween(pos + node.nodeSize, end, " ", " ").match(words)?.length || 0;
      button.title = `${size.toLocaleString()} words in this section`;
      button.setAttribute("aria-label", `${node.textContent}, ${button.title}`);
      button.addEventListener("click", () => editor.commands.focus(pos + 1));
      row.append(button);
      headings.push(row);
    });
    outline.replaceChildren(...headings);
    get("word-outline-empty").hidden = headings.length > 0;
    matches = findMatches(doc, find.value);
    selected = reset ? 0 : Math.min(selected, Math.max(0, matches.length - 1));
    drawMatches();
  }

  function setOpen(open, focus = true) {
    aside.hidden = !open;
    toggle.setAttribute("aria-expanded", String(open));
    get("word-edit-layout").toggleAttribute("data-navigation", open);
    if (open) {
      refresh();
      if (focus) find.focus();
    } else {
      matches = [];
      drawMatches();
      if (focus) toggle.focus();
    }
  }

  function move(step) {
    if (!matches.length) return;
    selected = (selected + step + matches.length) % matches.length;
    drawMatches();
    scrollToMatch();
  }

  function substitute(all) {
    const editor = getEditor();
    if (!editor || !matches.length) return;
    const transaction = editor.state.tr;
    const replacements = all ? matches.slice().reverse() : [matches[selected]];
    for (const { from, to } of replacements) {
      const marks = editor.state.doc.nodeAt(from)?.marks || [];
      if (replace.value) transaction.replaceWith(from, to, editor.schema.text(replace.value, marks));
      else transaction.delete(from, to);
    }
    editor.view.dispatch(transaction);
    scrollToMatch();
  }

  toggle.addEventListener("click", () => setOpen(aside.hidden));
  get("word-navigation-close").addEventListener("click", () => setOpen(false));
  find.addEventListener("input", () => { refresh(true); scrollToMatch(); });
  find.addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
      event.preventDefault();
      move(event.shiftKey ? -1 : 1);
    }
  });
  aside.addEventListener("keydown", (event) => {
    if (event.key === "Escape") setOpen(false);
  });
  get("word-find-next").addEventListener("click", () => move(1));
  get("word-find-previous").addEventListener("click", () => move(-1));
  get("word-replace-one").addEventListener("click", () => substitute(false));
  get("word-replace-all").addEventListener("click", () => substitute(true));
  return {
    refresh, open: () => setOpen(true),
    capture: () => ({ open: !aside.hidden, find: find.value, replace: replace.value, selected }),
    restore(state) {
      find.value = state?.find || "";
      replace.value = state?.replace || "";
      selected = state?.selected || 0;
      setOpen(Boolean(state?.open), false);
      if (aside.hidden) refresh();
    },
  };
}
