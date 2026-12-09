import { sanitizeClipboard, renderClipboardMarkdown } from "../../app/web/smart-paste.js";
import { renderPreview } from "./preview.js";

const el = id => document.getElementById(id);
const call = (type, fields) => chrome.runtime.sendMessage({ type, ...fields });
const connection = el("connection"), name = el("name"), text = el("text"), source = el("source");
let capture, requestId;
let capturing = false;
let usedCaptureControl = false;
const messages = {
  completed: "Completed in MdFlow.", pending: "Sent for review. Choose a destination in MdFlow.",
  running: "MdFlow is processing the approved request.", denied: "The request was denied in MdFlow.",
  conflict: "The destination changed. Review a new request in MdFlow.", cancelled: "The request was cancelled.",
  expired: "The review expired.", not_found: "This review is no longer available.",
  invalid_request: "Check the title and keep the content below 60,000 characters.",
  queue_full: "MdFlow’s review queue is full.", host_missing: "Native host is not registered.",
  unauthorized: "Pair this extension ID in MdFlow.", unavailable: "Open MdFlow and enable integrations.",
  bridge_unavailable: "The native bridge is unavailable.", incompatible_version: "Update the extension or native host.",
  too_large: "Capture a smaller selection.", empty_selection: "Select visible text or choose a supported block.",
  unsupported_page: "Open a regular web page to capture content.",
};

const connectionStates = {
  completed: ["Connected", ""],
  host_missing: ["Setup needed", "Register the browser in MdFlow to send captures."],
  unauthorized: ["Pairing needed", "Add this browser in MdFlow’s Integrations settings."],
  unavailable: ["Desktop offline", "Open MdFlow and turn on integrations."],
  incompatible_version: ["Update needed", "Update the extension or the MdFlow native host."],
};

function show(status, error = true) {
  el("status").textContent = messages[status] || "The capture could not be completed.";
  el("status").toggleAttribute("data-error", error);
  el("status").scrollIntoView({ block: "nearest" });
}

function editSource(editing, focus = true) {
  const toggle = el("edit-source");
  el("source-editor").hidden = !editing;
  el("rendered").hidden = editing;
  toggle.setAttribute("aria-expanded", String(editing));
  toggle.textContent = editing ? "Preview Markdown" : "Edit Markdown";
  if (!editing) renderPreview(el("rendered"), text.value);
  if (focus) (editing ? text : toggle).focus({ preventScroll: !editing });
}

function present(result, saved, receipt, focus = false) {
  if (!result?.capture) { if (result?.error) show(result.error); return; }
  capture = result.capture;
  const cleaned = sanitizeClipboard(capture.html);
  let body = cleaned ? renderClipboardMarkdown(cleaned, []) : "";
  const warnings = [...capture.warnings];
  if (!body?.trim()) {
    body = capture.plain;
    warnings.push("Plain-text fallback. Some formatting was unavailable.");
  }
  if (body.length > 60000) {
    body = capture.plain;
    warnings.push("Formatted output exceeded the preview limit.");
  }
  requestId = saved?.requestId || crypto.randomUUID();
  name.value = saved?.name ?? (capture.title || "Web clipping");
  text.value = saved?.text ?? body;
  source.checked = saved?.include ?? true;
  el("source-label").textContent = "Include source · " + new URL(capture.url).hostname;
  const captured = new Date(capture.capturedAt);
  el("captured-at").dateTime = captured.toISOString();
  el("captured-at").textContent = captured.toLocaleDateString(undefined, { month: "short", day: "numeric" });
  el("captured-at").title = captured.toLocaleString();
  el("warning-box").hidden = !warnings.length;
  el("warnings").textContent = warnings.join(" ");
  el("draft").hidden = false;
  el("empty").hidden = true;
  el("capture-footer").hidden = false;
  el("receipt").hidden = !receipt;
  name.removeAttribute("aria-invalid");
  text.removeAttribute("aria-invalid");
  editSource(false, false);
  if (receipt) show("pending", false);
  else el("status").textContent = "";
  if (focus) name.focus({ preventScroll: true });
}

