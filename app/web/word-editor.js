import { Editor, Extension, Mark, Node } from "@tiptap/core";
import { StarterKit } from "@tiptap/starter-kit";
import { TableCell, TableHeader, TableKit } from "@tiptap/extension-table";
import { Subscript } from "@tiptap/extension-subscript";
import { Superscript } from "@tiptap/extension-superscript";
import { TaskItem, TaskList } from "@tiptap/extension-list";
import { closeHistory } from "@tiptap/pm/history";
import DOMPurify from "dompurify";
import { readLocalImage } from "./local-images.js";
import { setupWordNavigation, WordNavigationDecorations } from "./word-navigation.js";
import { nativeWordExtensions } from "./word-sync.js";

const get = (id) => document.getElementById(id);
const safeAlignment = (value) => ["center", "right"].includes(value) ? value : null;
const hexColor = value => /^#[a-f\d]{6}$/i.test(value || "") ? value : null;
const calloutKinds = ["note", "tip", "important", "warning", "caution"];
const validImage = (uri) => typeof uri === "string" && uri.length < 7_000_000 &&
  /^(data:image\/png;base64,iVBORw0KGgo|data:image\/jpeg;base64,\/9j\/)[A-Za-z0-9+/]+=*$/.test(uri);

DOMPurify.addHook("uponSanitizeAttribute", (node, attribute) => {
  if (node.nodeName === "IMG" &&
      (attribute.attrName === "srcset" || (attribute.attrName === "src" && !validImage(attribute.attrValue)))) {
    attribute.keepAttr = false;
  }
});

export const sanitizeProjectWord = html => cleanHTML(html).innerHTML;

export function mountNativeWordRun(element, text, styleNonce) {
  const source = new Editor({
    element, injectNonce: styleNonce, extensions: [StarterKit],
    content: { type: "doc", content: [{ type: "paragraph", content: text ? [{ type: "text", text }] : [] }] },
    editorProps: { attributes: { "aria-label": "Replacement text", role: "textbox" } },
  });
  return { value: () => source.getText({ blockSeparator: "\n" }), focus: () => source.commands.focus("end"),
    destroy: () => source.destroy() };
}

function cleanHTML(html, allowData = true) {
  const template = document.createElement("template");
  template.innerHTML = html;
  for (const element of template.content.querySelectorAll("col[style], img[style]")) {
    const width = /(?:^|;)\s*width:\s*(\d+(?:\.\d+)?(?:px|%))/i.exec(element.getAttribute("style"));
    if (width) element.dataset.wordMeasuredWidth = width[1];
  }
  const container = document.createElement("div");
  container.append(DOMPurify.sanitize(template.innerHTML, {
    RETURN_DOM_FRAGMENT: true,
    USE_PROFILES: { html: true, mathMl: true },
    ADD_TAGS: ["annotation"],
    FORBID_TAGS: ["picture", "style", "annotation-xml", "iframe", "form", "object", "embed"],
    FORBID_ATTR: ["style"],
    ALLOW_DATA_ATTR: allowData,
  }));
  return container;
}

function summarize(text, limit = 105) {
  const normalized = text.trim().replace(/\s+/g, " ");
  return normalized.length > limit ? `${normalized.slice(0, limit - 1)}…` : normalized;
}

function prepareDocument(html) {
  const container = cleanHTML(html);
  for (const title of container.querySelectorAll(".mdword-callout > .title")) title.remove();
  const notes = container.querySelector('section[role="doc-endnotes"]');
  const footnotes = new Map();
  for (const item of notes?.querySelectorAll("li[id]") || []) {
    const copy = item.cloneNode(true);
    for (const backlink of copy.querySelectorAll(".footnote-back")) backlink.remove();
    footnotes.set(`#${item.id}`, copy.innerHTML);
  }
  notes?.remove();

  const items = [];
  function preserve(element, inline, title, detail) {
    const marker = document.createElement(inline ? "span" : "div");
    marker.dataset.wordItem = String(items.push(element.outerHTML) - 1);
    marker.textContent = detail ? `${title} · ${summarize(detail)}` : title;
    element.replaceWith(marker);
  }
  for (const element of container.querySelectorAll("dl")) {
    if (!container.contains(element)) continue;
    preserve(element, false, "Definition list", element.textContent);
  }
  for (const citation of container.querySelectorAll("span.citation[data-cites]")) {
    if (container.contains(citation) && /^[\w:./+\-]+(?:\s+[\w:./+\-]+)*$/u.test(citation.dataset.cites)) {
      preserve(citation, true, "Citation", citation.textContent || citation.dataset.cites);
    }
  }
  for (const element of container.querySelectorAll('a[role="doc-noteref"], math')) {
    if (element.matches("math")) {
      preserve(element.closest(".mdword-display-math") || element, true, "Equation",
        element.querySelector("annotation")?.textContent || element.textContent);
    } else {
      const body = footnotes.get(element.getAttribute("href"));
      if (body === undefined) continue;
      const marker = document.createElement("sup");
      marker.dataset.wordFootnote = body;
      element.replaceWith(marker);
    }
  }
  for (const list of container.querySelectorAll("ul.task-list")) {
    list.dataset.type = "taskList";
    for (const item of list.children) {
      if (item.tagName !== "LI") continue;
      const checkbox = item.querySelector(":scope > label > input, :scope > input, :scope > p > label > input");
      item.dataset.type = "taskItem";
      item.dataset.checked = String(Boolean(checkbox?.hasAttribute("checked")));
      if (checkbox) {
        const label = checkbox.parentElement;
        checkbox.remove();
        if (label.tagName === "LABEL") label.replaceWith(...label.childNodes);
      }
      const content = document.createElement("div");
      content.append(...item.childNodes);
      item.append(content);
    }
  }
  for (const wrapper of container.querySelectorAll(".mdword-paragraph")) {
    for (const paragraph of Array.from(wrapper.children).filter((item) => item.tagName === "P")) {
      for (const key of Object.keys(paragraphValues)) {
        const value = wrapper.getAttribute(`data-mdword-${key}`);
        if (paragraphValues[key].includes(value)) paragraph.setAttribute(`data-mdword-${key}`, value);
      }
    }
    wrapper.replaceWith(...wrapper.childNodes);
  }
  for (const table of container.querySelectorAll("table")) {
    const widths = Array.from(table.querySelectorAll(":scope > colgroup > col"), (col) => {
      const width = col.dataset.wordMeasuredWidth || "";
      return Math.round(parseFloat(width) * (width.endsWith("%") ? 5 : 1)) || 0;
    });
    if (!widths.some(Boolean)) continue;
    let index = 0;
    for (const cell of table.rows[0]?.cells || []) {
      const columns = widths.slice(index, index + cell.colSpan);
      if (columns.some(Boolean)) cell.setAttribute("colwidth", columns.join(","));
      index += cell.colSpan;
    }
  }
  return { content: container.innerHTML, items, footnotes };
}

