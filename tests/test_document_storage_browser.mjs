import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, realpath, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const chrome = process.env.MDFLOW_CHROME;

async function devTools(child) {
  let output = "";
  for await (const chunk of child.stderr.iterator({ destroyOnReturn: false })) {
    output += chunk;
    const address = output.match(/DevTools listening on ws:\/\/(127\.0\.0\.1:\d+)/)?.[1];
    if (address) {
      child.stderr.resume();
      return address;
    }
  }
  throw new Error("Chrome did not report a debug address.\n" + output);
}

async function connect(address) {
  const response = await fetch("http://" + address + "/json/list");
  const page = (await response.json()).find(target => target.type === "page");
  const socket = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    socket.addEventListener("open", resolve, { once: true });
    socket.addEventListener("error", reject, { once: true });
  });
  let requestId = 0;
  const pending = new Map();
  socket.addEventListener("message", event => {
    const { id, result, error } = JSON.parse(event.data);
    const message = pending.get(id);
    if (!message) return;
    pending.delete(id);
    if (error) message.reject(new Error(error.message));
    else message.resolve(result);
  });
  socket.addEventListener("close", () => {
    for (const message of pending.values()) message.reject(new Error("Chrome closed before answering."));
    pending.clear();
  });
  function call(method, params = {}) {
    return new Promise((resolve, reject) => {
      const id = ++requestId;
      pending.set(id, { resolve, reject });
      socket.send(JSON.stringify({ id, method, params }));
    });
  }
  return { call, close: () => socket.close() };
}

async function fixtureResult(browser) {
  const status = await browser.call("Runtime.evaluate", {
    expression: "new Promise(resolve => { const ready = setInterval(() => { if (window.documentStorageTests) { clearInterval(ready); resolve(window.documentStorageTests); } }, 25); })",
    awaitPromise: true,
    returnByValue: true,
  });
  if (status.exceptionDetails) throw new Error(status.exceptionDetails.text);
  const outcome = status.result.value;
  assert.ok(outcome && !outcome.error, outcome?.error);
  return outcome.checks;
}

test("document persistence and migration in Chromium", {
  skip: !chrome && "Set MDFLOW_CHROME to the browser executable", timeout: 45000,
}, async t => {
  const temp = await realpath(tmpdir());
  const directory = await mkdtemp(join(temp, "mdflow-documents-"));
  const entry = fileURLToPath(new URL("./fixtures/document-storage-browser.js", import.meta.url));
  const { outputFiles: [script] } = await build({ entryPoints: [entry], bundle: true, platform: "browser", write: false });
  const server = createServer((request, response) => {
    if (request.url === "/fixture.js") {
      response.writeHead(200, { "Content-Type": "text/javascript" }).end(script.contents);
    } else {
      response.writeHead(200, { "Content-Type": "text/html" }).end(
        '<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; script-src \'self\'"><script src="/fixture.js" defer></script>');
    }
  });
  let child;
  let browser;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 40000);
  try {
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    child = spawn(chrome, ["--headless=new", "--disable-background-networking", "--no-first-run",
      "--no-default-browser-check", "--remote-debugging-port=0", "--user-data-dir=" + directory, "about:blank"],
    { windowsHide: true, signal: controller.signal, stdio: ["ignore", "ignore", "pipe"] });
    child.on("error", () => {});
    browser = await connect(await devTools(child));
    const navigation = await browser.call("Page.navigate", { url: "http://127.0.0.1:" + server.address().port });
    assert.equal(navigation.errorText, undefined);
    const first = await fixtureResult(browser);
    assert.equal(first.length, 2);
    await browser.call("Page.navigate", { url: "http://127.0.0.1:" + server.address().port + "/reload" });
    // Wait for the new document so an already resolved promise from the first page cannot satisfy this check.
    for (let retry = 0; retry < 100; retry++) {
      const result = await browser.call("Runtime.evaluate", { expression: "location.pathname", returnByValue: true });
      if (result.result.value === "/reload") break;
      await new Promise(resolve => setTimeout(resolve, 25));
    }
    const second = await fixtureResult(browser);
    assert.equal(second.length, 1);
    t.diagnostic([...first, ...second].join("\n"));
  } finally {
    clearTimeout(timer);
    browser?.close();
    if (child?.pid && child.exitCode === null && child.signalCode === null) {
      const exited = once(child, "exit");
      child.kill();
      await exited;
    }
    server.close();
    if (dirname(resolve(directory)) === resolve(temp)) await rm(directory, { recursive: true, force: true, maxRetries: 5 });
  }
});
