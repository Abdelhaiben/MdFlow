import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, realpath, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { promisify } from "node:util";
import { build } from "esbuild";

for (const [browser, executable] of [["Chrome", process.env.MDFLOW_CHROME], ["Edge", process.env.MDFLOW_EDGE]]) {
  test("Web Clipper selection and Smart Paste in " + browser, { skip: !executable && "Set the browser executable" }, async () => {
    const temp = await realpath(tmpdir());
    const profile = await mkdtemp(join(temp, "mdflow-clipper-"));
    const root = resolve(import.meta.dirname, "..");
    const compiled = await build({ stdin: { resolveDir: root, contents: `
      import { captureRendered } from "./integrations/clipper/capture.js";
      import { sanitizeClipboard, renderClipboardMarkdown } from "./app/web/smart-paste.js";
      import { renderPreview } from "./integrations/clipper/preview.js";
      const range = document.createRange();
      range.selectNodeContents(document.querySelector("article"));
      getSelection().addRange(range);
      const captured = captureRendered("selection");
      const markdown = captured.html && renderClipboardMarkdown(sanitizeClipboard(captured.html), []);
      const preview = document.createElement("article");
      const extra = ["", "", "![External image](https://example.test/image.png)", "", "<iframe src='https://example.test/private'></iframe>"].join(String.fromCharCode(10));
      renderPreview(preview, markdown + extra);
      const display = { bold: preview.querySelector("strong")?.textContent,
        header: preview.querySelector("th")?.textContent, external: preview.querySelectorAll("img, iframe, a, script").length,
        imageText: preview.querySelector(".preview-image")?.textContent };
      const report = JSON.stringify({ captured, markdown, display });
      document.getElementById("result").textContent = report;
    ` }, bundle: true, write: false, platform: "browser" });
    const html = `<!doctype html><meta charset="utf-8"><title>Offline clip fixture</title>
      <article><h2>Rendered heading</h2><p>Strong <b>text</b> with an <a href="https://example.test/path?secret=query#private">external link</a>.
      <a href="javascript:never">unsafe link</a> <img alt="Chart"></p>
      <ul><li>Top<ul><li>Nested</li></ul></li></ul>
      <table><tr><th>Item</th><th>Count</th></tr><tr><td>Notes</td><td>2</td></tr></table>
      <pre><code class="language-js">const value = 2;</code></pre>
      <span data-latex="x^2">x²</span>
      <p hidden>SECRET_HIDDEN</p><p style="display:none">SECRET_CSS</p>
      <p style="position:absolute;clip:rect(0px,0px,0px,0px)">SECRET_CLIPPED</p>
      <form><input value="SECRET_FORM"><p>SECRET_FIELD</p></form></article>
      <p>Outside the explicit selection</p><pre id="result">Pending</pre><script src="/fixture.js"></script>`;
    const server = createServer((request, response) => {
      if (request.url === "/fixture.js") {
        response.setHeader("Content-Type", "text/javascript");
        response.end(compiled.outputFiles[0].contents);
      } else {
        response.setHeader("Content-Type", "text/html; charset=utf-8");
        response.end(html);
      }
    });
    await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
    try {
      const page = `http://127.0.0.1:${server.address().port}/?session=secret#private`;
      const { stdout } = await promisify(execFile)(executable, [
        "--headless=new", "--disable-background-networking", "--no-first-run", "--no-default-browser-check",
        "--user-data-dir=" + profile, "--dump-dom", page,
      ], { windowsHide: true, timeout: 30000 });
      const result = stdout.match(/<pre id="result">([^]*?)<\/pre>/u)?.[1];
      assert.ok(result, stdout);
      const { captured, markdown, display } = JSON.parse(result.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&"));
      assert.doesNotMatch(captured.url, /session|private/u);
      assert.doesNotMatch(captured.html, /SECRET_|javascript:|Outside|secret=query/u);
      assert.match(markdown, /## Rendered heading[\s\S]*\*\*text\*\*[\s\S]*https:\/\/example\.test\/path/u);
      assert.match(markdown, /- Top[\s\S]* {2}- Nested/u);
      assert.match(markdown, /\| Item \| Count \|[\s\S]*\| Notes \| 2 \|/u);
      assert.match(markdown, /```js[\s\S]*const value = 2;[\s\S]*\$x\^2\$/u);
      assert.match(markdown, /Image unavailable/u);
      assert.deepEqual(display, { bold: "text", header: "Item", external: 0, imageText: "Image · External image" });
    } finally {
      server.closeAllConnections();
      await new Promise(resolve => server.close(resolve));
      if (dirname(resolve(profile)) === resolve(temp)) await rm(profile, { recursive: true, force: true, maxRetries: 3 });
    }
  });
}
