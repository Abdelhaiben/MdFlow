import { undo, redo } from "@codemirror/commands";
import { parser } from "@lezer/markdown";

const samples = {
  "Project handoff": "# Project handoff\n\n## What shipped\n\nThe team can now import the approved reporting data.\n\n| Owner | Next step |\n| --- | --- |\n| Delivery | Check Monday’s import |\n| Support | Update the onboarding guide |\n\n> [!IMPORTANT]\n> Keep the export credentials in the shared password vault.\n\n- [x] Test with the review dataset\n- [ ] Confirm the production schedule",
  "Academic research brief": "# Academic research brief\n\n## Question\n\nDoes distributed practice improve recall after one week?[^design]\n\n## Analysis\n\nReport the difference in mean test scores, $\\Delta = \\bar{x}_A - \\bar{x}_B$.\n\n$$\n\\bar{x} = \\frac{1}{n}\\sum_{i=1}^n x_i\n$$\n\n| Group | Planned sample |\n| --- | ---: |\n| Distributed practice | 40 |\n| One study session | 40 |\n\n> [!NOTE]\n> Report confidence intervals alongside point estimates.\n\n[^design]: Randomly assign participants after collecting baseline scores.",
  "Technical specification": "# Technical specification\n\n## Import service\n\nThe import service validates each record before saving it.\n\n| Field | Type | Required |\n| --- | --- | --- |\n| id | String | Yes |\n| created_at | ISO 8601 timestamp | Yes |\n\n```json\n{\"id\": \"sample-42\", \"created_at\": \"2026-01-05T08:00:00Z\"}\n```\n\n> [!CAUTION]\n> Reject batches with duplicate IDs before writing any records.",
  "Meeting notes": "# Meeting notes\n\n## Decisions\n\n- Review the updated onboarding flow on Thursday.\n- Run the next trial with staff from two teams.\n\n## Action items\n\n| Owner | Task | Due |\n| --- | --- | --- |\n| Product | Share the prototype | Tuesday |\n| Operations | Invite trial participants | Wednesday |\n\n> [!TIP]\n> Add a short example for each new step in onboarding.",
};

export function cleanMarkdown(source) {
  const keep = [];
  parser.parse(source).iterate({ enter(node) {
    if (["FencedCode", "CodeBlock"].includes(node.name)) {
      keep.push([node.from, node.to]);
      return false;
    }
  } });
  const lines = source.split("\n");
  const wrapped = /^\s*<(?:markdown|body|div)>\s*$/i.exec(lines[0]);
  const last = lines.findLastIndex(line => line.trim());
  const closing = wrapped && /^\s*<\/(?:markdown|body|div)>\s*$/i.test(lines[last]) &&
    wrapped[0].trim().slice(1).toLowerCase() === lines[last].trim().slice(2).toLowerCase();
  let from = 0;
  let topLevel = 0;
  let blanks = 0;
  let math = false;
  const indents = [];
  const result = [];
  for (let index = 0; index < lines.length; index++) {
    let line = lines[index];
    const inside = keep.some(([start, end]) => from >= start && from < end);
    from += line.length + 1;
    if (closing && (index === 0 || index === last)) continue;
    if (!inside && /^\s*\$\$\s*$/.test(line)) {
      math = !math;
      result.push(line);
      continue;
    }
    if (inside || math) { result.push(line); blanks = 0; continue; }
    if (!line.trim()) { if (++blanks <= 1) result.push(""); continue; }
    blanks = 0;
    const head = /^(#{1,6})\s+/.exec(line);
    if (head) {
      const level = topLevel ? Math.min(head[1].length, topLevel + 1) : head[1].length;
      line = "#".repeat(level) + line.slice(head[1].length);
      topLevel = level;
    }
    const item = /^( *)([-+*]|\d+[.)])(\s+\S)/.exec(line);
    if (item) {
      const original = item[1].length;
      while (indents.length && indents.at(-1).original >= original) indents.pop();
      const parent = indents.at(-1);
      const indent = parent ? Math.max(original, parent.indent + parent.marker + 1) : original;
      if (indent !== original) line = " ".repeat(indent) + line.trimStart();
      indents.push({ original, indent, marker: item[2].length });
    } else if (!/^\s+/.test(line)) indents.length = 0;
    result.push(line);
  }
  return result.join("\n");
}

export function cleanPastedMarkdown(text) {
  const match = /^\s*<(markdown|body)>[ \t]*\r?\n([\s\S]*?)\r?\n<\/\1>\s*$/i.exec(text);
  return match ? match[2] : text;
}

