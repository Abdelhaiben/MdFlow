import { Extension, Mark, Node } from "@tiptap/core";
import { Plugin } from "@tiptap/pm/state";

const tone = value => /^#[0-9a-f]{6}$/i.test(value || "") ? value : null;
const family = value => typeof value === "string" && /^[\p{L}\p{N} ._()-]{1,80}$/u.test(value) ? value : null;
const dimension = (value, min, max) => Number.isFinite(value) && value >= min && value <= max;
function equal(a, b) {
  if (a === b) return true;
  if (!a || !b || typeof a !== "object" || typeof b !== "object" || Array.isArray(a) !== Array.isArray(b)) return false;
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every(key => Object.hasOwn(b, key) && equal(a[key], b[key]));
}
const textblock = node => node?.type === "paragraph" || node?.type === "heading";
const ordinary = node => textblock(node) && !node.attrs?.nativeLock;
const flowParagraph = node => ordinary(node) && !node.attrs?.nativeAnchored;
const mark = (name, attrs) => ({ type: name, ...(attrs ? { attrs } : {}) });
const toggles = ["bold", "italic", "underline", "strike"];
const alignments = ["left", "right", "center", "justify"];

function marksFor(style, origin, run) {
  const result = [];
  for (const name of toggles) if (style[name]) result.push(mark(name));
  if (style.vertical === "superscript") result.push(mark("superscript"));
  if (style.vertical === "subscript") result.push(mark("subscript"));
  if (style.color || style.shade) result.push(mark("wordInk", { color: style.color || null, fill: style.shade || null }));
  result.push(mark("wordRun", { origin, run, font: family(style.font), size: style.size ?? null }));
  return result;
}

export const wordRun = Mark.create({
  name: "wordRun",
  addAttributes() {
    return { origin: { default: null, rendered: false }, run: { default: null, rendered: false },
      font: { default: null, parseHTML: node => family(node.dataset.wordFont) },
      size: { default: null, parseHTML: node => Number(node.dataset.wordSize) || null } };
  },
  parseHTML() { return [{ tag: "span[data-word-font],span[data-word-size]" }]; },
  renderHTML({ mark: item }) {
    const font = family(item.attrs.font), size = dimension(item.attrs.size, 1, 200) ? item.attrs.size : null;
    const style = (font ? 'font-family:"' + font + '",serif;' : "") + (size ? "font-size:" + size + "pt;" : "");
    return ["span", { ...(font ? { "data-word-font": font } : {}), ...(size ? { "data-word-size": size } : {}), style }, 0];
  },
});

const preserved = inline => Node.create({
  name: inline ? "nativeWordInline" : "nativeWordBlock",
  inline, group: inline ? "inline" : "block", atom: true, selectable: true,
  addAttributes() { return { label: { default: "Protected Word content", rendered: false }, key: { default: null, rendered: false } }; },
  renderHTML({ node }) { return [inline ? "span" : "div", { class: "native-word-protected", contenteditable: "false",
    title: "Preserved in the Word document. See Page View." }, node.attrs.label]; },
});

const nativeAttributes = Extension.create({
  name: "nativeWordAttributes",
  addGlobalAttributes() {
    return [{
      types: ["paragraph", "heading"],
      attributes: { nativeId: { default: null, rendered: false }, nativeAnchored: { default: false, rendered: false },
      nativeLock: { default: null,
        renderHTML: attrs => attrs.nativeLock ? { contenteditable: "false", title: "Protected Word paragraph" } : {} },
      nativeLook: { default: null, renderHTML: ({ nativeLook: p, align, spacing, indent }) => {
        if (!p) return {};
        const css = [];
        for (const [key, property] of [["before", "margin-top"], ["after", "margin-bottom"], ["left", "margin-left"],
          ["right", "margin-right"], ["first", "text-indent"]]) {
          if (dimension(p[key], -600, 4000) && (key !== "left" || !indent)) css.push(property + ":" + p[key] + "pt");
        }
        if (!spacing && dimension(p.line, .5, 10)) css.push("line-height:" + p.line);
        if (!spacing && dimension(p.linePt, 1, 300)) css.push("line-height:" + p.linePt + "pt");
        if (alignments.includes(align || p.align)) css.push("text-align:" + (align || p.align));
        return { style: css.join(";"), "data-word-native-paragraph": "", ...(p.label ? { "data-word-number": p.label } : {}) };
      } } },
    }, {
      types: ["table", "tableRow", "tableCell", "tableHeader", "localImage"],
      attributes: { nativeKey: { default: null, rendered: false },
        nativeTable: { default: null, rendered: false }, nativeRow: { default: null, rendered: false },
        nativeColumn: { default: null, rendered: false },
        nativeOrigin: { default: null, rendered: false }, nativeRun: { default: null, rendered: false },
        nativeImageWidth: { default: null, rendered: false },
        nativeLook: { default: null, renderHTML: ({ nativeLook: look }) => {
          if (!look) return {};
          const css = [];
          if (dimension(look.width, 1, 4000)) css.push("width:" + look.width + "pt");
          if (dimension(look.height, 1, 4000)) css.push("height:" + look.height + "pt");
          if (tone(look.shade)) css.push("background-color:" + look.shade);
          if (["top", "center", "bottom"].includes(look.vertical)) css.push("vertical-align:" + (look.vertical === "center" ? "middle" : look.vertical));
          for (const side of ["top", "right", "bottom", "left"]) {
            if (dimension(look.margins?.[side], 0, 300)) css.push("padding-" + side + ":" + look.margins[side] + "pt");
            const edge = look.borders?.[side];
            if (edge && ["solid", "double", "dashed", "dotted", "none"].includes(edge.style) &&
              tone(edge.color) && dimension(edge.size, 0, 12)) css.push("border-" + side + ":" + edge.size + "pt " + edge.style + " " + edge.color);
          }
          return { style: css.join(";") };
        } },
      },
    }];
  },
});

