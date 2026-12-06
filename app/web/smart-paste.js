import DOMPurify from "dompurify";

const readableTags = [
  "h1", "h2", "h3", "h4", "h5", "h6", "p", "div", "span", "section", "aside", "hr", "br",
  "strong", "b", "em", "i", "del", "s", "sub", "sup", "code", "pre", "blockquote",
  "a", "img", "ul", "ol", "li", "table", "thead", "tbody", "tfoot", "tr", "th", "td",
  "math", "semantics", "annotation", "mrow", "mtext", "mi", "mn", "mo", "mfrac", "msup", "msub",
];
const urls = /^(?:https?:\/\/|mailto:|#)/i;
const sourceSyntax = /^(?: {0,3}(?:#{1,6}\s|[~`]{3}|\[\^[^\]]+\]:)|\s*\|.+\|\s*$)|!?\[[^\]\n]+\]\([^)\n]+\)|\$\$|\\{1,2}[[(]|(?:^|[^\\])\$[^\s$][^$\n]*\$/m;
const richStructure = "h1,h2,h3,h4,h5,h6,ul,ol,blockquote,pre,table,a[href],math,[data-latex],[data-math]";
const footnoteId = /^[\w:.-]{1,100}$/;
const escape = text => text.replace(/[\\`*_[\]<>~]/g, "\\$&");
const comparableText = text => text.normalize("NFC")
  .replace(/^[ \t]*(?:\d{1,6}[.)]|[•◦▪●])[ \t]+/gm, "").replace(/\s+/g, "");

export function sanitizeClipboard(html) {
  if (!html || html.length > 20 * 1024 * 1024) return null;
  const template = document.createElement("template");
  template.innerHTML = html;
  const inert = template.content.ownerDocument;
  const wrapper = inert.createElement("div");
  wrapper.append(template.content);
  wrapper.querySelectorAll("[data-mdflow-footnote]").forEach(node => node.removeAttribute("data-mdflow-footnote"));
  for (const item of wrapper.querySelectorAll('[role="doc-footnote"][id], section.footnotes li[id]')) {
    if (footnoteId.test(item.id)) item.setAttribute("data-mdflow-footnote", item.id);
  }
  return DOMPurify.sanitize(wrapper, {
    IN_PLACE: true, ALLOWED_TAGS: readableTags,
    ALLOWED_ATTR: ["href", "src", "alt", "start", "rowspan", "colspan", "scope", "class", "id",
      "role", "display", "encoding", "data-latex", "data-math", "data-footnote-ref", "data-footnote-backref",
      "data-mdflow-footnote"],
    ALLOW_DATA_ATTR: false, ALLOW_ARIA_ATTR: false,
    FORBID_TAGS: ["script", "style", "iframe", "object", "embed", "svg", "template"],
  });
}

export function preferRichClipboard(plain, root) {
  if (!root) return false;
  if (!plain.trim()) return Boolean(root.textContent.trim() || root.querySelector(richStructure));
  if (!root.querySelector(richStructure)) return false;
  if (sourceSyntax.test(plain)) return false;
  if (root.querySelector('td[rowspan]:not([rowspan="1"]),th[rowspan]:not([rowspan="1"]),td[colspan]:not([colspan="1"]),th[colspan]:not([colspan="1"])')) return false;
  // Shared clipboard formats can describe different selections. Keep the plain selection
  // unless the rich text agrees, ignoring list bullets and HTML whitespace.
  const compare = root.cloneNode(true);
  compare.querySelectorAll("img,annotation,[data-footnote-backref]").forEach(node => node.remove());
  return comparableText(plain) === comparableText(compare.textContent);
}

function fence(text, minimum) {
  return "`".repeat(Math.max(minimum, ...Array.from(text.matchAll(/`+/g), match => match[0].length + 1)));
}

function bracketTarget(url) {
  return "<" + url.replace(/[<>\s]/g, encodeURIComponent) + ">";
}

export function pictureMarkdown({ file, alt, src, target }) {
  return "![" + escape(alt || "Pasted image") + "](" + (file || !src ? target : bracketTarget(src)) + ")";
}

export function renderClipboardMarkdown(root, pictures) {
  const images = new Map(pictures.filter(picture => picture.element).map(picture => [picture.element, picture]));
  const footnotes = new Map();
  for (const item of root.querySelectorAll("[data-mdflow-footnote]")) {
    const id = item.getAttribute("data-mdflow-footnote");
    if (!footnotes.has(id)) footnotes.set(id, item);
  }
  const definitionsOnly = new Set(footnotes.values());
  const used = new Set();
  const imageReferences = new Set();
  function children(node) {
    let content = "";
    for (const child of node.childNodes) {
      const fragment = render(child);
      content += /\n\n[ \t]*$/.test(content) && /^\n\n/.test(fragment) ? fragment.slice(2) : fragment;
    }
    return content;
  }
  function render(node) {
    if (node.nodeType === 3) return escape(node.nodeValue.replace(/\s+/g, " "));
    if (node.nodeType !== 1 || definitionsOnly.has(node) || node.hasAttribute("data-footnote-backref")) return "";
    const tag = node.localName;
    if (node.matches("math,.katex,.katex-display,[data-latex],[data-math]")) {
      const tex = node.getAttribute("data-latex") || node.getAttribute("data-math") ||
        node.querySelector('annotation[encoding="application/x-tex"]')?.textContent;
      if (tex?.trim() && !/\n\s*\n/.test(tex)) {
        return node.getAttribute("display") === "block" || node.classList.contains("katex-display")
          ? "\n\n$$\n" + tex.trim() + "\n$$\n\n" : "$" + tex.trim() + "$";
      }
    }
    if (tag === "annotation") return "";
    if (tag === "img" && images.has(node)) {
      imageReferences.add(images.get(node));
      return pictureMarkdown(images.get(node));
    }
    if (tag === "pre") {
      const text = node.textContent.replace(/\n$/, "");
      const language = node.querySelector("code")?.className.match(/(?:^|\s)language-([\w+-]+)/)?.[1] || "";
      const mark = fence(text, 3);
      return "\n\n" + mark + language + "\n" + text + "\n" + mark + "\n\n";
    }
    if (tag === "code") {
      const text = node.textContent;
      const mark = fence(text, 1);
      return mark + " " + text + " " + mark;
    }
    if (tag === "a") {
      const url = node.getAttribute("href") || "";
      const label = children(node).trim();
      if (url.startsWith("#") && footnotes.has(url.slice(1))) {
        used.add(url.slice(1));
        return "[^" + url.slice(1) + "]";
      }
      return label && urls.test(url) ? "[" + label + "](" + bracketTarget(url) + ")" : label;
    }
    if (tag === "ul" || tag === "ol") {
      const ordered = tag === "ol";
      const start = Number(node.getAttribute("start")) || 1;
      const list = Array.from(node.children).filter(item => item.localName === "li" && !definitionsOnly.has(item));
      return "\n\n" + list.map((item, index) => {
        const marker = ordered ? (start + index) + ". " : "- ";
        return children(item).trim().split("\n").map((line, row) =>
          row ? (line ? " ".repeat(marker.length) + line : "") : marker + line).join("\n");
      }).join("\n") + "\n\n";
    }
    if (tag === "table") {
      const rows = Array.from(node.rows || []).map(row => Array.from(row.cells, cell =>
        children(cell).trim().replace(/\s*\n\s*/g, " ").replace(/\|/g, "\\|")));
      if (!rows.length || !rows[0].length) return "";
      const width = Math.max(...rows.map(row => row.length));
      const rowText = row => "| " + Array.from({ length: width }, (_, index) => row[index] ?? "").join(" | ") + " |";
      return "\n\n" + [rowText(rows[0]), rowText(Array(width).fill("---")), ...rows.slice(1).map(rowText)].join("\n") + "\n\n";
    }
    const body = children(node);
    if (/^h[1-6]$/.test(tag)) return "\n\n" + "#".repeat(Number(tag[1])) + " " + body.trim() + "\n\n";
    if (tag === "blockquote") return "\n\n" + body.trim().split("\n").map(line => "> " + line).join("\n") + "\n\n";
    if (tag === "br") return "\\\n";
    if (tag === "hr") return "\n\n---\n\n";
    const marker = { strong: "**", b: "**", em: "*", i: "*", del: "~~", s: "~~" }[tag];
    if (marker && body.trim()) return (body.match(/^\s*/)[0] + marker + body.trim() + marker + body.match(/\s*$/)[0]);
    if (["p", "div", "section", "aside"].includes(tag)) return body.trim() ? "\n\n" + body.trim() + "\n\n" : "";
    return body;
  }
  const body = children(root).trim();
  const definitions = Array.from(used, id => "[^" + id + "]: " + children(footnotes.get(id)).trim().replace(/\n/g, "\n    "));
  const remaining = pictures.filter(picture => !imageReferences.has(picture)).map(pictureMarkdown);
  return [body, ...definitions, ...remaining].filter(Boolean).join("\n\n");
}
