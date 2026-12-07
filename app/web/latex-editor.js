import { autocompletion, snippetCompletion } from "@codemirror/autocomplete";
import { bracketMatching, foldGutter, foldKeymap, foldService, HighlightStyle, indentService, indentUnit, StreamLanguage, syntaxHighlighting } from "@codemirror/language";
import { openSearchPanel, search, searchKeymap } from "@codemirror/search";
import { EditorState, Prec } from "@codemirror/state";
import { EditorView, highlightActiveLine, highlightActiveLineGutter, keymap, lineNumbers } from "@codemirror/view";
import { tags } from "@lezer/highlight";
import { minimalSetup } from "codemirror";
import { latexKeys, texLine } from "./latex-model.js";

const language = StreamLanguage.define({
  token(stream) {
    if (stream.match(/%.*/)) return "comment";
    if (stream.match(/\\(?:[a-zA-Z@]+\*?|.)/)) return "keyword";
    if (stream.match(/@[a-zA-Z]+(?=\s*[({])/)) return "atom";
    if (stream.match(/[$&_^]/)) return "operator";
    if (stream.match(/[{}[\]()]/)) return "bracket";
    stream.next();
    return null;
  },
  languageData: { commentTokens: { line: "%" }, closeBrackets: { brackets: ["(", "[", "{"] } },
});
const colors = HighlightStyle.define([
  { tag: tags.keyword, color: "var(--syntax-accent)", fontWeight: "600" },
  { tag: [tags.atom, tags.operator], color: "var(--syntax-code)" },
  { tag: tags.bracket, color: "var(--syntax-link)" },
  { tag: tags.comment, color: "var(--muted)", fontStyle: "italic" },
]);
const commands = [
  "documentclass", "usepackage", "title", "author", "maketitle", "part", "chapter", "section", "subsection",
  "subsubsection", "begin", "end", "textbf", "emph", "label", "ref", "eqref", "cite", "caption", "input",
  "include", "includegraphics", "bibliography", "bibliographystyle", "frac", "sqrt", "sum", "int", "item",
];
const environments = ["document", "abstract", "align", "equation", "figure", "table", "tabular", "itemize", "enumerate", "quote", "verbatim"];
const snippets = [
  snippetCompletion("\\begin{equation}\n  ${formula}\n\\end{equation}", { label: "\\equation", detail: "Environment", type: "snippet" }),
  snippetCompletion("\\begin{figure}[ht]\n  \\centering\n  \\includegraphics[width=.8\\linewidth]{${file}}\n  \\caption{${caption}}\n  \\label{fig:${key}}\n\\end{figure}",
    { label: "\\figure", detail: "Figure with caption", type: "snippet" }),
  snippetCompletion("\\begin{itemize}\n  \\item ${text}\n\\end{itemize}", { label: "\\itemize", detail: "List", type: "snippet" }),
  snippetCompletion("@article{${key},\n  author = {${author}},\n  title = {${title}},\n  journal = {${journal}},\n  year = {${year}}\n}", { label: "@article", type: "snippet" }),
  snippetCompletion("@book{${key},\n  author = {${author}},\n  title = {${title}},\n  publisher = {${publisher}},\n  year = {${year}}\n}", { label: "@book", type: "snippet" }),
];
const opening = /^\s*\\begin\{([a-zA-Z*]+)\}(?:\[[^\]]*\])?\s*$/;
const closing = /^\s*\\end\{([a-zA-Z*]+)\}/;
const headings = /\\(part|chapter|section|subsection|subsubsection)\*?\s*[{[]/;
const headingOrder = ["part", "chapter", "section", "subsection", "subsubsection"];

function endOfEnvironment(doc, number, name) {
  let depth = 1;
  for (let index = number + 1; index <= doc.lines; index++) {
    const text = texLine(doc.line(index).text);
    if (opening.exec(text)?.[1] === name) depth++;
    if (closing.exec(text)?.[1] === name && --depth === 0) return index;
  }
  return 0;
}

function foldSource(state, from) {
  const line = state.doc.lineAt(from);
  const text = texLine(line.text);
  const environment = opening.exec(text);
  if (environment) {
    const end = endOfEnvironment(state.doc, line.number, environment[1]);
    return end > line.number + 1 ? { from: line.to, to: state.doc.line(end - 1).to } : null;
  }
  const heading = headings.exec(text);
  if (!heading) return null;
  const rank = headingOrder.indexOf(heading[1]);
  let end = line.number + 1;
  for (; end <= state.doc.lines; end++) {
    const next = texLine(state.doc.line(end).text);
    const match = headings.exec(next);
    if (closing.exec(next)?.[1] === "document" || match && headingOrder.indexOf(match[1]) <= rank) break;
  }
  return end > line.number + 1 ? { from: line.to, to: state.doc.line(end - 1).to } : null;
}

function complete(context, tree, path) {
  const line = context.state.doc.lineAt(context.pos);
  const before = texLine(line.text.slice(0, context.pos - line.from));
  if (before.length !== context.pos - line.from) return null;
  const argument = /\\([a-zA-Z]+)\*?(?:\[[^\]]*\])*\{([^{}]*)$/.exec(before);
  if (argument) {
    const [, command, value] = argument;
    const token = value.split(",").at(-1).trimStart();
    let options = [];
    if (command === "begin" || command === "end") options = environments;
    else if (/^(?:cite\w*|nocite)$/.test(command)) options = latexKeys(tree).citations;
    else if (/^(?:ref|eqref|pageref|autoref)$/.test(command)) options = latexKeys(tree).labels;
    else if (/^(?:input|include|subfile|includegraphics|bibliography|usepackage|documentclass)$/.test(command)) {
      const extensions = {
        input: /\.tex$/i, include: /\.tex$/i, subfile: /\.tex$/i, includegraphics: /\.(?:png|jpe?g|pdf)$/i,
        bibliography: /\.bib$/i, usepackage: /\.sty$/i, documentclass: /\.cls$/i,
      };
      options = tree.files.filter(file => file.path !== path && extensions[command].test(file.path)).map(file =>
        ["include", "bibliography", "usepackage", "documentclass"].includes(command) ? file.path.replace(/\.[^.]+$/, "") : file.path);
    }
    if (options.length) return { from: context.pos - token.length, options: options.map(label => ({ label, type: "constant" })) };
  }
  const word = context.matchBefore(/(?:\\|@)[a-zA-Z]*$/);
  if (!word && !context.explicit) return null;
  const bib = /\.bib$/i.test(path);
  return { from: word?.from ?? context.pos, options: bib ? snippets.filter(option => option.label.startsWith("@")) :
    [...commands.map(command => ({ label: "\\" + command, type: "keyword" })), ...snippets.filter(option => option.label.startsWith("\\"))] };
}

export function latexEditorState({ text, tree, path, onChange, onPosition, compile, styleNonce }) {
  return EditorState.create({
    doc: text,
    extensions: [
      minimalSetup, language, syntaxHighlighting(colors), lineNumbers(), foldGutter(), foldService.of(foldSource),
      highlightActiveLine(), highlightActiveLineGutter(), bracketMatching(), EditorView.lineWrapping,
      EditorView.cspNonce.of(styleNonce), EditorView.contentAttributes.of({ "aria-label": "LaTeX source", spellcheck: "false" }),
      search(), keymap.of([...searchKeymap, ...foldKeymap, { key: "Mod-Enter", run: () => { compile(); return true; } }]),
      autocompletion({ override: [context => complete(context, tree(), path())] }),
      indentUnit.of("  "),
      indentService.of((context, position) => {
        const current = context.state.doc.lineAt(position);
        if (current.number === 1) return 0;
        const previous = texLine(context.state.doc.line(current.number - 1).text);
        const adjustment = Number(opening.test(previous)) - Number(closing.test(current.text));
        return Math.max(0, context.lineIndent(current.from - 1) + adjustment * context.unit);
      }),
      Prec.high(keymap.of([{ key: "Enter", run(view) {
        const { main } = view.state.selection;
        const line = view.state.doc.lineAt(main.head);
        if (!main.empty || main.head !== line.to) return false;
        const match = opening.exec(line.text);
        if (!match || endOfEnvironment(view.state.doc, line.number, match[1])) return false;
        const indent = /^\s*/.exec(line.text)[0];
        view.dispatch({
          changes: { from: main.head, insert: ["", indent + "  ", indent + "\\end{" + match[1] + "}"].join("\n") },
          selection: { anchor: main.head + indent.length + 3 }, scrollIntoView: true, userEvent: "input",
        });
        return true;
      } }])),
      EditorView.updateListener.of(update => {
        if (update.docChanged) onChange(update.state.doc.toString(), update.startState);
        if (update.selectionSet) onPosition();
      }),
    ],
  });
}

export const findLatexSource = openSearchPanel;
