import { test } from "node:test";
import assert from "node:assert/strict";
import { normalizeSession } from "../app/web/document-storage.js";
import { presetSettings, publishingPreset, uniqueProjectName } from "../app/web/project-model.js";
import { selectDocuments } from "../app/web/workspace-documents.js";

const preset = { name: "Print", template: "custom-house", paper: "A4", orientation: "landscape",
  tableStyle: "striped", header: "Team", footer: "Draft", pageNumbers: true, toc: true };

test("presets validate settings and preserve the original preset when falling back", () => {
  assert.throws(() => publishingPreset({ ...preset, paper: "A9" }), /Invalid/);
  const missing = presetSettings(preset, () => false);
  assert.equal(missing.settings.template, "modern");
  assert.equal(missing.settings.paper, "A4");
  assert.equal(missing.settings.pageNumbers, true);
  assert.equal(missing.missing, true);
  assert.equal(presetSettings(preset, () => true).settings.template, "custom-house");
  assert.equal(preset.template, "custom-house");
});

test("project filters combine with sorting and search without hiding unassigned or global favorites", () => {
  const rows = [{ id: "a", name: "Draft A", favorite: true }, { id: "b", name: "Draft B", favorite: true }];
  assert.deepEqual(selectDocuments(rows, { view: "project", projectIds: new Set(["b"]), search: "draft", sort: "name" }), [rows[1]]);
  assert.deepEqual(selectDocuments(rows, { view: "favorites", sort: "name" }), rows);
  assert.equal(uniqueProjectName("Report", [{ name: "report" }, { name: "Report (2)" }]), "Report (3)");
  assert.equal(normalizeSession({version: 1, view: "project", projectId: "local-project"}).projectId, "local-project");
});
