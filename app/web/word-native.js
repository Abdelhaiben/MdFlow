import { mountNativeWordRun } from "./word-editor.js";

const get = id => document.getElementById(id);
const element = (tag, name) => Object.assign(document.createElement(tag), name ? { className: name } : {});
const isColor = value => typeof value === "string" && /^#[a-f0-9]{6}$/i.test(value);
const alignments = ["left", "center", "right", "justify"];
const sides = ["top", "right", "bottom", "left"];

function points(node, key, value, min = 0, max = 4000) {
  if (Number.isFinite(value) && value >= min && value <= max) node.style[key] = value + "pt";
}

function spacing(node, values) {
  for (const side of sides) points(node, "padding-" + side, values[side]);
}

function color(node, key, value) { if (isColor(value)) node.style[key] = value; }

function runStyle(node, style) {
  if (typeof style.font === "string" && /^[\p{L}\p{N} ._()-]{1,80}$/u.test(style.font))
    node.style.fontFamily = '"' + style.font + '", serif';
  points(node, "fontSize", style.size, 1, 200);
  color(node, "color", style.color);
  color(node, "backgroundColor", style.shade);
  if (style.bold) node.style.fontWeight = "bold";
  if (style.italic) node.style.fontStyle = "italic";
  node.style.textDecorationLine = [style.underline && "underline", style.strike && "line-through"].filter(Boolean).join(" ");
  if (["superscript", "subscript"].includes(style.vertical)) node.style.verticalAlign = style.vertical === "superscript" ? "super" : "sub";
}

function border(node, edge, data) {
  if (!data || !["solid", "dotted", "dashed", "double", "none"].includes(data.style) || !isColor(data.color)) return;
  node.style.setProperty("border-" + edge + "-style", data.style);
  node.style.setProperty("border-" + edge + "-color", data.color);
  points(node, "border-" + edge + "-width", data.size, 0, 12);
}

