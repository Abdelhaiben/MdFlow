import assert from "node:assert/strict";
import { test } from "node:test";
import { documentSchema, prepareDocument, resolveDocument, validateDocument } from "../app/web/document-model.js";

const png = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLttAAAAABJRU5ErkJggg==";

test("the document model preserves content and metadata while deduplicating binary images", async () => {
  const html = '<p>Édition 结果</p><img alt="1 > 0" src="' + png + '"><img src=' + "'" + png + "'" + '>';
  const draft = { html, name: "  Research  ", template: "custom-example", header: "Draft", toc: true,
    pageNumbers: false, imported: true, originalName: "source.docx", source: "prior-signature",
    diagnostics: { equationFallback: 2, comments: true } };
  const { document, assets } = await prepareDocument("word", draft, "test:word", 5);
  assert.equal(document.schema, documentSchema);
  const { favorite, ...legacy } = document;
  assert.equal(favorite, false);
  assert.equal(validateDocument({ ...legacy, schema: 1 }).content, document.content);
  assert.equal(document.revision, 1);
  assert.equal(document.createdAt, 5);
  assert.equal(document.assetIds.length, 1);
  assert.equal(assets.size, 1);
  assert.match(document.content, /src="mdflow-asset:/);
  assert.equal(document.content.includes("data:image"), false);
  assert.deepEqual(await resolveDocument(document, assets), { draft, missingAssets: [] });
  assert.deepEqual((await resolveDocument(document, new Map())).missingAssets, document.assetIds);
  const markdown = { markdown: "![Image](images/plot.png)\r\n", name: "Plot", images: { "images/plot.png": png } };
  const second = await prepareDocument("markdown", markdown, "test:markdown", 6);
  assert.deepEqual(second.document.assetIds, document.assetIds);
  assert.deepEqual((await resolveDocument(second.document, assets)).draft, markdown);
});

test("malformed, oversized and unsupported records are rejected without normalization by truncation", async () => {
  const { document } = await prepareDocument("markdown", { markdown: "# test" }, "test", 1);
  for (const patch of [
    { schema: 0 }, { schema: 3 }, { favorite: "yes" }, { id: "" }, { revision: -1 }, { createdAt: 2 },
    { assetIds: ["bogus"] }, { name: 7 }, { settings: { toc: "yes" } },
  ]) assert.throws(() => validateDocument({ ...document, ...patch }), { name: "DataError" });
  await assert.rejects(prepareDocument("markdown", { markdown: 7 }, "bad"), { name: "DataError" });
  await assert.rejects(prepareDocument("markdown", { markdown: "", name: "x".repeat(1025) }, "big"), { name: "DataError" });
  await assert.rejects(prepareDocument("markdown", {
    markdown: "", images: { "bad.png": png.slice(0, -2) },
  }, "bad-image"), { name: "DataError" });
});
