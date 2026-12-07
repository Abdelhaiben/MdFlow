import assert from "node:assert/strict";
import { test } from "node:test";
import { contextText, estimateTokens, safeDiagnostic, validateProposal } from "../app/web/ai-review.js";

const target = { original: "Initial wording.", safe: true };

test("replacement validation preserves writing structures and rejects partial-scope markup", () => {
  assert.equal(validateProposal("markdown", target, "Clearer wording.", "edit"), "Clearer wording.");
  for (const text of ["# Heading", "[link](https://example.com)", "Line 1\nLine 2", "$x$", "<script>"])
    assert.throws(() => validateProposal("markdown", target, text, "edit"), /Markdown structure/);
  assert.throws(() => validateProposal("word", target, "Line 1\nLine 2", "edit"), /single text run/);
  assert.throws(() => validateProposal("word", { ...target, safe: false }, "Clearer", "edit"), /smaller/);
  assert.throws(() => validateProposal("latex", target, "\\cite{key}", "edit"), /ordinary LaTeX prose/);
});

test("LaTeX snippets accept bounded equations and reject unknown macros and malformed syntax", () => {
  const cursor = { original: "", safe: true };
  const equation = "\\[\\frac{a}{b} = \\alpha\\]";
  assert.equal(validateProposal("latex", cursor, equation, "snippet"), equation);
  for (const text of ["\\[\\write18{command}\\]", "\\[\\frac{a}{b\\]", "\\[\\foo{x}\\]",
                      "\\begin{align}x\\end{align}"])
    assert.throws(() => validateProposal("latex", cursor, text, "snippet"), /supported equation syntax/);
});

test("context accounting uses UTF-8 and redacts common absolute paths and embedded data", () => {
  assert.equal(estimateTokens([{ content: "abc" }, { content: "東京" }]), 3);
  assert.equal(contextText("See data:image/png;base64,AAAA here"), "See [embedded data omitted] here");
  assert.equal(safeDiagnostic('at "C:\\Users\\Example\\main.tex"'), 'at "[local path removed]"');
  assert.equal(safeDiagnostic('at "/home/user/main.tex"'), 'at "[local path removed]"');
});