function preservedNode(inline, items) {
  const tag = inline ? "span" : "div";
  return Node.create({
    name: inline ? "preservedInline" : "preservedBlock",
    group: inline ? "inline" : "block",
    inline,
    atom: true,
    selectable: true,
    addAttributes() {
      return {
        item: {
          default: null,
          parseHTML: (element) => element.dataset.wordItem,
          renderHTML: ({ item }) => ({ "data-word-item": item }),
        },
        label: {
          default: "",
          parseHTML: (element) => element.textContent,
          rendered: false,
        },
      };
    },
    parseHTML() { return [{ tag: `${tag}[data-word-item]`, priority: 100 }]; },
    renderHTML({ node, HTMLAttributes }) {
      return [tag, {
        ...HTMLAttributes,
        class: "preserved-word-item",
        contenteditable: "false",
        title: `${node.attrs.label} (read-only)`,
      }, node.attrs.label];
    },
    addNodeView() {
      return ({ node }) => {
        const dom = document.createElement(tag);
        dom.className = "preserved-word-item";
        dom.contentEditable = "false";
        dom.title = node.attrs.label;
        const saved = items[node.attrs.item];
        const formula = typeof saved === "string" && cleanHTML(saved).querySelector("math");
        if (formula) {
          dom.classList.add("preserved-equation");
          dom.append(formula.closest(".mdword-display-math") || formula);
        } else dom.textContent = node.attrs.label;
        return { dom };
      };
    },
  });
}

const headingAnchors = Extension.create({
  name: "wordHeadingAnchors",
  addGlobalAttributes() {
    return [{
      types: ["heading"],
      attributes: {
        sourceId: {
          default: null,
          parseHTML: (element) => element.id || element.dataset.wordHeading || null,
          renderHTML: ({ sourceId }) => sourceId ? { "data-word-heading": sourceId } : {},
        },
      },
    }];
  },
});

const localImage = Node.create({
  name: "localImage",
  inline: true,
  group: "inline",
  atom: true,
  draggable: true,
  addAttributes() {
    return { src: { default: null }, alt: { default: "" }, title: { default: null } };
  },
  parseHTML() {
    return [{ tag: "img[src]", getAttrs: (element) => validImage(element.getAttribute("src")) ? null : false }];
  },
  renderHTML({ HTMLAttributes }) { return ["img", HTMLAttributes]; },
});

const paragraphValues = {
  align: ["left", "center", "right", "justify"],
  spacing: ["100", "115", "150", "200"],
  indent: ["0", "360", "720", "1080"],
};
const paragraphOptions = Extension.create({
  name: "wordParagraphOptions",
  addGlobalAttributes() {
    return [{
      types: ["paragraph", "heading"],
      attributes: Object.fromEntries(Object.entries(paragraphValues).map(([key, values]) => [key, {
        default: null,
        parseHTML: (element) => {
          const value = element.getAttribute(`data-mdword-${key}`);
          return values.includes(value) ? value : null;
        },
        renderHTML: (attributes) => values.includes(attributes[key]) ? { [`data-mdword-${key}`]: attributes[key] } : {},
      }])),
    }];
  },
});

const highlight = Mark.create({
  name: "highlight",
  parseHTML() { return [{ tag: "mark" }]; },
  renderHTML() { return ["mark", 0]; },
});

const wordInk = Mark.create({
  name: "wordInk",
  addAttributes() {
    return Object.fromEntries(["color", "fill"].map(key => [key, { default: null,
      parseHTML: element => hexColor(element.dataset[`mdword${key === "color" ? "Color" : "Fill"}`]), rendered: false }]));
  },
  parseHTML() { return [{tag:"span[data-mdword-color], span[data-mdword-fill]"}]; },
  renderHTML({ mark }) {
    const { color, fill } = mark.attrs;
    return ["span", { ...(color ? {"data-mdword-color": color} : {}), ...(fill ? {"data-mdword-fill": fill} : {}),
      style: `${color ? `color:${color};` : ""}${fill ? `background-color:${fill};` : ""}` }, 0];
  },
});

const wordCallout = Node.create({
  name: "wordCallout", group: "block", content: "block+", defining: true,
  addAttributes() { return { kind: { default: "note", rendered: false } }; },
  parseHTML() { return [{ tag: "div.mdword-callout", getAttrs: element => ({ kind: calloutKinds.find(kind => element.classList.contains(kind)) || "note" }) }]; },
  renderHTML({ node }) { return ["div", {class:`mdword-callout ${calloutKinds.includes(node.attrs.kind) ? node.attrs.kind : "note"}`}, 0]; },
});