export function setupNativeWord({ inspect, apply, undo, styleNonce }) {
  const view = get("word-native-edit"), pages = get("word-native-pages"), status = get("word-native-status");
  const dialog = get("word-native-dialog"), close = get("word-native-cancel"), save = get("word-native-save");
  const error = get("word-native-error"), input = get("word-native-text");
  const fields = Object.fromEntries(["bold", "italic", "underline", "strike", "font", "size", "align", "color"]
    .map(key => [key, get("word-native-" + key)]));
  let activeFile, sequence = 0, selection, runEditor, applying = false;

  function open(trigger, model, paragraph, run) {
    selection = { trigger, file: activeFile, fingerprint: model.fingerprint, paragraph: paragraph.index, run: run.run, expected: run.text };
    for (const [key, field] of Object.entries(fields)) {
      const value = key === "align" ? paragraph.style.align : run.style[key];
      if (field.type === "checkbox") field.checked = value === true;
      else field.value = value ?? "";
    }
    selection.format = readFormat();
    error.textContent = "";
    runEditor?.destroy();
    runEditor = mountNativeWordRun(input, run.text, styleNonce);
    dialog.showModal();
    runEditor.focus();
  }

  function readFormat() {
    return Object.fromEntries(Object.entries(fields).map(([key, field]) => [key,
      field.type === "checkbox" ? field.checked : field.type === "number" && field.value ? field.valueAsNumber : field.value.trim()]));
  }
  close.onclick = () => dialog.close();
  dialog.addEventListener("cancel", event => { if (applying) event.preventDefault(); });
  dialog.addEventListener("close", () => {
    runEditor?.destroy();
    runEditor = null;
    (selection?.trigger.isConnected ? selection.trigger : view).focus({ preventScroll: true });
    selection = null;
  });
  get("word-native-form").onsubmit = async event => {
    event.preventDefault();
    if (applying) return;
    applying = save.disabled = close.disabled = true;
    error.textContent = "Saving Word text…";
    try {
      const { file, fingerprint, paragraph, run, expected } = selection;
      const format = Object.fromEntries(Object.entries(readFormat()).filter(([key, value]) => value !== selection.format[key] && value !== ""));
      const text = runEditor.value();
      if (text !== expected || Object.keys(format).length) await apply(file, { fingerprint, paragraph, run, expected, text, format });
      dialog.close();
    } catch (problem) {
      error.textContent = problem.message;
    } finally { applying = save.disabled = close.disabled = false; }
  };
  const undoButton = get("word-native-undo");
  undoButton.onclick = async () => {
    undoButton.disabled = true;
    try { await undo(); }
    catch (problem) { status.textContent = problem.message; }
    finally { undoButton.disabled = false; }
  };

  function renderBlock(block, model, tableMargins = {}) {
    if (block.kind === "table") {
      const table = element("table", "word-native-table"), columns = element("colgroup");
      const { style, borders, margins, rows } = block;
      points(table, "width", style.width);
      if (!style.width && Number.isFinite(style.percent)) table.style.width = style.percent + "%";
      if (style.align === "center" || style.align === "right") table.style.marginLeft = "auto";
      if (style.align === "center") table.style.marginRight = "auto";
      if (!style.align || style.align === "left") points(table, "marginLeft", style.indent, -600);
      color(table, "backgroundColor", style.shade);
      for (const side of sides) border(table, side, borders[side]);
      for (const width of block.columns) {
        const col = element("col");
        points(col, "width", width);
        columns.append(col);
      }
      table.append(columns);
      const tbody = element("tbody");
      for (const row of rows) {
        const tr = element("tr");
        points(tr, "height", row.height);
        for (const cell of row.cells) {
          const td = element(row.header ? "th" : "td");
          td.colSpan = cell.span;
          td.rowSpan = cell.rowspan;
          points(td, "width", cell.style.width);
          td.style.verticalAlign = cell.style.vertical === "center" ? "middle" : cell.style.vertical === "bottom" ? "bottom" : "top";
          color(td, "backgroundColor", cell.style.shade);
          spacing(td, { ...tableMargins, ...margins, ...cell.margins });
          for (const side of sides) border(td, side, cell.borders[side] || borders[["top", "bottom"].includes(side) ? "insideH" : "insideV"]);
          td.append(...cell.blocks.map(item => renderBlock(item, model, margins)));
          tr.append(td);
        }
        tbody.append(tr);
      }
      table.append(tbody);
      return table;
    }
    if (block.kind !== "paragraph") {
      const unsupported = element("p", "word-native-opaque");
      unsupported.textContent = "Word content · see Page View";
      return unsupported;
    }
    const style = block.style;
    const p = element(Number.isInteger(style.level) ? "h" + Math.min(6, style.level + 1) : "p", "word-native-paragraph");
    if (alignments.includes(style.align)) p.style.textAlign = style.align;
    for (const [key, css] of [["before", "marginTop"], ["after", "marginBottom"], ["left", "marginLeft"],
      ["right", "marginRight"], ["first", "textIndent"]]) points(p, css, style[key], -600);
    if (Number.isFinite(style.line)) p.style.lineHeight = String(style.line);
    else points(p, "lineHeight", style.linePt);
    if (style.keepNext) p.style.breakAfter = "avoid";
    if (style.keepLines) p.style.breakInside = "avoid";
    if (block.label) {
      const label = element("span", "word-native-run");
      label.textContent = block.label + (block.label.endsWith(" ") ? "" : " ");
      runStyle(label, block.labelStyle);
      p.append(label);
    }
    for (const run of block.runs) {
      if (run.kind === "text") {
        const editable = Number.isInteger(run.run);
        const span = element("span", "word-native-run");
        span.textContent = run.text;
        if (editable) {
          span.tabIndex = 0;
          span.setAttribute("role", "button");
          span.setAttribute("aria-label", "Edit text: " + (run.text.trim().slice(0, 100) || "empty run"));
          span.onclick = () => open(span, model, block, run);
          span.onkeydown = event => {
            if (event.key === "Enter" || event.key === " ") { event.preventDefault(); span.click(); }
          };
        }
        runStyle(span, run.style);
        p.append(span);
      } else if (run.kind === "image") {
        const uri = model.assets[run.asset];
        if (!/^data:image\/(?:png|jpeg);base64,[A-Za-z0-9+/=]+$/.test(uri || "")) continue;
        const image = element("img");
        image.alt = run.alt;
        image.src = uri;
        points(image, "width", run.width);
        points(image, "height", run.height);
        if (run.wrap) image.style.float = run.wrap === "right" ? "right" : "left";
        p.append(image);
      } else if (run.kind === "break") {
        p.append(element("br"));
      } else {
        const opaque = element("span", "word-native-opaque");
        opaque.textContent = run.label;
        opaque.title = "Preserved Word content. See Page View.";
        p.append(opaque);
      }
    }
    if (!p.childElementCount) p.append(element("br"));
    return p;
  }

  function render(model) {
    const fragment = document.createDocumentFragment();
    for (const section of model.sections) {
      let paper, body, footer;
      function sheet() {
        paper = element("section", "word-native-sheet");
        paper.dataset.width = section.width;
        points(paper, "width", section.width);
        points(paper, "minHeight", section.height);
        spacing(paper, section.margins);
        const header = element("header", "word-native-story");
        header.append(...(section.header || []).map(block => renderBlock(block, model)));
        body = element("div", "word-native-body");
        footer = element("footer", "word-native-story");
        footer.append(...(section.footer || []).map(block => renderBlock(block, model)));
        paper.append(header, body, footer);
        fragment.append(paper);
      }
      sheet();
      for (const block of section.blocks) {
        if (block.style?.breakBefore && body.childElementCount) sheet();
        if (block.kind !== "paragraph" || !block.runs.some(run => run.page)) {
          body.append(renderBlock(block, model));
          continue;
        }
        let runs = [];
        let label = block.label;
        for (const run of block.runs) {
          if (run.kind === "break" && run.page) {
            if (runs.length) body.append(renderBlock({ ...block, label, runs }, model));
            sheet();
            runs = [];
            label = null;
          } else runs.push(run);
        }
        if (runs.length) body.append(renderBlock({ ...block, label, runs }, model));
      }
    }
    pages.replaceChildren(fragment);
    fitSheets();
  }

  function fitSheets() {
    const available = view.clientWidth - 28;
    if (available <= 0) return;
    for (const sheet of pages.children) {
      const points = Number(sheet.dataset.width);
      if (points >= 72 && points <= 4000) sheet.style.zoom = Math.min(1, available / (points * 4 / 3));
    }
  }
  new ResizeObserver(fitSheets).observe(view);

  async function show(file, canUndo = false) {
    view.hidden = !file;
    undoButton.hidden = !canUndo;
    if (activeFile === file) return;
    activeFile = file;
    const id = ++sequence;
    pages.replaceChildren();
    if (!file) return;
    status.textContent = "Reading original Word design…";
    try {
      const model = await inspect(file);
      if (sequence !== id) return;
      render(model);
      status.textContent = model.restriction || (pages.querySelector('[role="button"]') ? "Choose text to edit. Page View shows Word’s print layout."
        : "There is no safely mapped text to edit here. Page View shows Word’s print layout.");
    } catch (problem) {
      if (sequence === id) status.textContent = problem.message;
    }
  }
  return { show };
}
