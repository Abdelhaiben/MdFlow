// A visual document projects editable text runs over immutable native source ranges.
const heading = /\\(part|chapter|section|subsection|subsubsection|paragraph)(\*)?\{/y;
const environment = /\\(begin|end)\{([A-Za-z][A-Za-z0-9*_-]*)\}/g;
const comment = /(^|[^\\])(?:\\\\)*%/;
const opaqueText = /[\\{}$%&#_^~\u0000-\u0008\u000b\u000c\u000e-\u001f]/;
const listNames = new Set(["itemize", "enumerate", "description"]);
const mathNames = new Set(["equation", "equation*", "align", "align*", "gather", "gather*"]);
const literalNames = new Set(["verbatim", "verbatim*", "lstlisting", "minted"]);
const escaped = /\\(?:textbackslash\{\}|textasciicircum\{\}|textasciitilde\{\}|[{}$%&#_])/g;
const labels = /^[\w:./+-]+(?:[ \t]*,[ \t]*[\w:./+-]+)*$/u;

function safeMath(value) {
  if (!value.trim() || value.length > 2000 ||
      /[^0-9\p{L}+\-*/=()[\]{}.,:!|^_' \t]/u.test(value.replace(/\\(?:frac|sqrt|sum|prod|int|lim|sin|cos|log|ln|left|right|bar|hat|vec|mathrm|mathbf|alpha|beta|gamma|delta|epsilon|theta|lambda|mu|pi|sigma|omega|cdot|times|leq|geq|neq|infty)(?![A-Za-z])/g, ""))) return false;
  let depth = 0;
  for (const char of value) {
    if (char === "{") depth++;
    if (char === "}" && --depth < 0) return false;
  }
  return depth === 0;
}

function quoted(text) {
  return text.replace(/[\\{}$%&#_^~]/g, char => ({
    "\\": "\\textbackslash{}", "^": "\\textasciicircum{}", "~": "\\textasciitilde{}",
  })[char] || "\\" + char);
}

function simpleText(text) {
  if (opaqueText.test(text.replace(escaped, ""))) return null;
  return text.replace(escaped, match => ({
    "\\textbackslash{}": "\\", "\\textasciicircum{}": "^", "\\textasciitilde{}": "~",
  })[match] || match[1]);
}

function group(text, start) {
  if (text[start] !== "{") return null;
  let depth = 1;
  for (let index = start + 1; index < text.length; index++) {
    if (text[index] === "\\") { index++; continue; }
    if (text[index] === "%") return null;
    if (text[index] === "{") depth++;
    if (text[index] === "}" && --depth === 0) return [start + 1, index];
  }
  return null;
}

function range(from, to, source, role = "text") {
  return { from, to, raw: source.slice(from, to), role };
}

function textRuns(source, from, to) {
  const text = source.slice(from, to);
  const pattern = /\\(textbf|textit|emph|cite|citep|citet|ref|eqref|label|footnote)\{([^{}%]*)\}|\$([^$\n]+)\$|\\\(([^$\n]*?)\\\)/g;
  const runs = [];
  let offset = 0;
  function add(first, last, role = "text", literal = false) {
    if (first === last) return true;
    const value = range(from + first, from + last, source, role);
    const display = literal ? value.raw : simpleText(value.raw);
    if (display === null) return false;
    const editable = literal ? role === "equation" ? safeMath(display) : role !== "footnote" && labels.test(display)
      : display.trim().length > 0;
    runs.push({ ...value, text: display, editable, nativeOnly: literal && !editable });
    return true;
  }
  for (const match of text.matchAll(pattern)) {
    if (!add(offset, match.index)) return null;
    const role = match[1] || "equation";
    const first = match.index + (match[1] ? match[1].length + 2 : match[4] === undefined ? 1 : 2);
    const last = match.index + match[0].length - (match[4] === undefined ? 1 : 2);
    if (!add(first, last, role, !["textbf", "textit", "emph"].includes(role))) return null;
    offset = match.index + match[0].length;
  }
  return add(offset, text.length) ? runs : null;
}

// Only closed, non-overlapping environments receive a mapping. Unknown ones stay opaque.
function environmentEnd(source, start, name) {
  if (literalNames.has(name)) {
    const end = source.indexOf("\\end{" + name + "}", start);
    return end < 0 ? null : { start: end, end: end + name.length + 6 };
  }
  const tokens = new RegExp(environment.source + "|\\\\verb\\*?(\\S)(?:(?!\\3)[^\\r\\n])*\\3|\\\\[\\\\%]|%[^\\r\\n]*", "g");
  tokens.lastIndex = start;
  const stack = [name];
  for (let match; (match = tokens.exec(source));) {
    if (match[1] === "begin") {
      if (literalNames.has(match[2])) {
        const literal = environmentEnd(source, tokens.lastIndex, match[2]);
        if (!literal) return null;
        tokens.lastIndex = literal.end;
      } else stack.push(match[2]);
    } else if (match[1] === "end") {
      if (match[2] !== stack.pop()) return null;
      if (!stack.length) return { start: match.index, end: tokens.lastIndex };
    }
  }
  return null;
}

export function latexBody(source) {
  const tokens = /\\begin\{document\}|\\[\\%]|%[^\r\n]*/g;
  const start = [...source.matchAll(tokens)].find(match => match[0] === "\\begin{document}");
  if (!start) return null;
  const from = start.index + start[0].length;
  const end = environmentEnd(source, from, "document");
  return end && /^\s*(?:%[^\r\n]*\s*)*$/.test(source.slice(end.end)) ? { from, to: end.start } : null;
}

function container(source, name, from, to) {
  const text = source.slice(from, to);
  if (mathNames.has(name)) {
    const raw = text.trim();
    const start = from + text.indexOf(raw);
    return { kind: "equation", runs: [{ ...range(start, start + raw.length, source, "equation"),
      text: raw, editable: safeMath(raw), nativeOnly: !safeMath(raw) }] };
  }
  if (listNames.has(name)) {
    const items = [...text.matchAll(/\\item(?:\[([^\]{}\\%\n]*)\])?(?=\s|$)/g)];
    if (!items.length || text.slice(0, items[0].index).trim()) return null;
    const rows = items.map((item, index) => {
      const label = item[1] ? [{ text: item[1], role: "label" }] : [];
      const runs = textRuns(source, from + item.index + item[0].length, from + (items[index + 1]?.index ?? text.length));
      return runs && [...label, ...runs];
    });
    return rows.every(Boolean) ? { kind: "list", ordered: name === "enumerate", rows } : null;
  }
  if (/^(?:figure|table)\*?$/.test(name)) {
    const intro = /^\s*(?:\[[htbpH!]+\])?\s*(?:\\centering\s*)?/.exec(text)[0].length;
    const caption = /\\caption\{/g;
    const match = caption.exec(text);
    const bounds = match && group(text, caption.lastIndex - 1);
    if (match && !bounds) return null;
    const runs = bounds ? textRuns(source, from + bounds[0], from + bounds[1]) : [];
    if (!runs) return null;
    const remaining = text.slice(intro, match?.index ?? text.length) + (bounds ? text.slice(bounds[1] + 1) : "");
    const safe = remaining.replace(/\\label\{[^{}\n]*\}/g, "").trim();
    const image = /^\\includegraphics\*?(?:\[[\w.=\s\\,%!-]*\])?\{([^{}%\\\n]+)\}$/.exec(safe);
    if (name.startsWith("figure") && image) return { kind: "figure", path: image[1], runs };
    if (name.startsWith("table")) {
      const inner = /\\begin\{tabular\}/.exec(remaining);
      if (!inner) return null;
      const actual = /\\begin\{tabular\}/.exec(text);
      if (!actual) return null;
      const native = container(source, "tabular", from + actual.index + actual[0].length, from + text.indexOf("\\end{tabular}"));
      const padding = /^\s*(?:\\label\{[\w:./+-]+\}\s*)?$/;
      if (!native || !padding.test(remaining.slice(0, inner.index)) ||
          !padding.test(remaining.slice(remaining.indexOf("\\end{tabular}") + 13))) return null;
      return { ...native, runs };
    }
    return null;
  }
  if (name === "tabular") {
    const columns = /^\s*\{[lcr|]+\}/.exec(text);
    if (!columns) return null;
    const cells = [];
    let offset = columns[0].length;
    for (const row of text.slice(offset).split(/\\\\/)) {
      if (!row.trim()) { offset += row.length + 2; continue; }
      const start = offset;
      const rule = /^\s*(?:\\(?:hline|toprule|midrule|bottomrule)\s*)*/.exec(row)[0].length;
      let cellOffset = start + rule;
      const mapped = row.slice(rule).split("&").map(cell => {
        const runs = textRuns(source, from + cellOffset, from + cellOffset + cell.length);
        cellOffset += cell.length + 1;
        return runs;
      });
      if (mapped.some(cell => !cell)) return null;
      if (row.slice(rule).trim()) cells.push(mapped);
      offset += row.length + 2;
    }
    return cells.length ? { kind: "table", cells } : null;
  }
  return null;
}

export function latexVisualDocument(file, isMain = false) {
  const source = file.data;
  const body = latexBody(source);
  const blocks = [];
  const opaque = (from, to, label) => add(from, to, { kind: "opaque", label });
  function add(from, to, node) {
    blocks.push({ ...node, id: file.id + ":" + from, from, to });
  }
  if (!body && (isMain || /\\(?:documentclass|begin\{document\})\b/.test(source))) {
    opaque(0, source.length, "Document boundaries could not be verified");
    return { version: 1, file: file.id, path: file.path, source, blocks };
  }
  const limit = body?.to ?? source.length;
  let offset = body?.from ?? 0;
  if (body && source.slice(0, offset).trim()) opaque(0, offset, "Preamble and packages");
  while (offset < limit) {
    const space = /^\s*/.exec(source.slice(offset, limit))[0].length;
    offset += space;
    if (offset >= limit) break;
    const tail = source.slice(offset, limit);
    heading.lastIndex = offset;
    const head = heading.exec(source);
    const begin = /^\\begin\{([A-Za-z][A-Za-z0-9*_-]*)\}/.exec(tail);
    if (begin) {
      const end = environmentEnd(source, offset + begin[0].length, begin[1]);
      const to = end?.end <= limit ? end.end : limit;
      const node = end?.end <= limit ? container(source, begin[1], offset + begin[0].length, end.start) : null;
      if (node) add(offset, to, node);
      else opaque(offset, to, begin[1]);
      offset = to;
    } else if (head) {
      const bounds = group(source, heading.lastIndex - 1);
      const runs = bounds && bounds[1] < limit && textRuns(source, ...bounds);
      const to = runs ? bounds[1] + 1 : offset + (/^\S[^\r\n]*/.exec(tail)?.[0].length ?? 1);
      if (runs) add(offset, to, { kind: "heading", level: ["part", "chapter", "section", "subsection", "subsubsection", "paragraph"].indexOf(head[1]), runs });
      else opaque(offset, to, "Section syntax");
      offset = to;
    } else {
      const stop = /\r?\n(?=\s*\r?\n|\s*\\(?:begin|end|chapter|section|subsection|subsubsection|paragraph|part)\b)/.exec(tail);
      const text = tail.slice(0, stop?.index ?? tail.length);
      const to = offset + text.length;
      const math = /^(?:\\\[([\s\S]*?)\\\]|\$\$([\s\S]*?)\$\$)\s*$/.exec(text);
      const runs = !comment.test(text) && textRuns(source, offset, to);
      if (math) {
        const raw = (math[1] ?? math[2]).trim();
        const from = offset + text.indexOf(raw, 2);
        add(offset, to, { kind: "equation", runs: [{ ...range(from, from + raw.length, source, "equation"),
          text: raw, editable: safeMath(raw), nativeOnly: !safeMath(raw) }] });
      }
      else if (runs) add(offset, to, { kind: "paragraph", runs });
      else opaque(offset, to, "Source-only command or syntax");
      offset = Math.max(to, offset + 1);
    }
  }
  return { version: 1, file: file.id, path: file.path, source, blocks };
}

export function latexVisualChange(model, file, run, value) {
  if (!file || model.file !== file.id || model.path !== file.path || model.source !== file.data ||
      file.data.slice(run.from, run.to) !== run.raw) throw new Error("The LaTeX source changed. Reopen the Visual edit.");
  if (!run.editable || /[\r\n\u0000-\u001f]/.test(value)) throw new Error("Use Source to edit commands or add line breaks.");
  if (run.role === "equation") {
    if (!safeMath(value)) throw new Error("Use Source for multiline equations or unsupported commands.");
    return { from: run.from, to: run.to, insert: value };
  }
  if (["cite", "citet", "citep", "ref", "eqref", "label"].includes(run.role)) {
    if (!labels.test(value)) throw new Error("Use a valid citation key or label.");
    return { from: run.from, to: run.to, insert: value };
  }
  return { from: run.from, to: run.to, insert: quoted(value) };
}

export function replaceLatexBody(target, source) {
  const targetBody = latexBody(target), sourceBody = latexBody(source);
  if (!targetBody || !sourceBody) throw new Error("The document body could not be verified.");
  return target.slice(0, targetBody.from) + source.slice(sourceBody.from, sourceBody.to) + target.slice(targetBody.to);
}