const aiOpening = /^(?:(?:certainly|sure|of course)[!.](?:[ \t]+|$))?(?:here(?: is|'s|’s) (?:a|the|your) (?:draft|response|answer|summary|markdown version)(?: (?:in markdown|you requested))?(?:[:.!]|\.{3}|…))?$/i;
const aiClosing = /^let me know if you(?: would|'d|’d) like me to (?:adjust (?:it|this|anything)|make (?:any )?changes|revise (?:it|this)|expand on (?:it|this|anything))[.!…]?$/i;

function normalizeMath(text) {
  const tokens = Array.from(text.matchAll(/\\(?:[\\$()[\]])|\$+/g))
    .filter(match => match[0] !== "\\\\" && match[0] !== "\\$");
  const nextDollar = new Map();
  const dollars = new Map();
  for (let index = tokens.length - 1; index >= 0; index--) {
    const [delimiter] = tokens[index];
    if (delimiter !== "$" && delimiter !== "$$") continue;
    nextDollar.set(index, dollars.get(delimiter));
    dollars.set(delimiter, index);
  }
  let end = 0;
  const parts = [];
  for (let index = 0; index < tokens.length; index++) {
    const open = tokens[index];
    const potentialDollar = nextDollar.get(index);
    if (potentialDollar !== undefined) {
      const close = tokens[potentialDollar];
      const body = text.slice(open.index + open[0].length, close.index);
      if (open[0] === "$$" || (/^\S[^\r\n]*$/u.test(body) && /\S$/u.test(body) && !/\d/.test(text[close.index + 1] || ""))) {
        index = potentialDollar;
        continue;
      }
    }
    const inline = open[0] === "\\(";
    const close = tokens[index + 1];
    if ((!inline && open[0] !== "\\[") || close?.[0] !== (inline ? "\\)" : "\\]")) continue;
    const body = text.slice(open.index + 2, close.index).trim();
    if (!body || (inline && /[\r\n]/.test(body))) continue;
    parts.push(text.slice(end, open.index), inline ? "$" + body + "$" : "$$" + body + "$$");
    end = close.index + 2;
    index++;
  }
  return parts.join("") + text.slice(end);
}

export function cleanAIPaste(source) {
  const lines = cleanPastedMarkdown(source).replace(/\r\n?/g, "\n").split("\n");
  const first = lines.findIndex(line => line.trim());
  const last = lines.findLastIndex(line => line.trim());
  if (first === -1) return source;
  const framing = (index, pattern) => !/^\s/.test(lines[index]) && pattern.test(lines[index].trim());
  const removed = new Set();
  if (first < last && framing(first, aiOpening) && !lines[first + 1].trim()) {
    removed.add(first);
    removed.add(first + 1);
  }
  if (first < last && framing(last, aiClosing) && !lines[last - 1].trim()) {
    removed.add(last - 1);
    removed.add(last);
  }
  const text = lines.filter((_, index) => !removed.has(index)).join("\n");
  let end = 0;
  const parts = [];
  parser.parse(text).iterate({ enter(node) {
    if (!["FencedCode", "CodeBlock", "InlineCode", "URL", "Autolink"].includes(node.name)) return;
    parts.push(normalizeMath(text.slice(end, node.from)), text.slice(node.from, node.to));
    end = node.to;
    return false;
  } });
  return parts.join("") + normalizeMath(text.slice(end));
}

export function setupMarkdownTools({ editor, preview, visible, review, replace, cleanOnPaste, sync }) {
  const get = id => document.getElementById(id);
  const sample = get("load-sample");
  for (const name of Object.keys(samples)) sample.add(new Option(name, name));
  sample.onchange = async () => {
    const name = sample.value;
    sample.value = "";
    if (name) await replace(samples[name], name);
  };
  get("clean-markdown").onclick = () => review(cleanMarkdown(editor.state.doc.toString()), "Clean Markdown");
  cleanOnPaste.checked = Boolean(cleanOnPaste.checked);

  let syncedTarget = null;
  function scroll(from, to) {
    if (syncedTarget === from) { syncedTarget = null; return; }
    if (sync.getAttribute("aria-pressed") !== "true" || !visible()) return;
    const distance = from.scrollHeight - from.clientHeight;
    if (distance <= 0) return;
    const position = from.scrollTop / distance * (to.scrollHeight - to.clientHeight);
    if (Math.abs(position - to.scrollTop) < 2) return;
    syncedTarget = to;
    to.scrollTop = position;
    requestAnimationFrame(() => { if (syncedTarget === to) syncedTarget = null; });
  }
  editor.scrollDOM.addEventListener("scroll", () => scroll(editor.scrollDOM, preview), { passive: true });
  preview.addEventListener("scroll", () => scroll(preview, editor.scrollDOM), { passive: true });
  sync.onclick = () => {
    const enabled = sync.getAttribute("aria-pressed") !== "true";
    sync.setAttribute("aria-pressed", String(enabled));
    syncedTarget = null;
    if (enabled) scroll(editor.scrollDOM, preview);
  };

  function edit(value, kind) {
    const { from, to } = editor.state.selection.main;
    editor.dispatch({ changes: { from, to, insert: value }, selection: { anchor: from + value.length },
      scrollIntoView: true, userEvent: kind || "input.format" });
    editor.focus();
  }

  function format(kind) {
    if (kind === "undo" || kind === "redo") { (kind === "undo" ? undo : redo)(editor); editor.focus(); return; }
    const { from, to } = editor.state.selection.main;
    const doc = editor.state.doc;
    const text = doc.sliceString(from, to);
    if (/^h[1-3]$/.test(kind) || ["ordered", "quote"].includes(kind)) {
      const first = doc.lineAt(from), last = doc.lineAt(to);
      const prefix = kind === "ordered" ? "1. " : kind === "quote" ? "> " : "#".repeat(Number(kind[1])) + " ";
      const lines = doc.sliceString(first.from, last.to).split("\n").map(line => prefix + line.replace(/^#{1,6}\s+/, ""));
      editor.dispatch({ changes: { from: first.from, to: last.to, insert: lines.join("\n") }, userEvent: "input.format" });
      editor.focus();
      return;
    }
    const label = `note-${Math.abs(from).toString(36)}`;
    let note = label;
    for (let index = 2; doc.toString().includes(`[^${note}]:`); index++) note = `${label}-${index}`;
    const fence = "`".repeat(Math.max(2, ...(text.match(/`+/g) || []).map(run => run.length)) + 1);
    const inlineFence = text.includes("`") ? fence : "`";
    const insert = {
      strike: `~~${text || "text"}~~`, code: inlineFence + (inlineFence.length > 1 ? ` ${text} ` : text || "code") + inlineFence,
      codeBlock: `\n\n${fence}\n${text || "code"}\n${fence}\n\n`,
      math: `\n\n$$\n${text || "x^2"}\n$$\n\n`,
      footnote: `${text}[^${note}]`,
    }[kind];
    if (kind.startsWith("callout-")) {
      edit(`\n\n> [!${kind.slice(8).toUpperCase()}]\n${(text || "Callout text").split("\n").map(line => `> ${line}`).join("\n")}\n\n`);
    } else if (kind === "footnote") {
      const definition = `\n\n[^${note}]: Footnote text.`;
      editor.dispatch({ changes: [{ from, to, insert }, { from: doc.length, insert: definition }], userEvent: "input.format" });
      editor.focus();
    } else if (insert) edit(insert);
  }

  get("markdown-more").addEventListener("change", event => {
    format(event.target.value);
    event.target.value = "";
  });
  for (const button of document.querySelectorAll("[data-markdown-tool]")) {
    button.onclick = () => format(button.dataset.markdownTool);
  }
  const grid = get("markdown-table-grid"), dimensions = get("markdown-table-size");
  const picker = get("markdown-table");
  function highlight(columns, rows) {
    dimensions.textContent = `${columns} columns × ${rows} rows`;
    for (const cell of grid.children) cell.toggleAttribute("data-filled", +cell.dataset.x <= columns && +cell.dataset.y <= rows);
  }
  for (let y = 1; y <= 8; y++) for (let x = 1; x <= 8; x++) {
    const cell = document.createElement("button");
    cell.type = "button";
    cell.tabIndex = x === 1 && y === 1 ? 0 : -1;
    cell.dataset.x = x; cell.dataset.y = y;
    cell.setAttribute("aria-label", `${x} columns and ${y} rows`);
    cell.onfocus = cell.onpointerenter = () => highlight(x, y);
    cell.onclick = () => {
      const row = cells => `| ${cells.join(" | ")} |`;
      edit(`\n\n${[row(Array.from({length:x}, (_, i) => `Header ${i+1}`)), row(Array(x).fill("---")),
        ...Array.from({length:y-1}, () => row(Array(x).fill(" ")))].join("\n")}\n\n`);
      get("markdown-table").open = false;
    };
    grid.append(cell);
  }
  grid.onkeydown = event => {
    const delta = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -8, ArrowDown: 8 }[event.key];
    if (!delta) return;
    const index = Array.from(grid.children).indexOf(event.target);
    const next = grid.children[index + delta];
    if (!next) return;
    event.preventDefault();
    event.target.tabIndex = -1;
    next.tabIndex = 0;
    next.focus();
  };
  return { format };
}
