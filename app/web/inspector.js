import { GFM, parser } from "@lezer/markdown";

const markdown = parser.configure(GFM);
const protectedNodes = new Set(["FencedCode", "CodeBlock", "InlineCode", "URL"]);
const notePattern = /\[\^([^\]\r\n]+)\]/g;
const mathPattern = /(?<![\\$])\$\$(?!\$)|(?<!\\)\\{1,2}[()[\]]/g;
const headings = /^(?:ATX|Setext)Heading([1-6])$/;

function lineLocator(text) {
  const starts = [0];
  for (const ending of text.matchAll(/\n/g)) starts.push(ending.index + 1);
  return position => {
    let first = 0;
    let last = starts.length;
    while (first + 1 < last) {
      const middle = (first + last) >> 1;
      if (starts[middle] > position) last = middle;
      else first = middle;
    }
    return { line: first + 1, start: starts[first] };
  };
}

function outside(ranges, pattern, text, visit) {
  let range = 0;
  for (const match of text.matchAll(pattern)) {
    while (ranges[range]?.[1] <= match.index) range++;
    if (!ranges[range] || match.index < ranges[range][0]) visit(match);
  }
}

function linkTarget(target) {
  target = target.replace(/^<|>$/g, "");
  try { return decodeURIComponent(target); }
  catch { return target; }
}

export function inspectMarkdown(text) {
  const findings = [];
  const images = new Map();
  const literals = [];
  const locate = lineLocator(text);
  const add = (code, severity, title, detail, offset) =>
    findings.push({ code, severity, title, detail, line: locate(offset).line });
  let previousHeading = 0;
  markdown.parse(text).iterate({ enter(ref) {
    const { name, from, to, node } = ref;
    if (protectedNodes.has(name)) { literals.push([from, to]); return false; }
    const heading = headings.exec(name);
    if (heading) {
      const level = Number(heading[1]);
      if (previousHeading && level > previousHeading + 1) {
        add("heading", "warning", "Heading level jump",
          "Heading " + level + " follows heading " + previousHeading + ". Check the document hierarchy.", from);
      }
      previousHeading = level;
    }
    if (name === "Table") {
      let columns = 0;
      let widest = 0;
      for (const row of node.getChildren("TableHeader").concat(node.getChildren("TableRow"))) {
        const cells = row.getChildren("TableCell");
        columns = Math.max(columns, cells.length);
        widest = Math.max(widest, cells.reduce((sum, cell) => sum + text.slice(cell.from, cell.to).trim().length, 0));
      }
      if (columns >= 8 || (columns >= 4 && widest >= 105)) {
        add("wide-table", "info", "Likely wide table",
          columns + " columns. This is an estimate from the source. Check the rendered page before sharing.", from);
      }
    }
    if (name === "Image") {
      const target = node.getChild("URL");
      const name = target ? linkTarget(text.slice(target.from, target.to)) : "";
      if (!images.has(name)) images.set(name, locate(from).line);
    }
  } });

  const definitions = new Set();
  const references = [];
  outside(literals, notePattern, text, match => {
    if (match.index > 0 && text[match.index - 1] === "\\") return;
    const id = match[1].toLowerCase();
    const { start } = locate(match.index);
    if (/^ {0,3}$/.test(text.slice(start, match.index)) && text[match.index + match[0].length] === ":") definitions.add(id);
    else references.push({ id, offset: match.index, label: match[1] });
  });
  const reportedNotes = new Set();
  for (const { id, offset, label } of references) {
    if (definitions.has(id) || reportedNotes.has(id)) continue;
    reportedNotes.add(id);
    add("footnote", "warning", "Unresolved footnote", "Add a definition for [^" + label.slice(0, 80) + "].", offset);
  }

  const open = new Map();
  function sameLineAfter(mark, offset) {
    const end = text.indexOf("\n", offset);
    return text.slice(offset + mark.length, end < 0 ? text.length : end);
  }
  function missingCloser(mark, offset) {
    const following = sameLineAfter(mark, offset);
    const doubleEscapedProse = mark.length === 3 && !/\\[a-zA-Z]+|[=+*/^_<>|]|^\s*(?:[A-Za-z]|\d+(?:\.\d+)?)\s*$/.test(following)
      && following.trim();
    if (!doubleEscapedProse) add("unclosed-math", "warning", "Unclosed equation",
      "Check the closing " + mark + " delimiter before exporting.", offset);
  }
  outside(literals, mathPattern, text, match => {
    const mark = match[0];
    if (mark !== "$$" && open.has("$$")) return;
    if (mark === "$$") {
      if (open.delete(mark)) return;
      const following = sameLineAfter(mark, match.index);
      const currency = text.slice(locate(match.index).start, match.index).trim()
        && /^\d+(?:[.,]\d+)*(?:\s|$)/.test(following) && !/[\\=^_+*/$]/.test(following);
      if (!currency) open.set(mark, match.index);
      return;
    }
    const end = mark.at(-1);
    if (mark.length === 3 && end === "[" && /^[-+.\d\s]+(?:pt|mm|cm|in|em|ex)\]/.test(text.slice(match.index + mark.length, match.index + mark.length + 24))) return;
    if (end === "[" || end === "(") {
      const close = mark.slice(0, -1) + (end === "[" ? "]" : ")");
      if (open.has(close)) missingCloser(close, open.get(close));
      open.set(close, match.index);
    } else if (open.has(mark)) {
      const start = open.get(mark);
      open.delete(mark);
      if (end === ")" && locate(start).line !== locate(match.index).line) missingCloser(mark, start);
    }
  });
  for (const [mark, offset] of open) missingCloser(mark, offset);
  return { findings, images };
}

