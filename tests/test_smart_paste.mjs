import assert from "node:assert/strict";
import { test } from "node:test";

import { cleanAIFraming } from "../app/web/markdown-tools.js";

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
  assert.equal(cleanAIFraming(source), "# Notes\n\nThe result is \\(x^2\\).\n\n\\[\n\\frac{a}{b}\n\\]");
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
