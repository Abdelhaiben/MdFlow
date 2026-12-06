import assert from "node:assert/strict";
import { test } from "node:test";
import { inspectMarkdown, previewFindings } from "../app/web/inspector.js";
import { diagnosticMessages, readDiagnostics } from "../app/web/conversion-diagnostics.js";

test("locates real source issues and ignores fenced and inline examples", () => {
  const tick = String.fromCharCode(96);
  const source = ["# Notes", "", "### Methods", "", "A reference.[^missing]",
    "", "~~~md", "###### Example", "[^literal]", "$$", "~~~", "",
    "Literal " + tick + "[^inline]" + tick + " plus $x^2$.", "",
    "[^present]: A real note.", "", "Found.[^present]", "", "\\[ x^2", "",
    "| 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 |", "| - | - | - | - | - | - | - | - |"].join("\n");
  const result = inspectMarkdown(source);
  assert.deepEqual(result.findings.map(({ code, line }) => [code, line]).sort(),
    [["footnote", 5], ["heading", 3], ["unclosed-math", 19], ["wide-table", 21]]);
});

test("resolves only targets reported by the latest rendered preview", () => {
  const source = inspectMarkdown("![chart](<images/fig%201.png>)\n\n" +
    "\\[\\begin{bmatrix}1&2\\\\[4pt]3&4\\end{bmatrix}\\]\n\n$$\n\\text{Use \\(verb)}\n$$");
  assert.deepEqual(source.findings, []);
  assert.deepEqual(previewFindings(source, [], 0), []);
  const results = previewFindings(source, ["images/fig 1.png"], 1);
  assert.equal(results[0].line, 1);
  assert.equal(results[1].code, "equation-render");
});

test("keeps the previous math header and reads qualified conversion warnings", () => {
  const legacy = new Response("", { headers: { "X-Equation-Warnings": "2" } });
  assert.equal(readDiagnostics(legacy).equationFallback, 2);
  const response = new Response("", { headers: {
    "X-MdFlow-Diagnostics": '{"missingImages":1,"trackedChanges":true,"comments":true}',
  } });
  assert.deepEqual(diagnosticMessages(readDiagnostics(response)), [
    "1 unavailable image was replaced by its description.",
    "Tracked revisions were accepted. Keep the original for revision history.",
    "Word comments are present in the original and may be omitted.",
  ]);
});

test("literal currency and doubled prose escapes stay clear of advisory math warnings", () => {
  const findings = inspectMarkdown([
    "Budget $$200 for the pilot.",
    "",
    "Literal \\\\[ draft label.",
    "",
    "$$x^2",
  ].join("\n")).findings;
  assert.deepEqual(findings.map(({ code, severity, line }) => [code, severity, line]),
    [["unclosed-math", "warning", 5]]);
});