const localFigure = Node.create({
  name: "localFigure",
  group: "block",
  atom: true,
  selectable: true,
  draggable: true,
  addAttributes() {
    return {
      src: { default: "" }, alt: { default: "" }, caption: { default: "" },
      width: { default: 100 }, align: { default: "left" },
    };
  },
  parseHTML() {
    return [{ tag: "figure", getAttrs: (figure) => {
      const image = figure.querySelector("img[src]");
      if (!validImage(image?.getAttribute("src"))) return false;
      const dimension = image.getAttribute("width") || image.dataset.wordMeasuredWidth || "";
      return {
        src: image.getAttribute("src"),
        alt: image.getAttribute("alt") || "",
        caption: figure.querySelector("figcaption")?.textContent || "",
        width: dimension.endsWith("%") ? Math.min(100, Math.max(10, Math.round(parseFloat(dimension)) || 100)) : 100,
        align: safeAlignment(figure.getAttribute("data-mdword-align")) || "left",
      };
    } }];
  },
  renderHTML({ node }) {
    const { src, alt, caption, width, align } = node.attrs;
    const image = ["img", { src, alt, width: `${width}%`, style: `width:${width}%` }];
    const result = ["figure", { "data-word-image": "", "data-mdword-align": align }, image];
    if (caption) result.push(["figcaption", {}, caption]);
    return result;
  },
});

const footnote = Node.create({
  name: "wordFootnote",
  group: "inline",
  inline: true,
  atom: true,
  selectable: true,
  addAttributes() {
    return { body: {
      default: "",
      parseHTML: (element) => element.dataset.wordFootnote,
      renderHTML: ({ body }) => ({ "data-word-footnote": body }),
    } };
  },
  parseHTML() { return [{ tag: "sup[data-word-footnote]", priority: 100 }]; },
  renderHTML({ HTMLAttributes }) {
    return ["sup", { ...HTMLAttributes, class: "word-note-ref", title: "Edit footnote", "aria-label": "Footnote" }];
  },
});

const pageBreak = Node.create({
  name: "pageBreak",
  group: "block",
  atom: true,
  selectable: true,
  parseHTML() { return [{ tag: "div.mdword-page-break", priority: 100 }]; },
  renderHTML() { return ["div", { class: "mdword-page-break" }, "Page break"]; },
  addKeyboardShortcuts() {
    return { "Mod-Enter": () => insertPageBreak(this.editor.chain()).run() };
  },
});

function insertPageBreak(chain) {
  return chain.command(({ state, chain: transaction }) => {
    const from = state.selection.$from;
    for (let depth = from.depth; depth > 0; depth--) {
      if (from.node(depth).type.name === "table") {
        return transaction().insertContentAt(from.after(depth), { type: "pageBreak" }).run();
      }
    }
    return transaction().insertContent({ type: "pageBreak" }).run();
  });
}

function alignedCell(Cell) {
  return Cell.extend({
    addAttributes() {
      return {
        ...this.parent?.(),
        align: {
          default: null,
          parseHTML: (element) => safeAlignment(element.dataset.align),
          renderHTML: ({ align }) => align ? { "data-align": align } : {},
        },
        shade: { default: null, parseHTML: element => hexColor(element.dataset.mdwordShade),
          renderHTML: ({ shade }) => shade ? { "data-mdword-shade": shade, style: `background-color:${shade}` } : {} },
        border: { default: null, parseHTML: element => element.dataset.mdwordBorder === "none" ? "none" : null,
          renderHTML: ({ border }) => border === "none" ? { "data-mdword-border": "none" } : {} },
      };
    },
  });
}

