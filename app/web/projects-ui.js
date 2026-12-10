import { confirmWorkspace } from "./workspace-ui.js";
import { archiveSummary, exportArchive, inspectArchive } from "./project-archive.js";
import { presetSettings, publishingPreset } from "./project-model.js";

const get = id => document.getElementById(id);
const option = (label, value) => new Option(label, value);
const defaults = { template: "modern", paper: "Letter", orientation: "portrait", tableStyle: "",
  header: "", footer: "", pageNumbers: false, toc: false };

export function setupProjects({ storage, enabled, request, open, selectProject, current, refreshDocuments,
  flush, documentRow, templates, report, download, apply, currentSettings, setBusy }) {
  const form = get("project-form");
  const dialog = get("project-dialog");
  const rail = get("project-list");
  let catalog = { projects: [], presets: [], assignments: {} };
  let refreshing = 0;
  let railKey;

  async function refresh() {
    const token = ++refreshing;
    const next = enabled() ? await storage.listProjects() : { projects: [], presets: [], assignments: {} };
    if (token === refreshing) catalog = next;
  }

  function find(id) { return catalog.projects.find(row => row.id === id); }
  function assigned(id) { return Object.hasOwn(catalog.assignments, id) ? catalog.assignments[id] : null; }
  function defaultFor(id) {
    return catalog.presets.find(row => row.id === find(id)?.defaultPreset);
  }

  function render() {
    const active = current();
    get("project-controls").hidden = !active || !find(active);
    get("project-privacy").hidden = enabled();
    const preset = defaultFor(active);
    get("project-template-warning").hidden = !preset || !preset.template.startsWith("custom-") || Boolean(templates.get(preset.template));
    for (const id of ["project-add", "project-import", "project-manage", "presets-manage"]) get(id).disabled = !enabled();
    get("publish-preset").disabled = !catalog.presets.length;
    const key = JSON.stringify([active, catalog.projects, catalog.assignments]);
    if (railKey === key) return;
    railKey = key;
    const previous = document.activeElement?.dataset.project;
    rail.replaceChildren(...catalog.projects.map(project => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "button button-quiet project-link";
      button.dataset.project = project.id;
      if (project.id === active) button.setAttribute("aria-current", "page");
      button.innerHTML = '<svg class="icon" aria-hidden="true"><use href="#i-folder"/></svg>';
      const name = document.createElement("span");
      name.textContent = project.name;
      const count = document.createElement("small");
      count.textContent = String(Object.values(catalog.assignments).filter(id => id === project.id).length);
      count.setAttribute("aria-label", count.textContent + " documents");
      button.title = project.name;
      button.append(name, count);
      button.onclick = () => open(project.id);
      return button;
    }));
    if (previous) rail.querySelector('[data-project="' + CSS.escape(previous) + '"]')?.focus();
  }

  function fields(select, values, selected) {
    select.replaceChildren(...values.map(([label, value]) => option(label, value)));
    select.value = selected ?? "";
  }

  function editDialog(title, action, operation) {
    get("project-dialog-title").textContent = title;
    get("project-dialog-submit").textContent = action;
    get("project-dialog-error").textContent = "";
    dialog.showModal();
    form.onsubmit = async event => {
      event.preventDefault();
      const submit = get("project-dialog-submit");
      const cancel = get("project-dialog-cancel");
      if (submit.disabled) return;
      submit.disabled = cancel.disabled = true;
      try { await operation(); dialog.close(); }
      catch (error) { get("project-dialog-error").textContent = error.message; }
      finally { submit.disabled = cancel.disabled = false; }
    };
  }
  dialog.addEventListener("cancel", event => {
    if (get("project-dialog-submit").disabled) event.preventDefault();
  });
  get("project-dialog-cancel").onclick = () => dialog.close();

  function editProject(row) {
    const name = get("project-name");
    const select = get("project-default");
    get("project-name-field").hidden = false;
    get("project-choice-field").hidden = true;
    get("project-move-list").hidden = true;
    get("project-default-field").hidden = !row;
    name.required = true;
    name.value = row?.name || "";
    fields(select, [["No preset", ""], ...catalog.presets.map(item => [item.name, item.id])], row?.defaultPreset);
    editDialog(row ? "Project settings" : "New project", row ? "Save project" : "Create project", async () => {
      const updated = row ? await storage.updateProject(row.id, { name: name.value, defaultPreset: select.value || null })
        : await storage.createProject(name.value);
      await refresh();
      open(updated.id);
    });
    name.focus();
  }

  function move(rows) {
    if (!enabled()) return report("Turn on Remember draft to organize documents into projects.", true);
    const one = rows.length === 1;
    const previous = rows.map(row => ({ ...row, projectId: assigned(row.id) }));
    const select = get("project-choice");
    get("project-name").required = false;
    get("project-name-field").hidden = get("project-default-field").hidden = true;
    get("project-choice-field").hidden = false;
    const list = get("project-move-list");
    list.hidden = one;
    list.open = false;
    list.querySelector("ul").replaceChildren(...rows.map(row => {
      const item = document.createElement("li");
      item.textContent = row.name;
      return item;
    }));
    fields(select, [["Unassigned", ""], ...catalog.projects.map(item => [item.name, item.id])], one ? previous[0].projectId : "");
    editDialog(one ? "Move " + rows[0].name : "Move " + rows.length + " documents",
      one ? "Move document" : "Move " + rows.length + " documents", withBusy(async () => {
      const destination = select.value || null;
      const entries = [];
      for (const row of previous) {
        if (documentRow(row.id)?.revision !== row.revision)
          throw new Error("“" + row.name + "” changed. Reopen Move to review it again.");
        if (!await flush(row.id)) throw new Error("Save “" + row.name + "” before moving it.");
        entries.push({ id: row.id, revision: documentRow(row.id)?.revision, projectId: row.projectId });
      }
      await storage.moveDocuments(entries, destination);
      await refreshDocuments();
      report((one ? "Document moved to " : rows.length + " documents moved to ") + (find(destination)?.name || "Unassigned") + ".");
    }));
    select.focus();
  }

  function archiveDialog(action, text, handle) {
    return confirmWorkspace({ title: action + " project", text, apply: action + " project", handle });
  }

  function withBusy(operation) {
    return async () => {
      setBusy(true);
      try { return await operation(); }
      finally { setBusy(false); }
    };
  }

  async function saveArchive() {
    const id = current();
    if (!id) return;
    let snapshot;
    await withBusy(async () => {
      // Flush again on confirmation to include edits made before the dialog opened.
      if (!await flush(null, id)) throw new Error("A document could not be saved. Resolve it before exporting the project.");
      snapshot = await storage.readProject(id);
    })();
    await archiveDialog("Export", archiveSummary(snapshot, snapshot.assets.size), withBusy(async () => {
      if (!await flush(null, id)) throw new Error("A document could not be saved. Resolve it before exporting the project.");
      const latest = await storage.readProject(id);
      const reviewed = new Map(snapshot.documents.map(row => [row.id, row.revision]));
      if (latest.documents.length !== reviewed.size || latest.documents.some(row => reviewed.get(row.id) !== row.revision) ||
          archiveSummary(latest, latest.assets.size) !== archiveSummary(snapshot, snapshot.assets.size)) {
        throw new Error("The project contents changed. Reopen export to review the current contents.");
      }
      download(await exportArchive(request, latest), latest.project.name);
    }));
  }

  const archiveInput = get("project-archive-file");
  get("project-import").onclick = () => archiveInput.click();
  archiveInput.onchange = () => {
    const file = archiveInput.files[0];
    archiveInput.value = "";
    if (!file) return;
    void withBusy(() => inspectArchive(request, file))().then(({ archive, files }) =>
      archiveDialog("Import", archiveSummary(archive, files.size) + ". A separate project will be created.",
        withBusy(async () => {
          const imported = await storage.importProject(archive, files);
          await templates.load();
          await refreshDocuments();
          selectProject(imported.id);
        }))).catch(error => report(error.message, true));
  };

  get("project-add").onclick = () => editProject();
  const manager = get("manage-projects-dialog");
  const managerList = get("manage-projects-list");
  const managerStatus = get("manage-projects-status");
  const managerRemove = get("manage-projects-remove");
  const managerSelection = new Set();
  let managerAnchor;

  function syncManager() {
    const count = managerSelection.size;
    managerStatus.textContent = count ? count + (count === 1 ? " project selected" : " projects selected") :
      catalog.projects.length ? "No projects selected" : "No projects yet";
    managerRemove.disabled = !count;
    for (const box of managerList.querySelectorAll("input")) box.checked = managerSelection.has(box.value);
  }

  function drawManager() {
    managerList.replaceChildren(...catalog.projects.map((project, index) => {
      const row = document.createElement("li");
      const label = document.createElement("label");
      const check = document.createElement("input");
      const name = document.createElement("span");
      check.type = "checkbox";
      check.value = project.id;
      name.textContent = project.name;
      check.onclick = event => {
        const start = event.shiftKey && managerAnchor != null ? managerAnchor : index;
        for (const item of catalog.projects.slice(Math.min(index, start), Math.max(index, start) + 1)) {
          if (check.checked) managerSelection.add(item.id);
          else managerSelection.delete(item.id);
        }
        managerAnchor = index;
        syncManager();
      };
      label.append(check, name);
      row.append(label);
      return row;
    }));
    get("manage-projects-all").disabled = !catalog.projects.length;
    syncManager();
  }

  get("project-manage").onclick = () => {
    managerSelection.clear();
    managerAnchor = undefined;
    drawManager();
    manager.showModal();
  };
  get("manage-projects-all").onclick = () => {
    for (const { id } of catalog.projects) managerSelection.add(id);
    syncManager();
  };
  get("manage-projects-clear").onclick = () => { managerSelection.clear(); managerAnchor = undefined; syncManager(); };
  managerRemove.onclick = async () => {
    const selected = catalog.projects.filter(project => managerSelection.has(project.id));
    const count = selected.length;
    if (!count) return;
    await confirmWorkspace({ title: "Remove " + count + (count === 1 ? " project?" : " projects?"),
      items: selected.map(project => project.name),
      text: "Their documents stay in the library as unassigned. Applied publishing settings are kept.",
      apply: count === 1 ? "Remove project" : "Remove projects",
      destructive: true,
      handle: withBusy(async () => {
        for (const { id } of selected) if (!await flush(null, id))
          throw new Error("A project document could not be saved. Resolve the save error before removing projects.");
        const currentRemoved = managerSelection.has(current());
        await storage.deleteProjects(selected);
        managerSelection.clear();
        managerAnchor = undefined;
        await refreshDocuments();
        if (currentRemoved) selectProject(null);
        drawManager();
        report(count + (count === 1 ? " project removed." : " projects removed."));
      }),
    });
  };
  get("project-settings").onclick = () => { get("project-menu").open = false; editProject(find(current())); };
  get("project-export").onclick = () => { get("project-menu").open = false; void saveArchive().catch(error => report(error.message, true)); };
  get("project-delete").onclick = () => {
    get("project-menu").open = false;
    const project = find(current());
    if (!project) return;
    void confirmWorkspace({ title: "Remove " + project.name + "?", text: "Its documents stay in the library as unassigned. Applied publishing settings are kept.",
      apply: "Remove project", destructive: true, handle: withBusy(async () => {
        if (!await flush(null, project.id)) throw new Error("A project document could not be saved. Resolve the save error before removing the project.");
        await storage.deleteProjects([project]);
        await refreshDocuments();
        selectProject(null);
      }) });
  };

  const presetDialog = get("publishing-dialog");
  const presetForm = get("publishing-form");
  const picker = get("publishing-existing");
  const status = get("publishing-error");
  const warning = get("publishing-warning");
  let mode = "manage";
  let owner;
  let running = false;
  const controls = Object.keys(defaults);

  function loadPreset(input, id = "") {
    const values = { ...defaults, ...input };
    picker.value = id;
    presetForm.elements.namedItem("name").value = input?.name || "";
    const templateOptions = templates.choices();
    if (!templateOptions.some(([, key]) => key === values.template)) templateOptions.push(["Unavailable template", values.template]);
    fields(presetForm.elements.namedItem("template"), templateOptions, values.template);
    for (const key of controls.filter(key => key !== "template")) {
      const field = presetForm.elements.namedItem(key);
      if (field.type === "checkbox") field.checked = values[key];
      else field.value = values[key];
    }
    get("publishing-duplicate").disabled = get("publishing-delete").disabled = !id;
    updateTemplateWarning();
  }

  function updateTemplateWarning() {
    const key = presetForm.elements.namedItem("template").value;
    warning.textContent = key.startsWith("custom-") && !templates.get(key)
      ? "This template is unavailable. Applying these settings will use Modern." : "";
  }
  presetForm.elements.namedItem("template").onchange = event => {
    const profile = templates.get(event.target.value);
    if (profile) {
      for (const key of ["header", "footer"]) presetForm.elements.namedItem(key).value = profile[key] || "";
      presetForm.elements.namedItem("pageNumbers").checked = profile.pageNumbers === true;
    }
    updateTemplateWarning();
  };
  picker.onchange = () => loadPreset(catalog.presets.find(item => item.id === picker.value), picker.value);
  presetDialog.oncancel = event => { if (running) event.preventDefault(); };
  get("publishing-close").onclick = () => { if (!running) presetDialog.close(); };

  function openPublishing(action) {
    mode = action;
    owner = current();
    status.textContent = "";
    const editing = mode === "manage";
    const usingPreset = mode !== "document";
    fields(picker, [...(editing ? [["New preset", ""]] : []), ...catalog.presets.map(item => [item.name, item.id])]);
    get("publishing-picker").hidden = !usingPreset;
    get("publishing-name-field").hidden = !editing;
    get("publishing-name").required = editing;
    get("publishing-actions").hidden = !editing;
    get("publishing-title").textContent = editing ? "Publishing presets" : usingPreset ? "Review publishing preset" : "Document publishing settings";
    get("publishing-submit").textContent = editing ? "Save preset" : "Apply to document";
    get("publishing-note").textContent = editing
      ? "Choose a template for fonts, accent, and logo. Manage custom templates in Settings."
      : "Review the settings below. Applying them changes only the active document.";
    if (usingPreset && !editing) {
      const selected = defaultFor(owner) || catalog.presets[0];
      if (!selected) return;
      loadPreset(selected, selected.id);
    } else loadPreset(editing ? null : currentSettings());
    presetDialog.showModal();
  }

  function formPreset() {
    const data = Object.fromEntries(controls.map(key => {
      const field = presetForm.elements.namedItem(key);
      return [key, field.type === "checkbox" ? field.checked : field.value];
    }));
    return publishingPreset({ ...data, name: mode === "manage" ? get("publishing-name").value : "Document publishing" });
  }

  async function runPreset(operation) {
    if (running) return;
    running = true;
    const submit = get("publishing-submit");
    submit.disabled = true;
    status.textContent = "";
    try { await operation(); }
    catch (error) { status.textContent = error.message; }
    finally { running = false; submit.disabled = false; }
  }

  presetForm.onsubmit = event => {
    event.preventDefault();
    void runPreset(async () => {
      const preset = formPreset();
      if (mode === "manage") {
        await storage.storePreset(preset, picker.value || null, owner);
        await refreshDocuments();
      } else apply(presetSettings(preset, id => templates.get(id)));
      presetDialog.close();
    });
  };

  get("publishing-duplicate").onclick = () => void runPreset(async () => {
    const preset = formPreset();
    const copy = await storage.storePreset({ ...preset, name: preset.name.slice(0, 93) + " copy" }, null, owner);
    await refreshDocuments();
    fields(picker, [["New preset", ""], ...catalog.presets.map(item => [item.name, item.id])], copy.id);
    loadPreset(copy, copy.id);
  });
  get("publishing-delete").onclick = () => {
    const preset = catalog.presets.find(item => item.id === picker.value);
    if (!preset || running) return;
    void confirmWorkspace({ title: "Delete " + preset.name + "?",
      text: "Projects using this default will have no default preset. Existing document settings will be kept.",
      apply: "Delete preset", handle: async () => {
        await storage.deletePreset(preset.id);
        await refreshDocuments();
        fields(picker, [["New preset", ""], ...catalog.presets.map(item => [item.name, item.id])]);
        loadPreset(null);
      } });
  };
  get("presets-manage").onclick = () => openPublishing("manage");
  get("publish-preset").onclick = () => { get("download-menu").open = false; openPublishing("apply"); };
  get("publish-settings").onclick = () => { get("download-menu").open = false; openPublishing("document"); };

  return { find, assigned, defaultFor, list: () => catalog.projects, refresh, render, move };
}
