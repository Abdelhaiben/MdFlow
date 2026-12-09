import { captureRendered } from "./capture.js";

const nativeHost = "com.mdflow.clipper";
const popup = chrome.runtime.getURL("popup.html");
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const memory = chrome.storage.session;

function web(url) {
  try { return ["https:", "http:"].includes(new URL(url).protocol); }
  catch { return false; }
}

async function active() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id || !web(tab.url)) throw new Error("unsupported_page");
  return tab;
}

function native(op, args, requestId = crypto.randomUUID()) {
  return new Promise(resolve => {
    chrome.runtime.sendNativeMessage(nativeHost, { v: 1, op, args, requestId }, response => {
      const problem = chrome.runtime.lastError?.message;
      resolve(response?.v === 1 ? response : { status: problem?.includes("not found") ? "host_missing" : "bridge_unavailable" });
    });
  });
}

function validateCapture(result) {
  if (result?.error) return { error: result.error };
  if (typeof result?.html !== "string" || result.html.length > 90000 ||
    typeof result.plain !== "string" || result.plain.length > 60000 ||
    typeof result.title !== "string" || result.title.length > 150 || !web(result.url) || result.url.length > 2048 ||
    !Number.isSafeInteger(result.capturedAt) || !Array.isArray(result.warnings) || result.warnings.length > 3 ||
    result.warnings.some(item => typeof item !== "string" || item.length > 100)) return { error: "invalid_request" };
  return { capture: { html: result.html, plain: result.plain, title: result.title, url: result.url,
    capturedAt: result.capturedAt, warnings: result.warnings, captureId: crypto.randomUUID() } };
}

async function fromPopup(message) {
  if (message.type === "state") return memory.get(["capture", "error", "draft", "receipt"]);
  if (message.type === "status") return native("status", {});
  if (message.type === "receipt") {
    const { receipt } = await memory.get("receipt");
    if (!receipt) return { status: "not_found" };
    return native("operation_status", { id: receipt });
  }
  if (message.type === "selection" || message.type === "pick") {
    const tab = await active();
    await memory.remove(["expected", "capture", "error", "draft", "receipt"]);
    const [injection] = await chrome.scripting.executeScript({
      target: { tabId: tab.id }, func: captureRendered, args: [message.type],
    });
    if (message.type === "pick" && injection.result?.picking) {
      await memory.set({ expected: { tab: tab.id, url: tab.url, document: injection.documentId, expires: Date.now() + 30000 } });
      return injection.result;
    }
    const settled = validateCapture(injection.result);
    await memory.set(settled);
    return settled;
  }
  if (message.type === "save" || message.type === "send") {
    const { capture } = await memory.get("capture");
    const { name, text, include, requestId, captureId } = message;
    if (!capture || capture.captureId !== captureId || typeof name !== "string" || name.length > 150 || typeof text !== "string" || text.length > 60000 ||
      typeof include !== "boolean" || !uuid.test(requestId ?? "")) return { status: "invalid_request" };
    await memory.set({ draft: { name, text, include, requestId } });
    if (message.type === "save") return { status: "completed" };
    const result = await native("capture", { name, text, source: include ? capture.url : null, capturedAt: capture.capturedAt }, requestId);
    if (["pending", "running", "completed"].includes(result.status)) await memory.set({ receipt: requestId });
    return result;
  }
  return { status: "invalid_request" };
}

async function picked(message, sender) {
  const { expected } = await memory.get("expected");
  if (!expected || Date.now() > expected.expires || sender.id !== chrome.runtime.id ||
    sender.frameId !== 0 || sender.tab?.id !== expected.tab || sender.documentId !== expected.document ||
    sender.url !== expected.url || sender.origin !== new URL(expected.url).origin) return { status: "forbidden" };
  await memory.remove("expected");
  const settled = validateCapture(message.capture);
  await memory.set(settled);
  return settled;
}

chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (!message || sender.id !== chrome.runtime.id) return;
  if (sender.url === popup && !sender.tab) {
    void fromPopup(message).then(respond, error => respond({ error: error.message === "unsupported_page" ? error.message : "unavailable" }));
    return true;
  }
  if (message.type === "picked" && sender.tab && web(sender.url)) {
    void picked(message, sender).then(respond, () => respond({ status: "failed" }));
    return true;
  }
});
