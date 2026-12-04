import { unzipSync, zipSync, strFromU8, strToU8 } from "fflate";
import { parser } from "@lezer/markdown";

const formats = {
  docx: ["Word", "docx"], pdf: ["PDF", "pdf"], html: ["HTML", "html"], markdown: ["Markdown", "md"],
  text: ["Plain text", "txt"], rtf: ["Rich text", "rtf"], odt: ["OpenDocument text", "odt"],
};
const extensions = { docx: "docx", pdf: "pdf", html: "html", htm: "html", md: "markdown", markdown: "markdown", txt: "text", rtf: "rtf", odt: "odt" };
const wordFormats = new Set(["pdf", "rtf", "odt"]);
const rewritable = new Set(["markdown", "html"]);
const get = id => document.getElementById(id);
const megabyte = 1024 ** 2;

function markdownBullets(text, character) {
  if (character === "-") return text;
  const replace = [];
  parser.parse(text).iterate({ enter(node) {
    if (node.name === "ListMark" && /^[-*+]$/.test(text.slice(node.from, node.to))) replace.push(node.from);
  } });
  if (!replace.length) return text;
  const parts = []; let from = 0;
  for (const index of replace) { parts.push(text.slice(from, index), character); from = index + 1; }
  parts.push(text.slice(from));
  return parts.join("");
}

function imageAttachments(files) {
  const images = Object.create(null);
  for (const [name, bytes] of Object.entries(files)) {
    if (!/^images\/[a-f0-9]+\.(?:png|jpg)$/.test(name)) continue;
    let binary = "";
    for (let index = 0; index < bytes.length; index += 8192) binary += String.fromCharCode(...bytes.subarray(index, index+8192));
    images[name] = `data:image/${name.endsWith(".png") ? "png" : "jpeg"};base64,${btoa(binary)}`;
  }
  return images;
}

async function droppedFiles(event) {
  const entries = Array.from(event.dataTransfer.items, item => item.webkitGetAsEntry?.()).filter(Boolean);
  if (!entries.length || entries.every(entry => entry.isFile)) return Array.from(event.dataTransfer.files);
  const files = [];
  const read = async entry => {
    if (files.length >= 101) return;
    if (entry.isFile) { files.push(await new Promise((resolve, reject) => entry.file(resolve, reject))); return; }
    const children = entry.createReader();
    for (;;) {
      const batch = await new Promise((resolve, reject) => children.readEntries(resolve, reject));
      if (!batch.length) return;
      for (const child of batch) await read(child);
      if (files.length >= 101) return;
    }
  };
  for (const entry of entries) await read(entry);
  return files;
}