export function nativeWordExtensions(validate) {
  return [wordRun, nativeAttributes, preserved(true), preserved(false), Extension.create({
    name: "nativeWordProtection",
    addProseMirrorPlugins() {
      return [new Plugin({ filterTransaction: tr => !tr.docChanged || validate(tr.doc.toJSON()) })];
    },
  })];
}

export function projectWord(model) {
  const styles = new Map();
  let serial = 0;
  function block(item) {
    const key = ++serial;
    if (item.kind === "table") {
      return { type: "table", attrs: { nativeKey: key, nativeTable: item.index, nativeLook: { ...item.style, borders: item.borders } },
        content: item.rows.map((row, rowIndex) => {
          let col = 0;
          return { type: "tableRow", attrs: { nativeKey: ++serial, nativeRow: rowIndex, nativeLook: { height: row.height } },
            content: row.cells.map((cell, columnIndex) => {
              const widths = item.columns.slice(col, col + cell.span).map(value => Math.round((value || 0) * 4 / 3));
              col += cell.span;
              return { type: row.header ? "tableHeader" : "tableCell",
                attrs: { nativeKey: ++serial, nativeRow: rowIndex, nativeColumn: columnIndex, colspan: cell.span, rowspan: cell.rowspan,
                  colwidth: widths.length === cell.span && widths.every(Boolean) ? widths : null,
                  nativeLook: { ...cell.style, borders: cell.borders, margins: { ...item.margins, ...cell.margins } } },
                content: cell.blocks.length ? cell.blocks.map(block) : [{ type: "paragraph", attrs: { nativeLock: ++serial } }] };
            }) };
        }) };
    }
    if (item.kind !== "paragraph") return { type: "nativeWordBlock", attrs: { key, label: "Protected Word content" } };
    const content = [];
    for (const run of item.runs) {
      if (Number.isInteger(run.run)) styles.set(item.index + "/" + run.run, run.style);
      if (run.kind === "text" && run.text) content.push({ type: "text", text: run.text, marks: marksFor(run.style, item.index, run.run) });
      if (run.kind === "image" && model.assets[run.asset]) {
        content.push({ type: "localImage", attrs: { src: model.assets[run.asset], alt: run.alt,
          nativeKey: ++serial, nativeOrigin: item.index, nativeRun: run.run ?? null,
          nativeLook: { width: run.width, height: run.height } } });
      }
      if (run.kind === "break") content.push({ type: "nativeWordInline", attrs: { key: ++serial, label: run.page ? "Page break" : "Line break" } });
      if (run.kind === "opaque") content.push({ type: "nativeWordInline", attrs: { key: ++serial, label: run.label } });
    }
    const level = Number.isInteger(item.style.level) ? Math.min(6, item.style.level + 1) : null;
    const nativeLook = { ...item.style, label: item.label };
    return { type: level ? "heading" : "paragraph",
      attrs: { ...(level ? { level } : {}), align: item.style.align ?? null,
        nativeId: item.index ?? null, nativeAnchored: item.anchored, nativeLook, nativeLock: !item.editable ||
          content.some(node => node.type !== "text" && !(node.type === "localImage" && Number.isInteger(node.attrs.nativeRun))) ? key : null },
      content };
  }
  const content = model.sections.flatMap(section => section.blocks.map(block));
  return { doc: { type: "doc", content }, styles };
}

function partition(blocks) {
  const groups = [[]], fixed = [];
  for (const node of blocks) {
    if (flowParagraph(node)) groups.at(-1).push(node);
    else { fixed.push(node); groups.push([]); }
  }
  return { groups, fixed };
}

