import { preferRichClipboard, renderClipboardMarkdown, sanitizeClipboard } from "../../app/web/smart-paste.js";
import { clipboardPictures, insertPictureReferences } from "../../app/web/clipboard-images.js";

const result = document.querySelector("#result");
function check(condition, message) {
  if (!condition) throw new Error(message);
}

try {
  const clipboard = new DataTransfer();
  clipboard.setData("text/plain", "Compte rendu 结果\nAnalyse\nDetalles\nMétrica Valor\nMuestra 12");
  clipboard.setData("text/html", [
    "<h1>Compte rendu 结果</h1>",
    '<ul><li><a href="https://example.invalid/report">Analyse</a><ol><li>Detalles</ol></ul>',
    "<table><tr><th>Métrica<th>Valor<tr><td>Muestra<td>12</table>",
    '<script>window.pasteScriptRan = true</script><iframe src="https://example.invalid/"></iframe>',
  ].join(""));
  const rich = sanitizeClipboard(clipboard.getData("text/html"));
  check(preferRichClipboard(clipboard.getData("text/plain"), rich), "Rich and plain selections should match.");
  check(!rich.querySelector("iframe,script"), "Active HTML should be removed.");
  const markdown = renderClipboardMarkdown(rich, []);
  check(markdown.startsWith("# Compte rendu 结果"), "The heading was lost.");
  check(markdown.includes("[Analyse](<https://example.invalid/report>)"), "The link was lost.");
  check(markdown.includes("  1. Detalles"), "The nested list was lost.");
  check(markdown.includes("| Métrica | Valor |\n| --- | --- |\n| Muestra | 12 |"), "The malformed table was not recovered.");
  check(!preferRichClipboard("# Another original\n\n$y^2$", rich), "Explicit Markdown should take precedence.");

  const structured = sanitizeClipboard([
    '<h2>Source detail</h2><p><math><semantics><mi>x</mi><annotation encoding="application/x-tex">x^2</annotation></semantics></math>',
    '<a href="#method" data-footnote-ref>1</a></p>',
    '<pre><code class="language-js">const sample = 1;\n</code></pre>',
    '<section class="footnotes"><ol><li id="method"><p>Measured locally.</p></li></ol></section>',
  ].join(""));
  const rendered = renderClipboardMarkdown(structured, []);
  check(rendered.includes("$x^2$"), "The TeX annotation was lost.");
  check(rendered.includes("[^method]") && rendered.includes("[^method]: Measured locally."), "The footnote was lost.");
  check(rendered.includes(String.fromCharCode(96).repeat(3) + "js\nconst sample = 1;"), "The fenced code was lost.");

  const chatgpt = new DataTransfer();
  chatgpt.setData("text/plain", "# Determinants\n\nUse \\(ad-bc\\).\n\n| Matrix | Value |\n| --- | --- |\n| A | 3 |");
  chatgpt.setData("text/html", "<h1>Determinants</h1><p>Use ad-bc.</p><table><tr><th>Matrix<th>Value<tr><td>A<td>3</table>");
  check(!preferRichClipboard(chatgpt.getData("text/plain"), sanitizeClipboard(chatgpt.getData("text/html"))),
    "ChatGPT-style explicit Markdown with LaTeX and a table must stay intact.");

  const claude = new DataTransfer();
  claude.setData("text/plain", "Implementation\n1. Create the file\n2. Run the example\nprint(1 < 2)");
  claude.setData("text/html", "<h2>Implementation</h2><ol><li>Create the file</li><li>Run the example</li></ol>" +
    '<pre><code class="language-python">print(1 &lt; 2)\n</code></pre>');
  const claudeRich = sanitizeClipboard(claude.getData("text/html"));
  check(preferRichClipboard(claude.getData("text/plain"), claudeRich), "Claude-style rich clipboard should preserve structure.");
  const claudeMarkdown = renderClipboardMarkdown(claudeRich, []);
  check(claudeMarkdown.includes("1. Create the file\n2. Run the example") &&
    claudeMarkdown.includes(String.fromCharCode(96).repeat(3) + "python\nprint(1 < 2)"), "Claude-style list or code changed.");

  const gemini = new DataTransfer();
  gemini.setData("text/plain", "Comparison\nMetric Value\nEstimated 80%\nArea x²");
  gemini.setData("text/html", "<h2>Comparison</h2><table><tr><th>Metric</th><th>Value</th></tr>" +
    '<tr><td>Estimated</td><td>80%</td></tr></table><p>Area <span data-math="x^2">x²</span></p>');
  const geminiRich = sanitizeClipboard(gemini.getData("text/html"));
  check(preferRichClipboard(gemini.getData("text/plain"), geminiRich), "Gemini-style table and equation should retain rich formatting.");
  const geminiMarkdown = renderClipboardMarkdown(geminiRich, []);
  check(geminiMarkdown.includes("| Estimated | 80% |") && geminiMarkdown.includes("Area $x^2$"),
    "Gemini-style table or math metadata was lost.");

  const imageClipboard = new DataTransfer();
  imageClipboard.setData("text/html", '<img alt="Chart" src="https://example.invalid/a.png" onerror="window.pasteScriptRan=true">');
  const imageFragment = sanitizeClipboard(imageClipboard.getData("text/html"));
  check(!imageFragment.querySelector("[onerror]"), "An image handler survived sanitization.");
  const pictures = clipboardPictures(imageClipboard, imageFragment);
  check(pictures.length === 1 && pictures[0].file === null, "A linked image should require a local attachment.");
  check(insertPictureReferences("", pictures).includes("![Chart](<https://example.invalid/a.png>)"), "The image reference was lost.");
  check(window.pasteScriptRan === undefined, "Pasted markup executed.");
  result.textContent = "Clipboard fixtures passed";
} catch (error) {
  result.textContent = error.message;
}
