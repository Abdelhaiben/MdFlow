import { execFile } from "node:child_process";
import { mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { promisify } from "node:util";
import assert from "node:assert/strict";
import { test } from "node:test";
import { build } from "esbuild";

const chrome = process.env.MDFLOW_CHROME;

test("sanitized clipboard fixtures in Chromium", { skip: !chrome && "Set MDFLOW_CHROME to the browser executable" }, async () => {
  const temp = await realpath(tmpdir());
  const directory = await mkdtemp(join(temp, "mdflow-clipboard-"));
  try {
    const entry = fileURLToPath(new URL("./fixtures/clipboard-browser.js", import.meta.url));
    await build({ entryPoints: [entry], bundle: true, platform: "browser", outfile: join(directory, "fixture.js") });
    const page = join(directory, "fixture.html");
    await writeFile(page, '<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; script-src \'self\'"><pre id="result">Pending</pre><script src="fixture.js"></script>');
    const { stdout } = await promisify(execFile)(chrome, [
      "--headless=new", "--disable-background-networking", "--no-first-run", "--no-default-browser-check",
      "--user-data-dir=" + join(directory, "browser"), "--dump-dom", pathToFileURL(page).href,
    ], { windowsHide: true, timeout: 30000 });
    assert.match(stdout, /<pre id="result">Clipboard fixtures passed<\/pre>/, stdout);
  } finally {
    if (dirname(resolve(directory)) === resolve(temp)) await rm(directory, { recursive: true, force: true, maxRetries: 3 });
  }
});