function proposal() {
  return { name: name.value.trim(), text: text.value, include: source.checked, requestId, captureId: capture.captureId };
}

async function checkConnection() {
  const retry = el("recheck");
  const startedWithFocus = document.activeElement === retry;
  retry.disabled = true;
  el("connection-state").dataset.state = "checking";
  connection.textContent = "Checking…";
  try {
    const result = await call("status");
    const [label, detail] = connectionStates[result?.status] || ["Bridge unavailable", "Retry the connection, or copy or download the capture."];
    connection.textContent = label;
    el("connection-state").dataset.state = detail ? "offline" : "ready";
    el("connection-help").hidden = !detail;
    el("connection-detail").textContent = detail;
    if (!detail && startedWithFocus && [retry, document.body].includes(document.activeElement)) el("selection").focus();
  } catch {
    connection.textContent = "Bridge unavailable";
    el("connection-state").dataset.state = "offline";
    el("connection-help").hidden = false;
    el("connection-detail").textContent = "Retry the connection, or copy or download the capture.";
  } finally {
    retry.disabled = false;
    if (startedWithFocus && !el("connection-help").hidden && document.activeElement === document.body) retry.focus();
  }
}

el("recheck").onclick = checkConnection;
el("edit-source").onclick = () => editSource(el("source-editor").hidden);
for (const mode of ["selection", "pick"]) el(mode).onclick = async () => {
  if (capturing) return;
  usedCaptureControl = capturing = true;
  el("capture-body").setAttribute("aria-busy", "true");
  try {
    const result = await call(mode);
    if (result?.picking) window.close();
    else present(result, null, null, true);
  } catch { show("bridge_unavailable"); }
  finally { capturing = false; el("capture-body").removeAttribute("aria-busy"); }
};
for (const field of [name, text, source]) field.addEventListener("input", () => {
  field.removeAttribute("aria-invalid");
  requestId = crypto.randomUUID();
  void call("save", proposal()).catch(() => {});
});
el("send").onclick = async () => {
  const button = el("send");
  if (!name.value.trim() || !text.value.trim()) {
    const field = name.value.trim() ? text : name;
    if (field === text) editSource(true, false);
    field.setAttribute("aria-invalid", "true");
    el("status").textContent = field === name ? "Enter a title to send this capture." : "Add Markdown to send this capture.";
    el("status").setAttribute("data-error", "");
    field.focus();
    return;
  }
  button.disabled = true;
  const label = button.querySelector("span");
  label.textContent = "Sending…";
  try {
    const result = await call("send", proposal());
    const sent = ["pending", "running", "completed"].includes(result?.status);
    show(result?.status || result?.error, !sent);
    if (sent) el("receipt").hidden = false;
  } catch { show("bridge_unavailable"); }
  finally { button.disabled = false; label.textContent = "Send for review"; }
};
el("receipt").onclick = async () => {
  try {
    const { status } = await call("receipt");
    show(status, !["pending", "running", "completed"].includes(status));
  } catch { show("bridge_unavailable"); }
};
function markdown() {
  return text.value + (source.checked ? "\n\n---\nSource: <" + capture.url.replace(/[<>]/g, encodeURIComponent) +
    "> · Captured " + new Date(capture.capturedAt).toISOString() + "\n" : "");
}
el("copy").onclick = async () => {
  try { await navigator.clipboard.writeText(markdown()); el("status").removeAttribute("data-error"); el("status").textContent = "Markdown copied."; }
  catch { editSource(true); text.select(); el("status").textContent = "Use Ctrl+C to copy the selected Markdown."; }
};
el("download").onclick = () => {
  const url = URL.createObjectURL(new Blob([markdown()], { type: "text/markdown" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = "MdFlow clipping.md";
  link.click();
  el("status").removeAttribute("data-error");
  el("status").textContent = "Markdown download started.";
  setTimeout(() => URL.revokeObjectURL(url), 5000);
};
void call("state").then(result => {
  if (!usedCaptureControl && result) present(result, result.draft, result.receipt);
}).catch(() => show("bridge_unavailable"));
void checkConnection();
