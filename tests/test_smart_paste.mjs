import assert from "node:assert/strict";
import { test } from "node:test";

import { cleanAIFraming } from "../app/web/markdown-tools.js";
import { insertPictureReferences } from "../app/web/clipboard-images.js";
import { preferRichClipboard } from "../app/web/smart-paste.js";

test("cleans standalone chat framing without changing the equations", () => {
  const source = [
    "Certainly! Here is a draft:",
    "",
    "# Notes",
    "",
    "The result is \\(x^2\\).",
    "",
    "\\[",
    "\\frac{a}{b}",
    "\\]",
    "",
    "Let me know if you’d like me to make changes.",
  ].join("\r\n");
  assert.equal(cleanAIFraming(source), "# Notes\r\n\r\nThe result is \\(x^2\\).\r\n\r\n\\[\r\n\\frac{a}{b}\r\n\\]");
});

test("keeps literals, existing math, unpaired delimiters, and substantive prose", () => {
  const source = [
    "Certainly interesting results follow.",
    "",
    "    \\(indented\\)",
    "",
    "~~~",
    "Let me know if you'd like me to adjust it.",
    "\\[fenced\\]",
    "~~~",
    "",
    String.fromCharCode(96) + "\\(inline code\\)" + String.fromCharCode(96),
    "",
    "Already math $\\(keep\\)$, escaped \\\\(example\\\\), unpaired \\[x.",
    "",
    "> Let me know if you'd like me to adjust it.",
  ].join("\n");
  assert.equal(cleanAIFraming(source), source);
});

test("keeps phrases embedded in the same paragraph", () => {
  const source = "Certainly!\nThis is part of the original paragraph.\n\nKeep everything.\nLet me know if you would like me to adjust it.";
  assert.equal(cleanAIFraming(source), source);
});

test("removes explicit localized framing while retaining multilingual content and quotes", () => {
  const source = "Voici la version Markdown demandée :\n\n# 測試 del informe\n\n> Avísame si quieres que ajuste la respuesta.\n\nAvísame si quieres que ajuste la respuesta.";
  assert.equal(cleanAIFraming(source), "# 測試 del informe\n\n> Avísame si quieres que ajuste la respuesta.");
});

test("attaches clipboard images to the matching Markdown image, excluding code examples", () => {
  const link = '![Résultat](<origin.png> "Caption")';
  const code = "~~~md\n" + link + "\n~~~";
  const rich = [{ file: {}, alt: "Résultat", src: "", target: "images/pasted.png" },
    { file: null, alt: "Remote photo", src: "https://example.invalid/next.png" }];
  assert.equal(insertPictureReferences(code + "\n\n" + link, rich),
    code + '\n\n![Résultat](images/pasted.png "Caption")\n\n![Remote photo](<https://example.invalid/next.png>)');
});

test("keeps explicit Markdown and refuses unrelated rich clipboard selections", () => {
  const heading = { nodeType: 1, childNodes: [{ nodeType: 3, nodeValue: "Échantillon 结果" }], matches: () => true };
  const html = { textContent: "Échantillon 结果", childNodes: [heading], querySelectorAll: () => [] };
  const clipboard = { ...html, querySelector: selector => selector.startsWith("h1,") ? heading : null, cloneNode: () => html };
  assert.equal(preferRichClipboard("Échantillon 结果", clipboard), true);
  assert.equal(preferRichClipboard("# Échantillon 结果", clipboard), false);
  assert.equal(preferRichClipboard("Other pasted content", clipboard), false);
  const differentPunctuation = { ...clipboard, cloneNode: () => ({ ...html, textContent: "p > 0.05" }) };
  assert.equal(preferRichClipboard("p < 0.05", differentPunctuation), false);
});
