import { sha256 } from "./bridge-family.js";
import { documentKindName, createLatexTree, latexMain } from "./latex-model.js";
import { applyLatexNative, applyLatexProfile, instantiateLatex, profileTokens, toWordProfile, validateStudioTemplate } from "./template-studio-model.js";
import { setupWordTemplatePreview } from "./word-template-preview.js";

const get = id => document.getElementById("studio-template-" + id);
const fields = ["body", "heading", "bodySize", "headingSize", "spacing", "accent", "top", "right", "bottom", "left"];
const margins = fields.slice(-4);
const text = (tag, value) => Object.assign(document.createElement(tag), { textContent: value });

function fontAvailable(font) {
  if (!font || /^(serif|sans-serif|monospace)$/i.test(font)) return true;
  const context = document.createElement("canvas").getContext("2d");
  if (!context) return true;
  const sample = "WWmmmmIIIii1234";
  return ["serif", "monospace"].some(fallback => {
    context.font = "18px " + fallback;
    const width = context.measureText(sample).width;
    context.font = '18px "' + font.replace(/["\\]/g, "") + '", ' + fallback;
    return width !== context.measureText(sample).width;
  });
}

function profileDraft(template, draft, mode) {
  const profile = toWordProfile(template);
  const tokens = profileTokens(template.kind, template.profile, template.design);
  return { ...draft, studioTemplate: template.id, studioMode: mode, studioProfile: JSON.stringify(profile),
    paper: tokens.paper, orientation: tokens.orientation, tableStyle: profile.tableStyle, header: profile.header,
    footer: profile.footer, pageNumbers: profile.pageNumbers };
}

function latexDraft(template, resource, draft, mode, content, keepExample, replaceCover) {
  let latex = draft ? (mode === "native" ? applyLatexNative(draft.latex, resource.tree, replaceCover)
    : applyLatexProfile(draft.latex, profileTokens(template.kind, template.profile, template.design)))
    : instantiateLatex(resource.tree, content, keepExample);
  if (!draft && mode === "profile") latex = applyLatexProfile(latex, profileTokens(template.kind, template.profile, template.design));
  return { ...draft, name: draft?.name || template.name, latex, studioTemplate: template.id, studioMode: mode };
}

export function setupTemplateStudio({ request, storage, current, capture, project, projectEnabled, available, create, apply, applyAsCopy = () => false,
  report, importWord, download }) {
  const dialog = get("dialog"), file = get("file"), review = get("review"), settings = get("settings");
  const library = get("library"), name = get("name"), status = get("status"), scope = get("scope");
  let chosen = null, working = false, revision = 0, proposal = null;
  const sessionPackages = new Map();
  let showOriginal = true;
  const wordPreview = setupWordTemplatePreview({
    request, viewport: get("word-page"), canvas: get("word-canvas"), status: get("layout-status"),
    previous: get("word-previous"), next: get("word-next"), pages: get("word-pages"),
    fallback(message) {
      showOriginal = false;
      refreshPreview();
      get("layout-status").textContent = message + " Showing the extracted design sample.";
    },
  });

  function refreshPreview() {
    const word = chosen?.template.kind === "word";
    const original = word && showOriginal;
    get("preview-title").textContent = original ? "Original Word pages" : "Design sample";
    get("preview-toggle").hidden = !word;
    get("preview-toggle").textContent = original ? "Show design sample" : "Show Word pages";
    get("layout-status").hidden = !word;
    get("preview").hidden = Boolean(original);
    if (original) void wordPreview.show(chosen.resource.original);
    else wordPreview.clear();
  }

  function busy(value) {
    working = value;
    for (const node of dialog.querySelectorAll("[data-template-action]")) node.disabled = value;
    get("drop").setAttribute("aria-busy", String(value));
  }

  function showStatus(message, error = false) {
    status.textContent = message;
    status.toggleAttribute("data-error", error);
  }

  async function drawLibrary() {
    const rows = await storage.listStudioTemplates(project());
    const category = get("category").value;
    library.replaceChildren();
    for (const kind of ["word", "latex"].filter(kind => !category || kind === category)) {
      const group = rows.filter(item => item.kind === kind);
      if (!group.length) continue;
      const heading = text("h3", documentKindName(kind));
      library.append(heading);
      for (const template of group) {
        const button = text("button", template.name);
        button.type = "button";
        button.className = "button button-outline studio-template-item";
        const detail = text("small", [template.projectId ? "Project" : "Personal", template.default && "Default"].filter(Boolean).join(" · "));
        button.append(detail);
        button.setAttribute("aria-pressed", String(chosen?.template.id === template.id));
        button.onclick = async () => {
          try {
            chosen = await storage.readStudioTemplate(template.id);
            showOriginal = true;
            proposal = null;
            drawSelection();
            await drawLibrary();
          } catch (error) { showStatus(error.message, true); }
        };
        library.append(button);
      }
    }
    if (!library.childElementCount) library.append(text("p", "No saved templates in this view."));
  }

  function drawSelection() {
    review.hidden = !chosen;
    get("proposal").hidden = true;
    refreshPreview();
    if (!chosen) return;
    get("delete-confirm").hidden = true;
    const { template } = chosen;
    const word = template.kind === "word";
    get("word-copy-actions").hidden = !word;
    get("new").textContent = word ? "Create editable MdFlow draft" : "Use for new document";
    const tokens = profileTokens(template.kind, template.profile, template.design);
    get("format").textContent = documentKindName(template.kind) + (template.capabilities.native ? " · Native package ready" : " · Extracted profile");
    name.value = template.name;
    get("mode").replaceChildren(...[
      ...(template.capabilities.native ? [new Option("Native package", "native")] : []),
      ...(template.capabilities.profile ? [new Option("Extracted profile", "profile")] : []),
    ]);
    get("mode").value = template.mode;
    const saved = chosen.saved !== false;
    scope.disabled = saved;
    scope.querySelector('[value="project"]').disabled = !project() || !projectEnabled();
    scope.value = template.projectId ? "project" : "personal";
    for (const id of ["duplicate", "delete", "default"]) get(id).hidden = !saved || template.listed === false;
    get("default").textContent = template.default ? "Clear default" : "Set as default";
    get("save").textContent = saved ? "Save changes" : "Save template";
    settings.hidden = !template.capabilities.profile;
    for (const key of fields) {
      const control = get("field-" + key);
      const margin = margins.includes(key);
      control.closest("label").hidden = template.kind === "latex" && !margin;
      control.value = template.profile[key] ?? "";
      if (margin) {
        control.min = template.kind === "latex" ? ".1" : ".25";
        control.max = template.kind === "latex" ? "4" : "2";
      }
    }
    const fontWarnings = [...new Set([tokens.body, tokens.heading, tokens.title].filter(item => item && !fontAvailable(item)))];
    const diagnostics = [
      ...template.diagnostics,
      ...fontWarnings.map(item => "Font unavailable on this device: " + item),
      ...(template.kind === "latex" ? ["Packages and custom commands are preserved. Their availability is checked when you compile."] : []),
    ];
    get("diagnostics").replaceChildren(...diagnostics.map(item => text("li", item)));
    const extracted = get("extracted");
    extracted.replaceChildren();
    for (const [label, value] of Object.entries({
      "Body font": tokens.body, "Heading font": tokens.heading, "Page": tokens.paper + " · " + tokens.orientation,
      "Margins (inches)": ["top", "right", "bottom", "left"].flatMap(key => tokens[key] != null ? [key + " " + tokens[key]] : []).join(", "),
      "Styles found": template.design.styles && Object.keys(template.design.styles).join(", "),
      "Table styles": template.design.tables && Object.keys(template.design.tables).length,
      "Numbering definitions": template.design.lists?.length,
      "Section layouts": template.design.sections?.length,
      "Main source": template.design.main, "Project files": template.design.paths?.length,
      "Document class": template.design.declarations?.documentclass?.[0]?.value,
      "Packages": template.design.declarations?.usepackage?.map(row => row.value).join(", "),
      "Detected declarations": template.design.declarations && Object.keys(template.design.declarations).join(", "),
    })) if (value) extracted.append(text("dt", label), text("dd", String(value)));
    paintPreview(tokens);
  }

  function paintPreview(tokens) {
    const paper = get("preview");
    for (const [name, value] of Object.entries({
      "studio-body": tokens.body ? '"' + tokens.body.replace(/["\\]/g, "") + '", serif' : "Georgia, serif",
      "studio-heading": tokens.heading ? '"' + tokens.heading.replace(/["\\]/g, "") + '", serif' : "Georgia, serif",
      "studio-ink": /^#[a-f0-9]{6}$/i.test(tokens.accent || "") ? tokens.accent : "#184688",
      "studio-size": Math.max(8, Math.min(18, Number(tokens.bodySize) || 11)) + "pt",
      "studio-leading": Math.max(1, Math.min(2.5, Number(tokens.spacing) || 1.3)),
      "studio-margin": Math.max(7, Math.min(36, Number(tokens.left) * 20 || 20)) + "px",
      "studio-title": Math.max(15, Math.min(40, Number(tokens.titleSize) || 26)) + "pt",
    })) paper.style.setProperty("--" + name, value);
    paper.dataset.orientation = tokens.orientation;
    paper.dataset.tableStyle = tokens.tableStyle || "default";
    get("preview-header").textContent = tokens.header || "Header";
    get("preview-footer").textContent = tokens.footer || "Footer";
    get("preview-number").textContent = tokens.pageNumbers ? "1" : "";
  }

  async function analyze(original) {
    const token = ++revision;
    chosen = proposal = null;
    showOriginal = true;
    drawSelection();
    showStatus("Analyzing template…");
    busy(true);
    try {
      const filename = original.name;
      const word = /\.(?:docx|dotx)$/i.test(filename);
      const latex = /\.(?:tex|zip)$/i.test(filename);
      const date = Date.now();
      if (!word && !latex) throw new Error("Choose a .docx, .dotx, .tex or LaTeX .zip file.");
      if (!original.size || original.size > (word ? 10 : 24) * 1024 * 1024) throw new Error("The template exceeds its size limit.");
      let tree, analysis;
      if (word) analysis = await (await request("template-studio/word", original)).json();
      else {
        tree = /\.zip$/i.test(filename) ? await (await request("latex/import", original, undefined, "application/zip")).json()
          : createLatexTree([{ path: filename, data: new TextDecoder("utf-8", { fatal: true }).decode(await original.arrayBuffer()) }], filename, true);
        analysis = await (await request("template-studio/latex", tree)).json();
      }
      const sourceFingerprint = await sha256(await original.arrayBuffer());
      if (word && sourceFingerprint !== analysis.sourceFingerprint) throw new Error("The analyzed file did not match the original template.");
      if (token !== revision) return;
      chosen = { template: validateStudioTemplate({ ...analysis, id: crypto.randomUUID(), sourceFingerprint, projectId: null,
        name: filename.replace(/\.[^.]+$/, "").trim().slice(0, 100) || "Imported template", createdAt: date, updatedAt: date,
        mode: analysis.capabilities.native ? "native" : "profile" }), resource: { original, filename, tree }, saved: false };
      drawSelection();
      showStatus("Review the preview, then apply or save.");
    } catch (error) { if (token === revision) showStatus(error.message, true); }
    finally { if (token === revision) busy(false); }
  }

  async function configured() {
    const original = chosen.template;
    const template = { ...original, name: name.value.trim(), mode: get("mode").value };
    if (chosen.saved === false) template.projectId = scope.value === "project" ? project() : null;
    if (template.kind === "word") {
      const profile = { ...original.profile, name: template.name.slice(0, 60) };
      for (const key of fields) profile[key] = get("field-" + key).value;
      template.profile = await (await request("template/validate", profile)).json();
    } else if (template.capabilities.profile) {
      const values = margins.flatMap(key => {
        const value = get("field-" + key).value;
        if (!value) return [];
        if (!Number.isFinite(Number(value)) || Number(value) < .1 || Number(value) > 4) throw new Error("Use LaTeX margins from 0.1 to 4 inches.");
        return [[key, Number(value)]];
      });
      if (!values.length) throw new Error("Enter at least one LaTeX margin.");
      template.profile = Object.fromEntries(values);
    }
    return validateStudioTemplate(template);
  }

  async function persist(template, listed) {
    const { resource, saved } = chosen;
    const different = saved !== false && (chosen.template.name !== template.name || chosen.template.mode !== template.mode ||
      JSON.stringify(chosen.template.profile) !== JSON.stringify(template.profile));
    if (saved !== false && !different && listed === undefined) return template;
    const next = { ...template, listed: listed ?? template.listed ?? false };
    const savedTemplate = await storage.saveStudioTemplate(next, saved === false ? resource : null, saved === false ? null : chosen.template.updatedAt);
    chosen = { template: savedTemplate, resource };
    return savedTemplate;
  }

  async function persistApplication(template) {
    if (!projectEnabled() && (chosen.saved === false || JSON.stringify(template.profile) !== JSON.stringify(chosen.template.profile))) {
      const copy = { ...template, id: crypto.randomUUID(), listed: false, default: false, projectId: null, documentOwned: true };
      sessionPackages.set(copy.id, { template: copy, resource: chosen.resource });
      return copy;
    }
    if (chosen.saved === false) return persist({ ...template, documentOwned: true });
    const { resource } = chosen;
    if (JSON.stringify(template.profile) === JSON.stringify(chosen.template.profile)) return template;
    const date = Date.now();
    return storage.saveStudioTemplate({ ...template, id: crypto.randomUUID(), listed: false, default: false, documentOwned: true,
      createdAt: date, updatedAt: date }, resource);
  }

  async function task(action) {
    if (working) return;
    busy(true);
    try { await action(); }
    catch (error) { showStatus(error.message, true); }
    finally { busy(false); }
  }

  function openProposal(action) {
    const tab = current();
    if (action === "apply" && (!tab || !["word", "latex"].includes(tab.kind))) {
      showStatus("Open a Word or LaTeX document to apply a template.", true);
      return;
    }
    const template = chosen.template;
    const crossFormat = action === "apply" && tab.kind !== template.kind;
    const copy = action === "apply" && applyAsCopy(tab);
    proposal = { action, tab, generation: tab?.generation, crossFormat, copy };
    const native = !crossFormat && get("mode").value === "native";
    get("apply-copy").textContent = action === "new" ? "Create a new document with this template."
      : copy ? "Create a styled copy from the editable Word content. The copy may omit layout and objects held in the original Word package."
      : crossFormat ? "Only portable design settings are applied. Review the result in the destination editor."
      : native && template.kind === "latex" ? "Review the new preamble and body. Existing source files are kept. Package and class changes can affect compilation."
      : native && template.kind === "word" ? "The Word preview uses the extracted profile. DOCX export uses the validated native layout. Your existing body, including any cover content, is kept."
      : "The document content is kept. Review the extracted settings before applying.";
    const newLatex = action === "new" && template.kind === "latex";
    const newWord = action === "new" && template.kind === "word";
    get("example-field").hidden = !newLatex && !newWord;
    get("keep-example").checked = newLatex;
    get("body-field").hidden = true;
    get("new-body").value = "";
    get("cover-field").hidden = action !== "apply" || template.kind !== "latex" || crossFormat || !native;
    get("replace-cover").checked = false;
    get("apply-source").hidden = !native || template.kind !== "latex";
    get("apply-source-text").textContent = !get("apply-source").hidden ? latexMain(chosen.resource.tree).data : "";
    get("confirm").textContent = action === "new" ? "Create document" : copy ? "Create styled copy" : "Apply template";
    get("proposal").hidden = false;
    renderSourceProposal();
    get("confirm").focus();
  }

  function renderSourceProposal() {
    if (!proposal || get("apply-source").hidden) return;
    const { template, resource } = chosen;
    try {
      const draft = latexDraft(template, resource, proposal.action === "apply" ? capture("latex") : null,
        "native", get("new-body").value, get("keep-example").checked, get("replace-cover").checked);
      get("apply-source-text").textContent = latexMain(draft.latex).data;
      get("confirm").disabled = false;
    } catch (error) {
      get("apply-source-text").textContent = error.message;
      get("apply-source").open = true;
      get("confirm").disabled = true;
    }
  }

  async function applyProposal() {
    if (!proposal || !chosen) return;
    const { action, tab, generation, crossFormat, copy } = proposal;
    const template = await configured();
    const kind = action === "apply" ? tab.kind : template.kind;
    const mode = crossFormat ? "profile" : template.mode;
    const assertCurrent = () => {
      if (action === "apply" && (current() !== tab || tab.generation !== generation)) throw new Error("The current document changed. Review the template again.");
    };
    assertCurrent();
    const existing = action === "apply" ? capture(kind) : null;
    let draft;
    if (kind === "latex") draft = latexDraft(template, chosen.resource, existing, mode, get("new-body").value,
      get("keep-example").checked, get("replace-cover").checked);
    else {
      const starter = action === "new" && get("keep-example").checked ? await importWord(chosen.resource) : {};
      draft = profileDraft(template, existing ?? { html: "<p></p>", name: template.name, ...starter }, mode);
    }
    assertCurrent();
    const saved = await persistApplication(template);
    draft.studioTemplate = saved.id;
    assertCurrent();
    if (copy) {
      const styled = { ...draft, name: draft.name.slice(0, 135) + " (styled copy)", imported: false, originalName: undefined };
      if (!await create(kind, styled)) throw new Error("The styled copy could not be opened.");
    } else if (action === "apply") await apply(tab, draft, assertCurrent);
    else if (!await create(kind, draft)) throw new Error("The new document could not be opened.");
    dialog.close();
    report(action === "apply" && !copy ? "Template applied." : "Document created from template.");
  }

  async function open() {
    if (!available()) { report("Open MdFlow with its local launcher to use Template Studio.", true); return; }
    get("settings").open = false;
    showStatus("");
    if (!dialog.open) dialog.showModal();
    await drawLibrary();
    drawSelection();
  }

  get("close").onclick = () => dialog.close();
  dialog.addEventListener("close", () => { revision++; busy(false); proposal = null; chosen = null; wordPreview.clear(); });
  get("browse").onclick = () => file.click();
  file.onchange = () => { if (file.files[0]) void analyze(file.files[0]); file.value = ""; };
  get("drop").ondragover = event => { event.preventDefault(); event.dataTransfer.dropEffect = "copy"; };
  get("drop").ondrop = event => {
    event.preventDefault();
    if (event.dataTransfer.files.length === 1) void analyze(event.dataTransfer.files[0]);
    else showStatus("Drop one template file at a time.", true);
  };
  get("category").onchange = () => void drawLibrary();
  get("mode").onchange = () => { get("proposal").hidden = true; proposal = null; };
  get("preview-toggle").onclick = () => { showOriginal = !showOriginal; refreshPreview(); };
  get("word-copy").onclick = () => {
    if (chosen?.template.kind !== "word") return;
    const extension = /.dotx$/i.test(chosen.resource.filename) ? "dotx" : "docx";
    download(chosen.resource.original, (name.value.trim() || chosen.template.name) + " - copy", extension);
  };
  get("save").onclick = () => void task(async () => {
    await persist(await configured(), true);
    drawSelection();
    await drawLibrary();
    showStatus("Template saved.");
  });
  get("duplicate").onclick = () => void task(async () => {
    const date = Date.now();
    const { resource } = chosen;
    const next = { ...chosen.template, id: crypto.randomUUID(), name: (chosen.template.name.slice(0, 92) + " copy"),
      default: false, listed: true, createdAt: date, updatedAt: date };
    chosen = { template: await storage.saveStudioTemplate(next, resource), resource };
    drawSelection();
    await drawLibrary();
    showStatus("Template duplicated.");
  });
  get("delete").onclick = () => {
    get("delete-confirm").hidden = false;
    get("delete-do").focus();
  };
  get("delete-cancel").onclick = () => { get("delete-confirm").hidden = true; get("delete").focus(); };
  get("delete-do").onclick = () => void task(async () => {
    await storage.saveStudioTemplate({ ...chosen.template, listed: false, default: false }, null, chosen.template.updatedAt);
    chosen = null;
    drawSelection();
    await drawLibrary();
    showStatus("Template removed from the library.");
  });
  get("default").onclick = () => void task(async () => {
    const { template, resource } = chosen;
    chosen = { template: await storage.saveStudioTemplate({ ...template, default: !template.default }, null, template.updatedAt), resource };
    drawSelection();
    await drawLibrary();
    showStatus(chosen.template.default ? "Default template set." : "Default template cleared.");
  });
  get("new").onclick = () => openProposal("new");
  get("apply").onclick = () => openProposal("apply");
  get("keep-example").onchange = () => {
    get("body-field").hidden = get("keep-example").checked || chosen.template.kind !== "latex";
    renderSourceProposal();
  };
  get("new-body").oninput = get("replace-cover").onchange = renderSourceProposal;
  get("cancel").onclick = () => { get("proposal").hidden = true; proposal = null; };
  get("confirm").onclick = () => void task(applyProposal);
  settings.oninput = () => {
    if (!chosen) return;
    if (showOriginal) { showOriginal = false; refreshPreview(); }
    const profile = { ...chosen.template.profile };
    for (const key of chosen.template.kind === "word" ? fields : margins) {
      const value = get("field-" + key).value;
      if (value || chosen.template.kind === "word") profile[key] = chosen.template.kind === "word" ? value : Number(value);
    }
    paintPreview(profileTokens(chosen.template.kind, profile, chosen.template.design));
  };
  return { open: () => void open().catch(error => report(error.message, true)),
    packageFor: id => sessionPackages.get(id) ?? storage.readStudioTemplate(id),
    async rememberApplied(ids) {
      for (const id of ids) {
        const saved = sessionPackages.get(id);
        if (!saved) continue;
        await storage.saveStudioTemplate({ ...saved.template, documentOwned: true, projectId: null, listed: false, default: false }, saved.resource);
        sessionPackages.delete(id);
      }
    },
    async preserveApplied(ids) {
      for (const id of ids) {
        const saved = await storage.readStudioTemplate(id);
        if (saved?.template.projectId || saved?.template.documentOwned) sessionPackages.set(id, saved);
      }
    },
    async defaultDraft(kind, projectId, draft) {
      const selections = await storage.listStudioTemplates(projectId);
      const selection = selections.find(row => row.kind === kind && row.default);
      if (!selection) return null;
      const { template, resource } = await storage.readStudioTemplate(selection.id);
      return kind === "word" ? profileDraft(template, draft, template.mode) : latexDraft(template, resource, null, template.mode, "", true, false);
    },
  };
}