export function nativeWordBatch(base, updated, styles, fingerprint) {
  const groups = [], edits = [], tables = [];
  const reject = () => { throw new Error("This edit crosses protected Word content or changes a table or picture layout. Select editable text and try again."); };
  function paragraph(node, initial, id) {
    const properties = {};
    for (const key of ["align", "spacing", "indent"]) {
      const value = node.attrs?.[key];
      if (value && value !== initial?.attrs?.[key]) properties[key] = value;
    }
    if (node.type !== (initial?.type || "paragraph") || node.attrs?.level !== initial?.attrs?.level && node.type === "heading")
      properties.heading = node.type === "heading" ? node.attrs.level : 0;
    return { id, properties, runs: (node.content || []).map(run => {
      if (run.type === "localImage") {
        const { nativeOrigin, nativeRun, nativeImageWidth, src, alt } = run.attrs;
        const original = (initial?.content || []).find(item => item.type === "localImage" &&
          nativeOrigin === item.attrs.nativeOrigin && nativeRun === item.attrs.nativeRun);
        return { kind: "image", origin: original ? nativeOrigin : null, run: original ? nativeRun : null,
          image: original?.attrs.src === src ? null : src, width: nativeImageWidth, alt };
      }
      if (run.type !== "text" || /[\x00-\x1f]/.test(run.text)) return reject();
      const marks = Object.fromEntries((run.marks || []).map(item => [item.type, item.attrs || true]));
      if (Object.keys(marks).some(name => ![...toggles, "wordRun", "wordInk", "superscript", "subscript", "highlight"].includes(name))) reject();
      const source = marks.wordRun || {};
      const original = styles.get(source.origin + "/" + source.run) || {};
      const format = {};
      for (const name of toggles) if (Boolean(marks[name]) !== Boolean(original[name])) format[name] = Boolean(marks[name]);
      for (const [name, val] of [["font", source.font], ["size", source.size], ["color", marks.wordInk?.color],
        ["shade", marks.wordInk?.fill || (marks.highlight ? "#FFFF00" : null)]]) {
        if (val && val !== original[name]) format[name] = val;
      }
      const vertical = marks.superscript ? "superscript" : marks.subscript ? "subscript" : "baseline";
      if (vertical !== (original.vertical || "baseline")) format.vertical = vertical;
      return { text: run.text, origin: source.origin ?? null, run: source.run ?? null, format };
    }) };
  }
  function simpleTable(before, after) {
    if (![before, after].every(table => table.content.length > 0 && table.content.every(row =>
      row.content.length > 0 && row.content.length === table.content[0].content.length && row.content.every(cell =>
        cell.attrs.colspan === 1 && cell.attrs.rowspan === 1 && cell.content.every(flowParagraph))))) reject();
    const rows = after.content.map(row => ({ index: row.attrs.nativeRow, cells: row.content.map(cell => {
      const { nativeRow, nativeColumn, colwidth } = cell.attrs;
      const source = before.content[nativeRow]?.content[nativeColumn];
      const input = new Map((source?.content || []).map(p => [p.attrs.nativeId, p]));
      return { row: nativeRow, column: nativeColumn, header: cell.type === "tableHeader", width: colwidth?.[0] || null,
        paragraphs: cell.content.map(p => {
          const id = p.attrs.nativeId, original = input.get(id);
          if (id !== null && !original) return reject();
          return original && equal(p, original) ? { id, keep: true } : paragraph(p, original, id);
        }) };
    }) }));
    tables.push({ index: before.attrs.nativeTable, rows });
  }

  function matched(before, after) {
    if (equal(before, after)) return;
    if (ordinary(before) && ordinary(after) && before.attrs.nativeId === after.attrs.nativeId) {
      const edit = paragraph(after, before, before.attrs.nativeId);
      if (edit.runs.some(run => run.run !== null && run.origin !== edit.id)) reject();
      edits.push(edit);
      return;
    }
    if (before?.type === "table" && after?.type === "table" && before.attrs.nativeKey === after.attrs.nativeKey) {
      const structure = table => table.content.map(row => [row.attrs, row.content.map(cell => [cell.type, cell.attrs,
        cell.content.map(p => p.attrs?.nativeId ?? null)])]);
      if (!equal(structure(before), structure(after))) { simpleTable(before, after); return; }
    }
    if (!before || !after || !["table", "tableRow", "tableCell", "tableHeader"].includes(before.type) ||
      before.type !== after.type || !equal(before.attrs, after.attrs) || before.content.length !== after.content.length) reject();
    before.content.forEach((node, index) => matched(node, after.content[index]));
  }
  const before = partition(base.content || []), after = partition(updated.content || []);
  if (before.fixed.length !== after.fixed.length) reject();
  before.fixed.forEach((node, index) => matched(node, after.fixed[index]));
  before.groups.forEach((items, i) => {
    const next = after.groups[i];
    if (equal(items, next)) return;
    const indexed = new Map(items.map(node => [node.attrs.nativeId, node]));
    const mapped = next.map(node => node.attrs?.nativeId ?? null);
    if (!items.length || mapped.some(id => id !== null && !indexed.has(id))) reject();
    const ids = [...indexed.keys()];
    if (equal(ids, mapped) && next.every(node => (node.content || []).every(run =>
      (run.marks || []).every(mark => mark.type !== "wordRun" || mark.attrs.run == null || mark.attrs.origin === node.attrs.nativeId)))) {
      items.forEach((node, index) => matched(node, next[index]));
      return;
    }
    groups.push({ ids, paragraphs: next.map((node, index) => {
      const id = mapped[index], initial = indexed.get(id);
      if (equal(initial, node)) return { id, keep: true };
      const change = paragraph(node, initial, id);
      if (change.runs.some(run => run.run !== null && !indexed.has(run.origin))) reject();
      return change;
    }) });
  });
  return { fingerprint, edits, groups, tables };
}
