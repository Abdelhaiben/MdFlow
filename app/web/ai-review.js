export const writingActions = {
  ask: ["Ask", ""],
  rewrite: ["Rewrite", "Rewrite the selection for clarity while preserving its meaning."],
  improve: ["Improve", "Improve the writing in the selection while preserving its meaning and voice."],
  grammar: ["Fix grammar", "Fix grammar, punctuation, and spelling in the selection."],
  shorten: ["Shorten", "Make the selection more concise without losing key details."],
  expand: ["Expand", "Expand the selection without inventing facts."],
  summarize: ["Summarize", "Summarize the selection in a short paragraph."],
  translate: ["Translate", "Translate the selection. Use this target language: "],
  tone: ["Change tone", "Rewrite the selection in this tone: "],
  custom: ["Custom edit", ""],
  equation: ["Explain equation", "Explain the selected LaTeX equation, defining its symbols where possible."],
  snippet: ["Draft LaTeX snippet", "Draft a LaTeX equation or snippet here. Explain any required packages separately only if asked. "],
};

const markup = /[\u0000-\u001f\u007f\\`*_~!\[\]<>|$&]/u;
const texSpecial = /[\\{}$%&#_^~]/gu;
const texUnsafe = /\\(?:write\d*|openout|openin|read|input|include|includegraphics|usepackage|documentclass|catcode|csname|special|directlua|immediate|loop|def|newcommand|renewcommand|endlinechar|every\w+)\b/iu;
const mathSnippet = /^[\s\p{L}\p{N}.,;:+=*/()\[\]<>!?'{}$^_|\\-]+$/u;

export function validateProposal(kind, target, response, mode) {
  const text = response.replace(/\r\n?/g, "\n").trim();
  if (!text || /[\u0000-\u0008\u000b-\u001f\u007f]/u.test(text) || text === target?.original)
    throw new Error("There is no usable change to apply.");
  if (mode === "draft") return text;
  if (!target?.safe) throw new Error("Choose a smaller, editable text selection.");
  if (kind === "word" && text.includes("\n"))
    throw new Error("Word selection edits must stay within a single text run.");
  if (kind === "markdown" && (markup.test(text) || /^(?:\s|[#>:=-]|\d+[.)](?:\s|$))/u.test(text)))
    throw new Error("This replacement could change Markdown structure. Copy the suggestion or regenerate.");
  if (kind === "latex") {
    if (mode === "snippet") {
      const commands = text.match(/\\[A-Za-z]+|\\./gu) || [];
      const allowed = /^\\(?:\(|\)|\[|\]|frac|sqrt|sum|int|lim|prod|left|right|cdot|times|pm|leq|geq|neq|approx|infty|alpha|beta|gamma|delta|epsilon|theta|lambda|mu|pi|rho|sigma|phi|omega|text|mathrm|mathbf|mathbb|begin|end)$/u;
      const environments = [...text.matchAll(/\\(begin|end)\{([^{}]+)\}/gu)];
      const inline = text.startsWith("\\(") && text.endsWith("\\)");
      const display = text.startsWith("\\[") && text.endsWith("\\]");
      const equation = environments.length === 2 && /^\\begin\{equation\*?\}/u.test(text) &&
        text.endsWith("\\end{" + environments[0][2] + "}") && environments[1][1] === "end";
      let depth = 0;
      const braces = [...text].every(char => ((depth += char === "{" ? 1 : char === "}" ? -1 : 0) >= 0)) && depth === 0;
      if (!mathSnippet.test(text) || texUnsafe.test(text) || !commands.every(command => allowed.test(command)) ||
          !braces || (!equation && (environments.length || !(inline || display))))
        throw new Error("The snippet is outside MdFlow’s supported equation syntax. Review and copy it manually.");
      return text;
    }
    if (text.includes("\n") || /[\\{}$%&#_^~]/u.test(text) ||
        (target.original.match(texSpecial) || []).length)
      throw new Error("Source rewrites are limited to ordinary LaTeX prose. Copy the suggestion for manual review.");
  }
  return text;
}

export function estimateTokens(messages) {
  const encoder = new TextEncoder();
  return Math.ceil(messages.reduce((total, item) => total + encoder.encode(item.content).length, 0) / 3);
}

export function safeDiagnostic(text) {
  return text.replace(/(?:[A-Za-z]:[\\/]|\\\\|\/(?:Users|home|tmp|private|var|mnt|opt|etc|usr)\/)[^\r\n"'<>]*/gu, "[local path removed]");
}

export function contextText(text) {
  return text.replace(/data:[^\s<>"')]+/giu, "[embedded data omitted]");
}