export function setupConverter({ request, checkServer, save, fileMode, canPrint, canUseWord, handoff }) {
  const area = get("converter-drop"), input = get("converter-file"), folder = get("converter-folder"), choose = get("converter-open");
  const output = get("converter-output"), submit = get("converter-submit"), zip = get("converter-zip"), list = get("converter-queue");
  const status = get("converter-status"), hint = get("converter-hint");
  const rows = [];
  let busy = false;
  const mode = () => output.value === "markdown" && get("converter-images").value === "zip" ? "markdown-zip" : output.value;

  function message(text, failed = false) {
    status.textContent = text;
    status.toggleAttribute("data-error", failed);
  }

  function button(text, fn, disabled = false) {
    const result = document.createElement("button");
    result.type = "button";
    result.className = "button button-quiet";
    result.textContent = text;
    result.disabled = disabled;
    result.onclick = fn;
    return result;
  }

  function render() {
    get("converter-results").hidden = !rows.length;
    const ready = rows.filter(row => row.result);
    zip.disabled = !ready.length || busy;
    get("converter-file-name").hidden = !rows.length;
    get("converter-file-name").textContent = `${rows.length} ${rows.length === 1 ? "file" : "files"} in queue`;
    list.replaceChildren(...rows.map(row => {
      const item = document.createElement("li"), info = document.createElement("div"), title = document.createElement("strong");
      const details = document.createElement("small"), actions = document.createElement("div");
      item.className = "conversion-row";
      title.textContent = row.file.name;
      const size = row.file.size >= megabyte ? `${(row.file.size / megabyte).toFixed(1)} MB` : `${Math.max(1, Math.round(row.file.size/1024))} KB`;
      details.textContent = `${row.source ? formats[row.source][0] : "Unsupported file"} · ${size} · ${row.status}`;
      info.append(title, details);
      actions.className = "conversion-actions";
      if (row.result) {
        actions.append(button("Download", () => save(row.result, row.base, row.ext)));
        for (const [label, target] of [["Open in Word editor", "word"], ["Edit as Markdown", "markdown"]]) {
          actions.append(button(label, async () => {
            try {
              let result = row.result, images = {};
              if (row.format === "markdown-zip") {
                const files = unzipSync(new Uint8Array(await result.arrayBuffer()));
                images = imageAttachments(files);
                result = new Blob([files["document.md"]], { type: "text/markdown" });
              }
              await handoff(result, row.format, row.base, target, images);
            } catch (error) { message(error.message, true); }
          }));
        }
      } else if (row.retry) actions.append(button("Retry", () => convertRows([row]), busy));
      actions.append(button("Remove", () => { rows.splice(rows.indexOf(row), 1); refresh(); }, busy));
      item.append(info, actions);
      return item;
    }));
  }

  function refresh() {
    const previous = output.value;
    const valid = rows.filter(row => !row.invalid);
    const options = Object.entries(formats).filter(([key]) => (rewritable.has(key) ? valid.length > 0 : valid.some(row => row.source !== key)) &&
      (key !== "pdf" || canPrint() || (canUseWord() && valid.some(row => row.source === "docx"))));
    const keys = options.map(([key]) => key);
    if (Array.from(output.options, option => option.value).join() !== keys.join()) {
      output.replaceChildren(...(options.length ? options.map(([key, [label, ext]]) => new Option(`${label} (.${ext})`, key)) : [new Option("Choose files first", "")]));
      if (keys.includes(previous)) output.value = previous;
      else if (valid.length && valid.every(row => row.source === "pdf")) output.value = "text";
    }
    output.disabled = !options.length || busy;
    choose.disabled = folder.disabled = get("converter-folder-open").disabled = busy;
    submit.disabled = !output.value || busy || fileMode;
    const reflows = valid.some(row => row.source !== "docx" || !canUseWord());
    const pdfSettings = output.value === "pdf" && reflows;
    for (const id of ["paper", "orientation", "margin", "numbers"]) get(`converter-${id}-row`).hidden = !pdfSettings;
    for (const id of ["headings", "bullets", "images"]) get(`converter-${id}-row`).hidden = output.value !== "markdown";
    get("converter-fragment-row").hidden = output.value !== "html";
    const native = wordFormats.has(output.value) && valid.some(row => row.source === "docx") && canUseWord();
    hint.textContent = native ? "Eligible DOCX files keep their original layout through Microsoft Word." :
      valid.some(row => row.source === "pdf") ? "PDF conversion extracts selectable text. Scanned pages need OCR first." : "";
    render();
  }

  function add(files) {
    if (!files.length || busy) return;
    for (const file of files.slice(0, Math.max(0, 100 - rows.length))) {
      const extension = file.name.split(".").pop().toLowerCase();
      const source = file.name.includes(".") && Object.hasOwn(extensions, extension) ? extensions[extension] : null;
      const problem = !source ? "Unsupported format" : !file.size || file.size > 10*megabyte ? "Choose a nonempty file up to 10 MB" : "";
      rows.push({ file, source, status: problem || "Ready", invalid: Boolean(problem) });
    }
    message(fileMode ? "Open the app from its Windows launcher to convert files." : rows.length === 100 ? "Up to 100 files can be queued. Remove files to add more." : "", fileMode);
    refresh();
  }

  function resultName(file, extension, row) {
    let stem = Array.from(file.replace(/\.[^.]+$/, "").replace(/[<>:"/\\|?*\u0000-\u001f]/g, "-").replace(/[. ]+$/g, "")).slice(0, 84).join("") || "Document";
    if (/^(con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])(?:\.|$)/i.test(stem)) stem = `_${stem}`;
    const used = new Set(rows.filter(item => item !== row && item.result).map(item => `${item.base}.${item.ext}`.toLowerCase()));
    let name = stem;
    for (let index = 2; used.has(`${name}.${extension}`.toLowerCase()); index++) name = `${stem} (${index})`;
    return name;
  }

  function outputSettings(target) {
    const params = new URLSearchParams();
    if (target === "pdf") {
      params.set("paper", get("converter-paper").value);
      params.set("orientation", get("converter-orientation").value);
      params.set("margin", get("converter-margin").value);
      if (get("converter-numbers").checked) params.set("pageNumbers", "1");
    }
    if (target === "markdown" || target === "markdown-zip") {
      params.set("headings", get("converter-headings").value);
      params.set("bullet", get("converter-bullets").value);
      if (target === "markdown") params.set("embeddedImages", "1");
    }
    if (target === "html" && get("converter-fragment").value === "fragment") params.set("fragment", "1");
    return params;
  }

  async function convertRows(selected) {
    if (busy || !output.value) return;
    busy = true;
    refresh();
    const target = mode();
    const settings = outputSettings(target);
    const signature = `${target}?${settings}`;
    const bullets = settings.get("bullet");
    try {
      await checkServer();
      let complete = 0;
      for (const row of selected) {
        if (row.invalid) continue;
        row.result = null;
        row.retry = false;
        if (row.source === target && !rewritable.has(target)) { row.status = "Already in this format"; continue; }
        row.status = "Converting…";
        render();
        const params = new URLSearchParams(settings);
        params.set("input", row.source);
        params.set("output", target);
        params.set("title", row.file.name.replace(/\.[^.]+$/, ""));
        try {
          const response = await request(`convert-file?${params}`, row.file, undefined, "application/octet-stream");
          const space = 150*megabyte - rows.reduce((total, item) => total + (item.result?.size || 0), 0);
          if (Number(response.headers.get("Content-Length")) > space) throw new Error("Download and remove finished files to free queue space.");
          let result = await response.blob();
          if (target === "markdown" && bullets !== "-") result = new Blob([markdownBullets(await result.text(), bullets)], {type:"text/markdown"});
          if (target === "markdown-zip" && bullets !== "-") {
            const files = unzipSync(new Uint8Array(await result.arrayBuffer()));
            files["document.md"] = strToU8(markdownBullets(strFromU8(files["document.md"]), bullets));
            result = new Blob([zipSync(files, {level: 0})], {type:"application/zip"});
          }
          row.ext = target === "markdown-zip" ? "zip" : formats[target][1];
          row.base = resultName(row.file.name, row.ext, row);
          row.result = result;
          row.format = target;
          row.settings = signature;
          const warnings = [];
          if (response.headers.get("X-Conversion-Mode") === "content") warnings.push("formatting may differ");
          const equations = Number(response.headers.get("X-Equation-Warnings"));
          if (equations) warnings.push(equations + (equations === 1 ? " equation kept as TeX" : " equations kept as TeX"));
          row.status = warnings.length ? "Ready · " + warnings.join(", ") : "Ready to download";
          complete++;
        } catch (error) { row.status = error.message; row.retry = true; }
        render();
      }
      message(`${complete} ${complete === 1 ? "file" : "files"} converted.`);
      if (rows.length === 1 && selected[0]?.result) save(selected[0].result, selected[0].base, selected[0].ext);
    } catch (error) { message(error.message, true); }
    finally { busy = false; refresh(); }
  }

  choose.onclick = () => input.click();
  get("converter-folder-open").onclick = () => folder.click();
  for (const picker of [input, folder]) picker.onchange = () => { add(Array.from(picker.files)); picker.value = ""; };
  area.ondragover = event => { if (event.dataTransfer.types.includes("Files")) { event.preventDefault(); area.setAttribute("data-dragging", ""); } };
  area.ondragleave = event => { if (!area.contains(event.relatedTarget)) area.removeAttribute("data-dragging"); };
  area.ondrop = async event => {
    event.preventDefault(); area.removeAttribute("data-dragging");
    try { add(await droppedFiles(event)); } catch { message("This folder could not be read. Try choosing it with the folder button.", true); }
  };
  output.onchange = refresh;
  get("converter-form").onsubmit = event => {
    event.preventDefault();
    const target = mode();
    const signature = `${target}?${outputSettings(target)}`;
    const pending = rows.filter(row => !row.invalid && (!row.result || row.settings !== signature));
    if (pending.length) convertRows(pending);
    else message("The results for these settings are ready to download.");
  };
  zip.onclick = async () => {
    zip.disabled = true;
    try {
      const files = Object.create(null);
      for (const row of rows.filter(item => item.result)) files[`${row.base}.${row.ext}`] = new Uint8Array(await row.result.arrayBuffer());
      const archive = zipSync(files, { level: 0 });
      save(new Blob([archive], { type: "application/zip" }), "Converted documents", "zip");
    } catch { message("The ZIP could not be created. Download the files individually.", true); }
    finally { zip.disabled = false; }
  };
  return { refresh, choose: () => input.click(), focus: () => choose.focus() };
}
