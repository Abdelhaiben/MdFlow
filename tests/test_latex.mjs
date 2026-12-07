import assert from "node:assert/strict";
import { test } from "node:test";
import { prepareDocument, resolveDocument } from "../app/web/document-model.js";
import { changeLatexFile, latexKeys, latexMain, latexOutline, validateLatexTree } from "../app/web/latex-model.js";
import { latexStarter, latexTemplates } from "../app/web/latex-templates.js";
import { createWorkspaceDocuments, selectDocuments } from "../app/web/workspace-documents.js";

test("starter files have stable IDs, a main TeX file, reference keys and a real figure", async () => {
  for (const key of Object.keys(latexTemplates)) {
    const draft = latexStarter(key);
    assert.equal(latexMain(draft.latex).path, "main.tex");
    const { document, assets } = await prepareDocument("latex", draft, "stable");
    assert.equal(document.schema, 3);
    assert.equal(document.id, "stable");
    assert.equal(assets.size, 0);
    assert.deepEqual((await resolveDocument(document, assets)).draft, draft);
    assert.ok(latexOutline(draft.latex).some(entry => entry.path === "chapters/method.tex" && entry.line === 1));
    assert.ok(latexKeys(draft.latex).labels.includes("fig:observations"));
    assert.deepEqual(latexKeys(draft.latex).citations, ["wilson1927"]);
  }
});

test("tree changes preserve identities and reject conflicting paths and a missing main", () => {
  const { latex } = latexStarter("article");
  const original = latexMain(latex);
  const newTree = changeLatexFile(latex, undefined, { path: "chapters/analysis.tex", data: "\\section{Analysis}" });
  const id = newTree.files.at(-1).id;
  const moved = changeLatexFile(newTree, id, { path: "sections/new name.tex" });
  assert.equal(moved.files.at(-1).id, id);
  assert.equal(latexMain(moved), original);
  assert.equal(latexMain(validateLatexTree({ ...moved, main: id })).id, id);
  assert.equal(changeLatexFile(moved, id, null).files.length, latex.files.length);
  assert.throws(() => changeLatexFile(moved, original.id, null), /main file/);
  for (const path of ["../bad.tex", "C:/bad.tex", "CON.tex", "chapters\\bad.tex", "MAIN.TEX", "Chapters/new.tex", "main.tex/child.tex"]) {
    assert.throws(() => changeLatexFile(moved, id, { path }), { name: "Error" }, path);
  }
});

test("LaTeX tabs save coherent snapshots and remain editable after a revision conflict", async () => {
  const writes = [];
  let enabled = false;
  const storage = { async save(id, kind, draft, revision, favorite) {
    writes.push(draft.latex);
    if (writes.length > 1) throw new DOMException("Changed elsewhere", "ConflictError");
    return { id, kind, name: draft.name, revision: revision + 1, favorite, createdAt: 0, updatedAt: 1 };
  } };
  const workspace = createWorkspaceDocuments({ storage, enabled: () => enabled, capture: tab => tab.draft,
    changed() {}, delay: 60000 });
  const old = latexStarter("article");
  const one = workspace.create("latex", old);
  const two = workspace.create("latex", latexStarter("thesis"));
  assert.equal(await workspace.flush(one), false);
  assert.equal(writes.length, 0);
  enabled = true;
  const chapter = old.latex.files.find(file => file.path.startsWith("chapters"));
  const next = changeLatexFile(old.latex, chapter.id, { data: "\\section{Revised methods}" });
  one.draft = { ...one.draft, latex: changeLatexFile(next, next.main, { data: "\\input{chapters/method}" }) };
  workspace.mark(one);
  assert.equal(await workspace.flush(one), true);
  assert.equal(writes[0], one.draft.latex);
  assert.equal(writes[0].files.find(file => file.id === chapter.id).data, "\\section{Revised methods}");
  assert.equal(selectDocuments(workspace.rows(), { search: "article" })[0].kind, "latex");
  workspace.mark(one, "A conflicting edit");
  assert.equal(await workspace.flush(one), false);
  assert.equal(one.error.name, "ConflictError");
  assert.equal(workspace.dirty(one), true);
  assert.equal(two.revision, 0);
  workspace.forget();
  assert.equal(one.revision, 0);
  assert.equal(one.draft.latex, writes[0]);
});