function allowedLink(value) {
  if (typeof value !== "string") return false;
  const link = value.trim();
  if (/^#[^\s]+$/.test(link) || /^mailto:[^\s]+$/i.test(link)) return true;
  if (!/^https?:\/\//i.test(link)) return false;
  try {
    return Boolean(new URL(link).hostname);
  } catch {
    return false;
  }
}

function normalizedTaskLists(container) {
  for (const list of container.querySelectorAll('ul[data-type="taskList"]')) {
    list.classList.add("task-list");
    list.removeAttribute("data-type");
    for (const item of Array.from(list.children)) {
      if (item.dataset.type !== "taskItem") continue;
      const label = item.querySelector(":scope > label");
      const checkbox = label?.querySelector("input");
      const content = item.querySelector(":scope > div");
      if (!label || !checkbox || !content) continue;
      checkbox.toggleAttribute("checked", item.dataset.checked === "true");
      label.replaceChildren(checkbox);
      const paragraph = content.firstElementChild;
      if (paragraph?.tagName === "P") {
        label.append(...paragraph.childNodes);
        paragraph.replaceWith(label);
      } else {
        content.prepend(label);
      }
      item.replaceChildren(...content.childNodes);
      item.removeAttribute("data-type");
      item.removeAttribute("data-checked");
    }
  }
}

function numberedFootnotes(container, preserved) {
  const notes = document.createElement("section");
  notes.className = "footnotes footnotes-end-of-document";
  notes.setAttribute("role", "doc-endnotes");
  const list = document.createElement("ol");
  notes.append(document.createElement("hr"), list);
  for (const marker of container.querySelectorAll('[data-word-footnote], a[role="doc-noteref"]')) {
    const body = marker.dataset.wordFootnote ?? preserved.get(marker.getAttribute("href"));
    if (body === undefined) continue;
    const number = list.children.length + 1;
    const item = document.createElement("li");
    item.id = `fn${number}`;
    item.append(...cleanHTML(body).childNodes);
    list.append(item);
    const reference = document.createElement("a");
    reference.setAttribute("href", `#${item.id}`);
    reference.setAttribute("role", "doc-noteref");
    reference.className = "footnote-ref";
    reference.id = `fnref${number}`;
    const numeral = document.createElement("sup");
    numeral.textContent = String(number);
    reference.append(numeral);
    marker.replaceWith(reference);
    const backlink = document.createElement("a");
    backlink.setAttribute("href", `#${reference.id}`);
    backlink.setAttribute("role", "doc-backlink");
    backlink.className = "footnote-back";
    backlink.textContent = "↩";
    const last = item.lastElementChild;
    if (last?.tagName === "P") last.append(backlink);
    else item.append(backlink);
  }
  if (list.children.length) container.append(notes);
}

function prepareParagraphStyle(container) {
  const selector = Object.keys(paragraphValues).map((key) => `p[data-mdword-${key}]`).join(",");
  for (const paragraph of container.querySelectorAll(selector)) {
    const wrapper = document.createElement("div");
    wrapper.className = "mdword-paragraph";
    for (const key of Object.keys(paragraphValues)) {
      const attr = `data-mdword-${key}`;
      const value = paragraph.getAttribute(attr);
      if (paragraphValues[key].includes(value)) wrapper.setAttribute(attr, value);
      paragraph.removeAttribute(attr);
    }
    paragraph.replaceWith(wrapper);
    wrapper.append(paragraph);
  }
}

function preserveColumnWidths(table, tableWidth) {
  const columns = Array.from(table.querySelectorAll(":scope > colgroup > col"));
  const widths = columns.map((column) => parseFloat(column.dataset.wordMeasuredWidth) || 0);
  if (!widths.some(Boolean)) return;
  const specified = widths.filter(Boolean);
  const specifiedWidth = specified.reduce((total, width) => total + width, 0);
  const remainingColumns = widths.length - specified.length;
  const defaultWidth = remainingColumns ? Math.max(25, (tableWidth - specifiedWidth) / remainingColumns) : 0;
  const sizes = widths.map((width) => width || defaultWidth);
  const total = sizes.reduce((sum, width) => sum + width, 0);
  for (let index = 0; index < columns.length; index++) {
    const percent = sizes[index] * 100 / total;
    columns[index].style.width = `${percent.toFixed(3)}%`;
    columns[index].removeAttribute("data-word-measured-width");
  }
}

const actions = {
  undo: (chain) => chain.undo(),
  redo: (chain) => chain.redo(),
  bold: (chain) => chain.toggleBold(),
  italic: (chain) => chain.toggleItalic(),
  underline: (chain) => chain.toggleUnderline(),
  strike: (chain) => chain.toggleStrike(),
  highlight: (chain) => chain.toggleMark("highlight"),
  bulletList: (chain) => chain.toggleBulletList(),
  orderedList: (chain) => chain.toggleOrderedList(),
  taskList: (chain) => chain.toggleTaskList(),
  insertTable: (chain) => chain.insertTable({ rows: 3, cols: 3, withHeaderRow: true }),
  addRowAfter: (chain) => chain.addRowAfter(),
  addColumnAfter: (chain) => chain.addColumnAfter(),
  deleteRow: (chain) => chain.deleteRow(),
  deleteColumn: (chain) => chain.deleteColumn(),
  mergeCells: (chain) => chain.mergeCells(),
  splitCell: (chain) => chain.splitCell(),
  toggleHeaderRow: (chain) => chain.toggleHeaderRow(),
  deleteTable: (chain) => chain.deleteTable(),
  pageBreak: insertPageBreak,
};

export function createWordEditor({ onChange, onProtectedEdit, onSelection, styleNonce }) {
  const paper = get("word-paper");
  const style = get("word-style");
  const tableMenu = get("word-table-menu");
  const toolButtons = Array.from(document.querySelectorAll("[data-word-action]"));
  const inlineToggles = new Set(["bold", "italic", "underline", "strike"]);
  const linkDialog = get("word-link-dialog");
  const linkURL = get("word-link-url");
  const linkError = get("word-link-error");
  let view;
  let preserved;
  let loadedSource;
  let noteEditor;
  let notePosition = null;
  let selectedImage = null;
  let documentWidth = 612;
  const handle = get("word-image-handle"), canvas = get("word-canvas");
  const navigation = setupWordNavigation(() => view);

  function selectedNode(...types) {
    const selection = view.state.selection;
    return types.includes(selection.node?.type.name) ? { position: selection.from, node: selection.node } : null;
  }

  function openFootnote(position = null, existing = null) {
    const dialog = get("word-note-dialog");
    if (dialog.open) return;
    notePosition = position;
    get("word-note-status").hidden = true;
    get("word-note-remove").hidden = position === null;
    noteEditor?.destroy();
    noteEditor = new Editor({
      element: get("word-note-editor"),
      injectNonce: styleNonce,
      content: cleanHTML(existing || "<p></p>").innerHTML,
      extensions: [StarterKit.configure({ trailingNode: false, link: { openOnClick: false, isAllowedUri: allowedLink } })],
      editorProps: {
        attributes: { role: "textbox", "aria-label": "Footnote text" },
        transformPastedHTML: (html) => cleanHTML(html, false).innerHTML,
      },
    });
    dialog.showModal();
    noteEditor.commands.focus();
  }

  function openImageProperties() {
    selectedImage = selectedNode("localImage", "localFigure");
    if (!selectedImage) return;
    const { attrs } = selectedImage.node;
    get("word-image-width").value = selectedImage.node.type.name === "localImage" && attrs.nativeLook?.width && view.view.dom.clientWidth ?
      imageWidth(attrs.nativeLook.width * 400 / 3 / view.view.dom.clientWidth) : attrs.width || 100;
    get("word-image-align").value = attrs.align || "left";
    get("word-image-caption").value = attrs.caption || "";
    get("word-image-alt").value = attrs.alt || "";
    get("word-image-replacement").value = "";
    get("word-image-status").hidden = true;
    get("word-image-dialog").showModal();
  }

  function refreshToolbar() {
    if (!view) return;
    const { from, to, empty, $from } = view.state.selection;
    const fonts = new Set(), sizes = new Set();
    const styles = new Set(), alignments = new Set(), presentMarks = new Set();
    const readBlock = node => {
      styles.add(node.type.name === "heading" ? String(node.attrs.level) : "paragraph");
      alignments.add(node.attrs.align || "");
    };
    if (empty) {
      readBlock($from.parent);
      const typing = view.getAttributes("wordRun");
      fonts.add(typing.font || "");
      sizes.add(typing.size || "");
    } else {
      view.state.doc.nodesBetween(from, to, node => {
        if (node.isTextblock) readBlock(node);
        if (!node.isText) return;
        for (const mark of node.marks) if (inlineToggles.has(mark.type.name)) presentMarks.add(mark.type.name);
        const typing = node.marks.find(mark => mark.type.name === "wordRun")?.attrs;
        fonts.add(typing?.font || "");
        sizes.add(typing?.size || "");
      });
    }
    for (const [id, values, hint] of [["word-font", fonts, "Font"], ["word-font-size", sizes, "pt"]]) {
      const field = get(id);
      if (document.activeElement !== field) {
        field.value = values.size === 1 ? values.values().next().value : "";
        field.placeholder = values.size > 1 ? "Mixed" : hint;
      }
    }
    style.value = styles.size > 1 ? "mixed" : styles.values().next().value ?? "paragraph";
    const protectedText = $from.parent.attrs.nativeLock || view.state.selection.node?.type.name.startsWith("nativeWord");
    const native = loadedSource.native;
    let simpleTable = true;
    if (native && view.isActive("table")) {
      let depth = $from.depth;
      while (depth && $from.node(depth).type.name !== "table") depth--;
      const table = depth ? $from.node(depth) : view.state.selection.node;
      simpleTable = depth === 1 && Boolean(table?.childCount);
      table?.descendants(node => {
        if (node.attrs.nativeLock || node.attrs.nativeAnchored || node.attrs.colspan > 1 || node.attrs.rowspan > 1) simpleTable = false;
      });
    }
    const formatDisabled = !view.isEditable || Boolean(protectedText);
    for (const id of ["word-font", "word-font-size", "word-style", "word-align", "word-image",
      "word-highlight-color", "word-text-color", "word-reset-colors", "word-inspector-paragraph"]) {
      get(id).disabled = formatDisabled || native && id === "word-reset-colors";
    }
    get("word-link").disabled = native || formatDisabled;
    get("word-footnote").disabled = native || formatDisabled;
    for (const id of ["word-cell-shade", "word-cell-clear", "word-cell-borders"]) get(id).disabled = native || formatDisabled;
    const choice = get("word-align");
    choice.value = alignments.size > 1 ? "mixed" : alignments.values().next().value ?? "";
    onSelection?.(formatDisabled ? "Protected Word content" : [
      fonts.size > 1 ? "Mixed fonts" : [...fonts][0],
      sizes.size > 1 ? "Mixed sizes" : sizes.size === 1 && [...sizes][0] ? [...sizes][0] + " pt" : "",
      style.selectedOptions[0]?.textContent,
      alignments.size > 1 ? "Mixed alignments" : "",
    ].filter(Boolean).join(" · "));
    get("word-image-properties").hidden = !selectedNode("localImage", "localFigure");
    get("word-table-context").hidden = !get("word-page-view").hidden || !view.isActive("table");
    const cell = view.getAttributes("tableCell").border || view.getAttributes("tableHeader").border;
    get("word-cell-borders").setAttribute("aria-pressed", String(cell !== "none"));
    positionImageHandle();
    for (const button of toolButtons) {
      const action = button.dataset.wordAction;
      const history = action === "undo" || action === "redo";
      const unavailable = native && ["bulletList", "orderedList", "taskList", "pageBreak", "insertTable",
        "mergeCells", "splitCell", "toggleHeaderRow", "deleteTable"].includes(action);
      const guardedTable = native && !simpleTable && ["addRowAfter", "addColumnAfter", "deleteRow", "deleteColumn"].includes(action);
      if (!button.dataset.commandTitle) button.dataset.commandTitle = button.title || button.getAttribute("aria-label") || button.textContent.trim();
      button.title = unavailable ? "This command is unavailable for native DOCX." :
        guardedTable ? "The original table structure is protected." :
        !history && formatDisabled ? "This part of the document is protected." : button.dataset.commandTitle;
      button.disabled = unavailable || guardedTable || !history && formatDisabled || !actions[action](view.can().chain()).run();
      if (button.hasAttribute("aria-pressed")) {
        const active = view.isActive(action);
        button.setAttribute("aria-pressed", !active && presentMarks.has(action) ? "mixed" : String(active));
      }
    }
  }

  function positionImageHandle() {
    const selection = selectedNode("localImage", "localFigure");
    const node = selection && view.view.nodeDOM(selection.position);
    const img = node?.matches?.("img") ? node : node?.querySelector?.("img");
    handle.hidden = !img;
    if (!img) return;
    const image = img.getBoundingClientRect(), container = canvas.getBoundingClientRect();
    handle.style.left = `${image.right - container.left + canvas.scrollLeft - 8}px`;
    handle.style.top = `${image.bottom - container.top + canvas.scrollTop - 8}px`;
  }

  function updateImageNode(node, position, attrs) {
    if (paper.hasAttribute("data-native-paper") && node.type.name === "localImage") {
      const width = Math.round(attrs.width * view.view.dom.clientWidth * .75 / 100);
      if (attrs.caption || !["left", node.attrs.align].includes(attrs.align)) {
        onProtectedEdit?.("Add the caption as a paragraph or change the paragraph alignment in Edit.");
        return false;
      }
      const nativeLook = { ...node.attrs.nativeLook, width };
      delete nativeLook.height;
      const before = view.state.doc;
      view.view.dispatch(view.state.tr.setNodeMarkup(position, undefined, { ...node.attrs,
        src: attrs.src, alt: attrs.alt, nativeLook, nativeImageWidth: width }));
      view.commands.setNodeSelection(position);
      return !view.state.doc.eq(before);
    }
    const figure = { type: "localFigure", attrs };
    if (node.type.name === "localFigure") {
      view.commands.insertContentAt({ from: position, to: position + node.nodeSize }, figure);
      view.commands.setNodeSelection(position);
      return;
    }
    const at = view.state.doc.resolve(position);
    const parent = at.parent;
    const before = parent.content.cut(0, at.parentOffset);
    const after = parent.content.cut(at.parentOffset + node.nodeSize);
    const blocks = [];
    if (before.size) blocks.push(parent.copy(before).toJSON());
    blocks.push(figure);
    if (after.size) blocks.push(parent.copy(after).toJSON());
    view.commands.insertContentAt({ from: at.before(), to: at.after() }, blocks);
    view.commands.setNodeSelection(at.before() + (before.size ? before.size + 2 : 0));
  }

  const imageWidth = value => Math.min(100, Math.max(10, Math.round(value)));
  let resize;
  handle.onpointerdown = event => {
    const selection = selectedNode("localImage", "localFigure");
    if (!selection) return;
    const dom = view.view.nodeDOM(selection.position);
    const img = dom.matches("img") ? dom : dom.querySelector("img");
    if (!img) return;
    resize = { ...selection, img, start: event.clientX, width: img.getBoundingClientRect().width, style: img.style.width };
    handle.setPointerCapture(event.pointerId);
    event.preventDefault();
  };
  handle.onpointermove = event => {
    if (!resize) return;
    const width = imageWidth((resize.width + event.clientX - resize.start) * 100 / view.view.dom.getBoundingClientRect().width);
    resize.img.style.width = `${width}%`;
    positionImageHandle();
  };
  function stopResize(event) {
    if (!resize) return;
    const { img, position, node, width, start, style } = resize;
    resize = null;
    img.style.width = style;
    if (event.type === "pointerup" && view.state.doc.nodeAt(position) === node) updateImageNode(node, position, {
      ...node.attrs, width: imageWidth((width + event.clientX - start) * 100 / view.view.dom.getBoundingClientRect().width), align: node.attrs.align || "left",
    });
    positionImageHandle();
  }
  handle.onpointerup = handle.onpointercancel = stopResize;
  handle.onkeydown = event => {
    if (!["ArrowLeft", "ArrowRight"].includes(event.key)) return;
    event.preventDefault();
    const selection = selectedNode("localImage", "localFigure");
    if (!selection) return;
    const { node, position } = selection;
    updateImageNode(node, position, { ...node.attrs, width: imageWidth((node.attrs.width || 100) + (event.key === "ArrowRight" ? 5 : -5)), align: node.attrs.align || "left" });
  };
  canvas.addEventListener("scroll", () => { if (view && !handle.hidden) positionImageHandle(); });
  canvas.addEventListener("word-zoom", () => { if (view && !handle.hidden) positionImageHandle(); });
  window.addEventListener("resize", () => { if (view && !handle.hidden) positionImageHandle(); });

  for (const [id, key] of [["word-text-color", "color"], ["word-highlight-color", "fill"]]) {
    get(id).onchange = event => view?.chain().focus().setMark("wordInk", { [key]: hexColor(event.target.value) }).run();
  }
  get("word-reset-colors").onclick = () => view?.chain().focus().unsetMark("wordInk").run();
  get("word-cell-shade").onchange = event => view?.chain().focus().setCellAttribute("shade", hexColor(event.target.value)).run();
  get("word-cell-clear").onclick = () => view?.chain().focus().setCellAttribute("shade", null).run();
  get("word-cell-borders").onclick = event => view?.chain().focus().setCellAttribute("border", event.currentTarget.getAttribute("aria-pressed") === "true" ? "none" : null).run();

  get("word-image-properties").addEventListener("click", openImageProperties);
  get("word-image-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!selectedImage) return;
    const dialog = get("word-image-dialog");
    const { node, position } = selectedImage;
    const status = get("word-image-status");
    const submit = event.currentTarget.querySelector("button[type=submit]");
    const chosen = get("word-image-replacement").files[0];
    const attrs = {
      src: node.attrs.src,
      alt: get("word-image-alt").value.trim(),
      caption: get("word-image-caption").value.trim(),
      width: Number(get("word-image-width").value),
      align: get("word-image-align").value,
    };
    status.hidden = true;
    submit.disabled = true;
    try {
      if (chosen) attrs.src = (await readLocalImage(chosen)).uri;
      if (!dialog.open || view.state.doc.nodeAt(position) !== node) return;
      if (updateImageNode(node, position, attrs) === false) return;
      dialog.close();
      view.commands.focus();
    } catch (error) {
      status.textContent = error.message;
      status.hidden = false;
    } finally {
      submit.disabled = false;
    }
  });

  get("word-footnote").addEventListener("click", () => {
    const current = selectedNode("wordFootnote");
    openFootnote(current?.position ?? null, current?.node.attrs.body);
  });
  get("word-note-form").addEventListener("submit", (event) => {
    event.preventDefault();
    if (noteEditor.isEmpty) {
      get("word-note-status").hidden = false;
      return;
    }
    const body = cleanHTML(noteEditor.getHTML()).innerHTML;
    const dialog = get("word-note-dialog");
    dialog.close();
    const item = { type: "wordFootnote", attrs: { body } };
    if (notePosition === null) {
      const found = view.state.selection.to;
      view.commands.insertContentAt(found, item);
    } else {
      view.commands.insertContentAt({ from: notePosition, to: notePosition + 1 }, item);
    }
    view.commands.focus();
  });
  get("word-note-remove").addEventListener("click", () => {
    if (notePosition === null) return;
    get("word-note-dialog").close();
    view.chain().focus().deleteRange({ from: notePosition, to: notePosition + 1 }).run();
  });
  const paragraphMenu = get("paragraph-menu");
  paragraphMenu.addEventListener("toggle", () => {
    if (!paragraphMenu.open || !view) return;
    const attrs = view.getAttributes("paragraph");
    for (const key of Object.keys(paragraphValues)) get(`paragraph-${key}`).value = attrs[key] || "default";
  });
  get("paragraph-form").addEventListener("submit", (event) => {
    event.preventDefault();
    const overrides = Object.fromEntries(Object.entries(paragraphValues).map(([key, values]) => {
      const value = get(`paragraph-${key}`).value;
      return [key, values.includes(value) ? value : null];
    }));
    updateParagraph(overrides);
    paragraphMenu.open = false;
  });
  get("word-align").onchange = event => {
    const chosen = event.target.value;
    if (chosen && chosen !== "mixed") updateParagraph({ align: paragraphValues.align.includes(chosen) ? chosen : null });
    refreshToolbar();
  };
  get("word-font").onchange = event => {
    const font = event.target.value;
    if (/^[\p{L}\p{N} ._()-]{1,80}$/u.test(font)) view?.chain().focus().setMark("wordRun", { font }).run();
  };
  get("word-font-size").onchange = event => {
    const size = event.target.valueAsNumber;
    if (size >= 1 && size <= 200 && Number.isInteger(size * 2)) view?.chain().focus().setMark("wordRun", { size }).run();
  };
  function updateParagraph(overrides) {
    if (!view) return;
    const { state } = view;
    const { from, to } = state.selection;
    const transaction = state.tr;
    state.doc.nodesBetween(from, to, (node, position) => {
      if (["paragraph", "heading"].includes(node.type.name)) transaction.setNodeMarkup(position, undefined, { ...node.attrs, ...overrides });
    });
    if (transaction.docChanged) view.view.dispatch(transaction);
    view.commands.focus();
  }

  for (const button of toolButtons) {
    button.addEventListener("mousedown", (event) => event.preventDefault());
    button.addEventListener("click", () => {
      if (!view) return;
      actions[button.dataset.wordAction](view.chain().focus()).run();
      if (tableMenu.contains(button)) tableMenu.open = false;
    });
  }
  document.addEventListener("pointerdown", (event) => {
    if (tableMenu.open && !tableMenu.contains(event.target)) tableMenu.open = false;
    for (const disclosure of document.querySelectorAll(".word-layout-options[open]")) {
      if (!disclosure.contains(event.target)) disclosure.open = false;
    }
  });
  tableMenu.addEventListener("keydown", (event) => {
    if (event.key !== "Escape") return;
    tableMenu.open = false;
    tableMenu.querySelector("summary").focus();
  });
  style.addEventListener("change", () => {
    const chain = view.chain().focus();
    if (!paper.hasAttribute("data-native-paper")) {
      if (style.value === "paragraph") chain.setParagraph().run();
      else chain.setHeading({ level: Number(style.value) }).run();
      return;
    }
    const { state } = view;
    const transaction = state.tr;
    const type = state.schema.nodes[style.value === "paragraph" ? "paragraph" : "heading"];
    state.doc.nodesBetween(state.selection.from, state.selection.to, (node, position) => {
      if (["paragraph", "heading"].includes(node.type.name))
        transaction.setNodeMarkup(position, type, { ...node.attrs, level: Number(style.value) || 1 });
    });
    if (transaction.docChanged) view.view.dispatch(transaction);
    view.commands.focus();
  });
  get("word-link").addEventListener("click", () => {
    linkURL.value = view.getAttributes("link").href || "";
    linkError.hidden = true;
    linkDialog.showModal();
    linkURL.focus();
  });
  get("close-word-link").addEventListener("click", () => linkDialog.close());
  get("remove-word-link").addEventListener("click", () => {
    linkDialog.close();
    view.chain().focus().extendMarkRange("link").unsetLink().run();
  });
  get("word-link-form").addEventListener("submit", (event) => {
    event.preventDefault();
    const href = linkURL.value.trim();
    if (!allowedLink(href)) {
      linkError.hidden = false;
      return;
    }
    linkDialog.close();
    if (view.state.selection.empty && !view.isActive("link")) {
      view.chain().focus().insertContent({
        type: "text",
        text: href,
        marks: [{ type: "link", attrs: { href } }],
      }).run();
    } else {
      view.chain().focus().extendMarkRange("link").setLink({ href }).run();
    }
  });

  function load(html, native = null) {
    const next = prepareDocument(html);
    const host = document.createElement("div");
    // A new source gets its own editing history.
    const nextView = new Editor({
      element: host,
      injectNonce: styleNonce,
      content: native?.doc || next.content,
      extensions: [
        StarterKit.configure({
          link: { openOnClick: false, autolink: false, isAllowedUri: allowedLink },
          trailingNode: false,
        }),
        TableKit.configure({ table: { resizable: true }, tableCell: false, tableHeader: false }),
        alignedCell(TableCell),
        alignedCell(TableHeader),
        Subscript,
        Superscript,
        headingAnchors,
        localImage,
        localFigure,
        paragraphOptions,
        highlight,
        wordInk,
        wordCallout,
        pageBreak,
        footnote,
        TaskList,
        TaskItem.configure({ nested: true }),
        WordNavigationDecorations,
        ...nativeWordExtensions(doc => {
          if (!native?.validate) return true;
          try { native.validate(doc); return true; }
          catch (error) { onProtectedEdit?.(error.message); return false; }
        }),
        preservedNode(true, next.items),
        preservedNode(false, next.items),
      ],
      editorProps: {
        attributes: {
          role: "textbox",
          "aria-label": "Word document",
          "aria-multiline": "true",
        },
        transformPastedHTML: (html) => cleanHTML(html, false).innerHTML,
        handleKeyDown: (_editor, event) => {
          if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "f") {
            event.preventDefault();
            navigation.open();
            return true;
          }
          return false;
        },
        handleClickOn: (_editor, _pos, node, nodePos, _event, direct) => {
          if (!direct) return false;
          if (node.type.name === "wordFootnote") {
            openFootnote(nodePos, node.attrs.body);
            return true;
          }
          if (["localImage", "localFigure"].includes(node.type.name)) {
            view.commands.setNodeSelection(nodePos);
            return true;
          }
          return false;
        },
      },
      onUpdate: ({ editor }) => {
        if (editor === view) {
          documentWidth = view.view.dom.clientWidth || documentWidth;
          navigation.refresh();
          // Undo can restore the loaded document exactly, including its original HTML serialization.
          onChange(view.state.doc.eq(loadedSource.doc) ? loadedSource.html : null);
        }
      },
      onTransaction: ({ editor }) => { if (editor === view) refreshToolbar(); },
    });
    const previousView = view;
    paper.replaceChildren(host);
    view = nextView;
    preserved = next;
    loadedSource = { doc: view.state.doc, html, native: Boolean(native) };
    previousView?.destroy();
    refreshToolbar();
    navigation.restore();
  }

  function toHTML() {
    const container = cleanHTML(view.getHTML());
    for (const marker of container.querySelectorAll("[data-word-item]")) {
      const item = preserved.items[marker.dataset.wordItem];
      if (typeof item === "string") marker.replaceWith(...cleanHTML(item).childNodes);
      else marker.remove();
    }
    for (const heading of container.querySelectorAll("[data-word-heading]")) {
      heading.id = heading.dataset.wordHeading;
      heading.removeAttribute("data-word-heading");
    }
    for (const table of container.querySelectorAll("table")) {
      preserveColumnWidths(table, view.view.dom.clientWidth || documentWidth);
      if (table.tHead) continue;
      const headingRows = [];
      for (const row of table.rows) {
        if (!row.cells.length || Array.from(row.cells).some((cell) => cell.tagName !== "TH")) break;
        headingRows.push(row);
      }
      if (headingRows.length) table.createTHead().append(...headingRows);
    }
    for (const cell of container.querySelectorAll("td[data-align], th[data-align]")) {
      const alignment = safeAlignment(cell.dataset.align);
      if (alignment) cell.style.textAlign = alignment;
    }
    for (const breakMarker of container.querySelectorAll(".mdword-page-break")) breakMarker.replaceChildren();
    normalizedTaskLists(container);
    numberedFootnotes(container, preserved.footnotes);
    prepareParagraphStyle(container);
    // The Pandoc HTML reader recognizes task-list checkboxes in self-closing form.
    return container.innerHTML.replace(/<input\b(?:[^"'<>]|"[^"]*"|'[^']*')*>/gi, (tag) => `${tag.slice(0, -1)} />`);
  }

  return {
    load,
    toHTML,
    previewContent: () => view ? [view.state.doc.toJSON(), preserved.items] : null,
    aiText: () => view?.getText({ blockSeparator: "\n\n" }) || "",
    aiSelection(range) {
      if (!view) return null;
      const { doc, selection } = view.state;
      const { from, to } = range || selection;
      if (from < 0 || to > doc.content.size || from > to) return null;
      const $from = doc.resolve(from), $to = doc.resolve(to);
      if (from === to) return null;
      let run = null;
      if ($from.sameParent($to) && ["paragraph", "heading"].includes($from.parent.type.name)) {
        $from.parent.forEach((child, position) => {
          if (child.isText && $from.parentOffset >= position &&
              $to.parentOffset <= position + child.nodeSize) {
            run = child;
          }
        });
      }
      const safe = Boolean(run);
      const original = doc.textBetween(from, to, "\n", "");
      return { from, to, original, safe, valid: () => view?.state.doc === doc, apply(text) {
        if (view?.state.doc !== doc || !safe || text.includes("\n") || doc.textBetween(from, to) !== original)
          throw new Error("The Word text range has changed.");
        const transaction = closeHistory(view.state.tr.replaceWith(from, to, view.schema.text(text, run.marks)));
        view.view.dispatch(transaction);
        view.view.dispatch(closeHistory(view.state.tr));
      } };
    },
    uniqueTextRange(text) {
      let found = null, count = 0;
      view?.state.doc.descendants((node, position) => {
        if (!node.isText) return;
        for (let offset = node.text.indexOf(text); offset !== -1; offset = node.text.indexOf(text, offset + 1)) {
          count++;
          found = { from: position + offset, to: position + offset + text.length };
        }
      });
      return count === 1 ? found : null;
    },
    position: () => view ? { anchor: view.state.selection.anchor, head: view.state.selection.head } : null,
    select(anchor, head) {
      if (!view) return;
      const size = view.state.doc.content.size;
      view.commands.setTextSelection({ from: Math.min(anchor, head, size), to: Math.min(Math.max(anchor, head), size) });
    },
    suspend() {
      if (!view) return null;
      view.commands.blur();
      const state = { view, preserved, loadedSource, documentWidth, navigation: navigation.capture(), top: canvas.scrollTop };
      paper.replaceChildren();
      handle.hidden = true;
      view = null;
      return state;
    },
    resume(state) {
      view?.destroy();
      ({ view, preserved, loadedSource, documentWidth } = state);
      paper.replaceChildren(view.options.element);
      navigation.restore(state.navigation);
      refreshToolbar();
      requestAnimationFrame(() => { if (view === state.view) canvas.scrollTop = state.top; });
    },
    hasDraft: () => Boolean(view),
    setEditable: enabled => view?.setEditable(enabled),
    hasContent: () => Boolean(view && !view.isEmpty),
    hasImages: () => Boolean(view?.view.dom.querySelector("img[src]")),
    insertImage(src, alt) {
      if (!view) return false;
      const before = view.state.doc;
      view.chain().focus().insertContent({ type: "localImage", attrs: { src, alt } }).run();
      return !view.state.doc.eq(before);
    },
    focus: () => view?.commands.focus(),
  };
}