export function previewFindings(source, targets, warnings) {
  const results = targets.map(target => ({
    code: "missing-image", severity: "warning", title: "Missing attachment",
    detail: target ? "Attach the local file for " + target.slice(0, 150) + "." : "Attach a local file for this image.",
    line: source.images.get(linkTarget(target)), target,
  }));
  if (warnings) results.push({
    code: "equation-render", severity: "warning", title: "Equation rendering",
    detail: warnings + (warnings === 1 ? " equation could not be rendered." : " equations could not be rendered.") +
      " Check the equation source in the preview.",
  });
  return results;
}

const severityOrder = ["warning", "info"];
const severityLabel = { warning: "Warning", info: "Estimate" };

export function setupInspector({ goToLine, attachImage, showPreview }) {
  const panel = document.getElementById("inspector-panel");
  const toggle = document.getElementById("inspector-toggle");
  const status = document.getElementById("inspector-status");
  const list = document.getElementById("inspector-results");
  const close = document.getElementById("inspector-close");
  let text;
  let source;
  let preview;
  let previewState;
  let canCheck;
  let timer;

  function show(open, restore = false) {
    panel.hidden = !open;
    toggle.setAttribute("aria-expanded", String(open));
    if (open) close.focus();
    else if (restore) toggle.focus();
  }

  toggle.addEventListener("click", () => show(panel.hidden));
  close.addEventListener("click", () => show(false, true));
  panel.addEventListener("keydown", event => {
    if (event.key === "Escape") { event.stopPropagation(); show(false, true); }
  });

  function render() {
    const issues = source ? [...source.findings, ...previewFindings(source, preview?.targets || [], preview?.warnings)] : [];
    const count = issues.length === 1 ? "1 finding." : issues.length + " findings.";
    const summary = issues.length > 60 ? "Showing 60 of " + count : count;
    if (!canCheck) status.textContent = "The document exceeds the Markdown check limit.";
    else if (!source) status.textContent = "Checking Markdown…";
    else if (previewState === "pending") status.textContent = "Checking preview…" + (issues.length ? " " + summary : "");
    else if (previewState === "unavailable") status.textContent = "Preview checks unavailable." + (issues.length ? " " + summary : "");
    else if (previewState === "empty") status.textContent = "Add Markdown to check the document.";
    else status.textContent = issues.length ? summary : "No issues found by these checks.";
    const previousAction = list.contains(document.activeElement) && document.activeElement.dataset.issueAction;
    list.replaceChildren(...issues.sort((a, b) =>
      severityOrder.indexOf(a.severity) - severityOrder.indexOf(b.severity) || (a.line || Infinity) - (b.line || Infinity)
    ).slice(0, 60).map(issue => {
      const row = document.createElement("li");
      const meta = document.createElement("small");
      meta.className = "inspector-severity";
      meta.dataset.severity = issue.severity;
      meta.textContent = severityLabel[issue.severity] + (issue.line ? " · Line " + issue.line : "");
      const title = document.createElement("strong");
      title.textContent = issue.title;
      const detail = document.createElement("p");
      detail.textContent = issue.detail;
      row.append(meta, title, detail);
      const action = (label, callback) => {
        const button = document.createElement("button");
        button.type = "button";
        button.className = "button button-quiet";
        button.dataset.issueAction = issue.code + ":" + (issue.target ?? issue.line ?? "") + ":" + label;
        button.textContent = label;
        button.onclick = () => { show(false); callback(); };
        row.append(button);
      };
      if (issue.code === "missing-image") action("Attach file", () => { toggle.focus(); attachImage(issue.target); });
      if (issue.line) action("Go to line", () => goToLine(issue.line));
      if (issue.code === "equation-render") action("Show preview", showPreview);
      return row;
    }));
    if (previousAction) {
      const next = Array.from(list.querySelectorAll("button")).find(item => item.dataset.issueAction === previousAction);
      (next || close).focus();
    }
  }

  return {
    close: () => show(false),
    update(next, state, enabled) {
      preview = null;
      previewState = state;
      canCheck = enabled;
      if (next === text && source) { render(); return; }
      text = next;
      source = null;
      clearTimeout(timer);
      if (!enabled) { source = { findings: [], images: new Map() }; render(); return; }
      render();
      timer = setTimeout(() => { source = inspectMarkdown(next); render(); }, 360);
    },
    preview(next, results) {
      if (next !== text) return;
      previewState = results ? "ready" : "unavailable";
      preview = results;
      render();
    },
  };
}
