import { latexVisualChange, latexVisualDocument } from "./latex-visual-model.js";

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}

export function setupLatexVisual(mount, { read, goToSource, apply, report }) {
  let rendered;

  function editorFor(control, model, run) {
    const form = element("form", "latex-visual-form");
    const input = element("input");
    input.type = "text";
    input.value = run.text.replace(/\s*\r?\n\s*/g, " ");
    input.setAttribute("aria-label", "Edit LaTeX text");
    const done = element("button", "button button-primary", "Apply");
    done.type = "submit";
    const cancel = element("button", "button button-quiet", "Cancel");
    cancel.type = "button";
    form.append(input, done, cancel);
    control.replaceWith(form);
    input.focus();
    cancel.onclick = () => { form.replaceWith(control); control.focus(); };
    form.onkeydown = event => {
      if (event.key === "Escape") { event.preventDefault(); cancel.click(); }
      if (event.key === "Enter" && event.target === input && !event.isComposing) {
        event.preventDefault();
        form.requestSubmit(done);
      }
    };
    form.onsubmit = event => {
      event.preventDefault();
      try {
        apply(latexVisualChange(model, read()?.file, run, input.value));
        render();
        const next = mount.querySelector('[data-run="' + run.from + '"]');
        (next || mount).focus({ preventScroll: true });
      } catch (error) { report(error.message, true); }
    };
  }

  function appendRuns(target, model, runs = []) {
    for (const run of runs) {
      const tag = { textbf: "strong", textit: "em", emph: "em", equation: "code", label: "code", ref: "code", footnote: "small",
        eqref: "code", cite: "cite", citet: "cite", citep: "cite" }[run.role] || "span";
      const node = element(tag, "", run.text);
      if (run.editable) {
        const button = element("button", "latex-visual-run");
        button.type = "button";
        button.dataset.run = run.from;
        button.title = "Edit this text";
        button.setAttribute("aria-label", "Edit " + run.text.trim().slice(0, 95));
        button.append(node);
        button.onclick = () => editorFor(button, model, run);
        target.append(button);
      } else target.append(node);
    }
  }

  function render() {
    const input = read();
    const file = input?.file;
    if (rendered?.file.id === file?.id && rendered?.file.path === file?.path && rendered?.file.data === file?.data &&
        rendered?.tree === input?.tree) return;
    rendered = input;
    mount.replaceChildren();
    if (!file || !/\.(?:tex|ltx)$/i.test(file.path)) {
      mount.append(element("p", "settings-help", "Open a .tex source file to use Visual mode."));
      return;
    }
    if (/\r(?!\n)/.test(file.data) || file.data.includes("\r\n") && /(^|[^\r])\n/.test(file.data)) {
      mount.append(element("p", "settings-help", "This file uses mixed line endings. Open Source to edit it."));
      return;
    }
    const model = latexVisualDocument(file, input.tree.main === file.id);
    mount.append(element("p", "settings-help", "Select text to edit it. Open Source for commands, equations and project structure."));
    for (const block of model.blocks) {
      if (block.kind === "opaque") {
        const button = element("button", "button button-outline latex-visual-opaque", "Source · " + block.label);
        button.type = "button";
        button.onclick = () => goToSource(block.from);
        mount.append(button);
        continue;
      }
      if (block.kind === "heading" || block.kind === "paragraph" || block.kind === "equation") {
        const tag = block.kind === "heading" ? "h" + Math.max(1, block.level) : "p";
        const paragraph = element(tag, "latex-visual-" + block.kind);
        appendRuns(paragraph, model, block.runs);
        if (block.kind === "equation") {
          const edit = element("button", "button button-quiet", "Edit in Source");
          edit.type = "button";
          edit.onclick = () => goToSource(block.from);
          paragraph.append(edit);
        }
        mount.append(paragraph);
      }
      if (block.kind === "list") {
        const list = element(block.ordered ? "ol" : "ul");
        for (const row of block.rows) {
          const item = element("li");
          appendRuns(item, model, row);
          list.append(item);
        }
        mount.append(list);
      }
      if (block.kind === "table") {
        const table = element("table");
        if (block.runs?.length) appendRuns(table.createCaption(), model, block.runs);
        for (const row of block.cells) {
          const tr = table.insertRow();
          for (const cell of row) appendRuns(tr.insertCell(), model, cell);
        }
        mount.append(table);
      }
      if (block.kind === "figure") {
        const figure = element("figure");
        const base = file.path.includes("/") ? file.path.slice(0, file.path.lastIndexOf("/") + 1) : "";
        const image = input.tree.files.find(item => [base + block.path, block.path].some(path => item.path === path ||
          item.path.replace(/\.(?:png|jpe?g)$/i, "") === path) && /\.(?:png|jpe?g)$/i.test(item.path));
        if (image) {
          const preview = element("img");
          preview.alt = block.runs.map(run => run.text).join("").trim() || block.path;
          preview.src = "data:image/" + (/\.png$/i.test(image.path) ? "png" : "jpeg") + ";base64," + image.data;
          figure.append(preview);
        } else figure.append(element("p", "settings-help", block.path));
        const caption = element("figcaption");
        appendRuns(caption, model, block.runs);
        figure.append(caption);
        mount.append(figure);
      }
    }
  }

  return { render, clear() { rendered = null; mount.replaceChildren(); } };
}
