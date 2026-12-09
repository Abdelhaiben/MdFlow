import { GFM, parser } from "@lezer/markdown";

const markdown = parser.configure(GFM);
const block = {
  Paragraph: "p", Blockquote: "blockquote", BulletList: "ul", OrderedList: "ol", ListItem: "li",
  StrongEmphasis: "strong", Emphasis: "em", Strikethrough: "s", TableCell: "td",
};
const markup = new Set(["HeaderMark", "EmphasisMark", "StrikethroughMark", "QuoteMark", "ListMark", "TableDelimiter"]);

export function renderPreview(target, source) {
  const doc = target.ownerDocument;
  const fragment = doc.createDocumentFragment();
  const text = node => source.slice(node.from, node.to);
  const appendText = (parent, value) => parent.append(doc.createTextNode(value));

  function children(parent, node, depth) {
    for (let child = node.firstChild; child; child = child.nextSibling) render(parent, child, depth + 1);
  }

  function inline(parent, node, depth) {
    let cursor = node.from;
    for (let child = node.firstChild; child; child = child.nextSibling) {
      appendText(parent, source.slice(cursor, child.from));
      render(parent, child, depth + 1);
      cursor = child.to;
    }
    appendText(parent, source.slice(cursor, node.to));
  }

  function render(parent, node, depth) {
    const kind = node.name;
    if (markup.has(kind)) return;
    if (depth >= 36) { appendText(parent, text(node)); return; }
    if (kind === "FencedCode" || kind === "CodeBlock") {
      const pre = doc.createElement("pre");
      const code = doc.createElement("code");
      code.textContent = node.getChildren("CodeText").map(text).join("\n");
      pre.append(code);
      parent.append(pre);
      return;
    }
    if (kind === "Table") {
      const table = doc.createElement("table");
      const thead = table.createTHead();
      const tbody = table.createTBody();
      for (let part = node.firstChild; part; part = part.nextSibling) {
        if (part.name !== "TableHeader" && part.name !== "TableRow") continue;
        const header = part.name === "TableHeader";
        const row = (header ? thead : tbody).insertRow();
        for (const cell of part.getChildren("TableCell")) {
          const value = doc.createElement(header ? "th" : "td");
          if (header) value.scope = "col";
          inline(value, cell, depth);
          row.append(value);
        }
      }
      parent.append(table);
      return;
    }
    if (kind === "Link" || kind === "Image") {
      const marks = node.getChildren("LinkMark");
      const value = doc.createElement("span");
      value.className = kind === "Image" ? "preview-image" : "preview-link";
      const label = marks.length >= 2 ? source.slice(marks[0].to, marks[1].from) : text(node);
      value.textContent = kind === "Image" ? "Image · " + (label || "No description") : label;
      parent.append(value);
      return;
    }
    if (kind === "InlineCode") {
      const code = doc.createElement("code");
      code.textContent = text(node).replace(/^(`+)([\s\S]*?)\1$/, "$2").trim();
      parent.append(code);
      return;
    }
    if (kind === "Escape") { appendText(parent, text(node).slice(1)); return; }
    if (kind === "HorizontalRule") { parent.append(doc.createElement("hr")); return; }
    const heading = /^(?:ATX|Setext)Heading([1-6])$/.exec(kind);
    const tag = heading ? "h" + Math.min(6, Number(heading[1]) + 2) : block[kind];
    if (!tag) { appendText(parent, text(node)); return; }
    const item = doc.createElement(tag);
    if (kind === "OrderedList") {
      const start = Number(/^\d+/.exec(text(node))?.[0]);
      if (Number.isSafeInteger(start) && start > 0 && start !== 1) item.start = start;
    }
    if (["BulletList", "OrderedList", "ListItem", "Blockquote"].includes(kind)) children(item, node, depth);
    else inline(item, node, depth);
    parent.append(item);
  }

  if (source.trim()) children(fragment, markdown.parse(source).topNode, 0);
  else {
    const hint = doc.createElement("p");
    hint.className = "preview-empty";
    hint.textContent = "Add Markdown to preview this capture.";
    fragment.append(hint);
  }
  target.replaceChildren(fragment);
}
