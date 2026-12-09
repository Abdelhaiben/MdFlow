import assert from "node:assert/strict";
import { test } from "node:test";
import { contentFingerprint, setBaseline, syncStatus } from "../app/web/bridge-family.js";
import { prepareDocument } from "../app/web/document-model.js";
import { changeLatexFile, latexMain } from "../app/web/latex-model.js";
import { latexStarter } from "../app/web/latex-templates.js";
import { latexVisualChange, latexVisualDocument } from "../app/web/latex-visual-model.js";
import { applyLatexNative, applyLatexProfile, instantiateLatex, profileTokens } from "../app/web/template-studio-model.js";

test("Bridge fingerprints track native content independently of revisions and display metadata", async () => {
  const media = { "plot.png": "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLttAAAAABJRU5ErkJggg==" };
  const first = await prepareDocument("markdown", { markdown: "Notes", images: media, name: "One" }, "markdown");
  const second = await prepareDocument("markdown", { markdown: "Notes", images: media, name: "Two", template: "academic" }, "markdown");
  assert.equal(await contentFingerprint(first.document), await contentFingerprint(second.document));
  assert.notEqual(await contentFingerprint(first.document), await contentFingerprint({ ...second.document, references: [] }));
  const latex = latexStarter("thesis");
  const source = await prepareDocument("latex", latex, "latex");
  const copied = await prepareDocument("latex", { ...latex, latex: { ...latex.latex, imported: true, files: [...latex.latex.files].reverse() } }, "copy");
  assert.equal(await contentFingerprint(source.document), await contentFingerprint(copied.document));
  const family = { members: [{ id: "md", fingerprint: "a" }, { id: "word", fingerprint: "b" }], baselines: [] };
  assert.equal(syncStatus(family, "md", "word"), "unreviewed");
  setBaseline(family, ...family.members);
  assert.equal(syncStatus(family, "md", "word"), "unchanged");
  family.members[0].fingerprint = "c";
  assert.equal(syncStatus(family, "md", "word"), "source");
  assert.equal(syncStatus(family, "word", "md"), "target");
  family.members[1].fingerprint = "d";
  assert.equal(syncStatus(family, "md", "word"), "both");
});

test("Visual edits preserve unmapped LaTeX and are invalid after a native edit", () => {
  const tree = latexStarter("article").latex;
  const chapter = tree.files.find(file => file.path.startsWith("chapters/"));
  const custom = ["\\begin{customExample}", "\\section{Secret structure}", "\\specialMacro[1]{Native text}\\end{customExample}"].join("\n");
  const file = { ...chapter, data: chapter.data + "\n\n" + custom + "\n\nA paragraph with \\emph{plain text}.\n" };
  const visual = latexVisualDocument(file);
  const cell = visual.blocks.find(block => block.kind === "table").cells.flat(2).find(run => run.text.trim() === "3.2");
  assert.equal(latexVisualChange(visual, file, cell, "3.3").insert, "3.3");
  assert.ok(visual.blocks.some(block => block.kind === "equation"));
  assert.ok(visual.blocks.some(block => block.kind === "figure"));
  assert.ok(visual.blocks.some(block => block.kind === "opaque" && file.data.slice(block.from, block.to) === custom));
  assert.ok(!visual.blocks.some(block => block.runs?.some(run => run.text === "Secret structure")));
  const run = visual.blocks.flatMap(block => block.runs || []).find(item => item.text === "plain text");
  const patch = latexVisualChange(visual, file, run, "A & B");
  const revised = file.data.slice(0, patch.from) + patch.insert + file.data.slice(patch.to);
  assert.equal(revised, file.data.replace("plain text", "A \\& B"));
  assert.throws(() => latexVisualChange(visual, { ...file, data: revised }, run, "outdated"), /source changed/);
  assert.ok(latexVisualDocument({ ...file, data: revised }).blocks.some(block => block.runs?.some(item => item.text === "A & B")));
});

test("LaTeX template instantiation and repeated profile edits keep files and opaque content", () => {
  const original = latexStarter("thesis").latex;
  const retained = instantiateLatex(original, "", true);
  assert.deepEqual(retained.files, original.files);
  const native = ["\\documentclass[11pt]{report}", "\\usepackage[margin=1in]{geometry}", "\\begin{document}", "\\maketitle",
    "% MDFLOW CONTENT START", "Old text", "% MDFLOW CONTENT END", "\\specialBackMatter", "\\end{document}", ""].join("\n");
  const withMarkers = changeLatexFile(original, original.main, { data: native });
  const instantiated = instantiateLatex(withMarkers, "New text");
  assert.match(latexMain(instantiated).data, /\\maketitle[\s\S]*New text[\s\S]*\\specialBackMatter/);
  assert.doesNotMatch(latexMain(instantiated).data, /Old text/);
  const tokens = profileTokens("latex", {}, { declarations: { geometry: [{ value: "{margin=2.54cm}" }] } });
  const edited = applyLatexProfile(withMarkers, { ...tokens, left: 1.25 });
  assert.deepEqual(applyLatexProfile(edited, { ...tokens, left: 1.25 }), edited);
  assert.equal(edited.files[1], original.files[1]);
  assert.match(latexMain(edited).data, /left=1\.25in[\s\S]*\\specialBackMatter/);
  const target = changeLatexFile(withMarkers, withMarkers.main, { data: native.replace("Old text", "Keep text").replace("\\maketitle", "\\unknownFrontMatter") });
  const applied = applyLatexNative(target, withMarkers, false);
  assert.match(latexMain(applied).data, /\\unknownFrontMatter[\s\S]*Keep text[\s\S]*\\specialBackMatter/);
  assert.equal(applied.files[1].data, original.files[1].data);
});
