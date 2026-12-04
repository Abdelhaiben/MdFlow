import { loadTemplates, storeTemplates } from "./draft-storage.js";

const get = id => document.getElementById(id);
const profileKeys = ["name", "heading", "body", "headingSize", "bodySize", "accent", "spacing", "top", "right", "bottom", "left"];
const profileStyles = { heading: "--doc-heading-font", body: "--doc-body-font", headingSize: "--doc-title-size", bodySize: "--doc-size", spacing: "--doc-leading", accent: "--doc-heading" };

export function setupTemplates({ request, selectors, saved, fileMode }) {
  const dialog = get("template-dialog"), form = get("template-form"), existing = get("template-existing"), status = get("template-status");
  let profiles = {};

  function options() {
    for (const select of [existing, ...selectors]) {
      const selected = select.value;
      for (const option of Array.from(select.options).filter(item => item.dataset.profile)) option.remove();
      for (const [id, profile] of Object.entries(profiles)) {
        const option = new Option(profile.name, id);
        option.dataset.profile = "";
        select.add(option);
      }
      if (Array.from(select.options).some(option => option.value === selected)) select.value = selected;
    }
  }

  function fill(profile) {
    form.reset();
    if (profile) for (const key of profileKeys) form.elements.namedItem(key).value = profile[key];
  }

  get("template-customize").disabled = fileMode;
  get("template-customize").onclick = () => {
    get("settings-dialog").close();
    fill();
    status.textContent = "";
    dialog.showModal();
  };
  get("template-close").onclick = () => dialog.close();
  existing.onchange = () => {
    const id = existing.value;
    fill(profiles[id]);
    existing.value = id;
  };
  get("template-reference").onchange = async event => {
    const file = event.target.files[0];
    if (!file) return;
    status.textContent = "Reading reference styles…";
    try {
      const response = await request("template/import", file);
      const profile = await response.json();
      fill({ ...profile, name: file.name.replace(/\.docx$/i, "").slice(0, 60) });
      status.textContent = "Review the imported settings, then save your template.";
    } catch (error) { status.textContent = error.message; }
  };
  form.onsubmit = async event => {
    event.preventDefault();
    try {
      const profile = Object.fromEntries(profileKeys.map(key => [key, form.elements.namedItem(key).value]));
      const response = await request("template/validate", profile);
      const id = existing.value || `custom-${crypto.randomUUID()}`;
      const next = { ...profiles, [id]: await response.json() };
      await storeTemplates(next);
      profiles = next;
      options();
      dialog.close();
      saved(id);
    } catch (error) { status.textContent = error.message; }
  };
  return {
    async load() { try { profiles = await loadTemplates() || {}; options(); } catch { status.textContent = "Saved templates could not be loaded."; } },
    get(id) { return Object.hasOwn(profiles, id) ? profiles[id] : null; },
    apply(element, id) {
      const profile = this.get(id);
      for (const property of [...Object.values(profileStyles), "--doc-title-font", "--doc-title", "--doc-table", "--doc-link",
        "--profile-top", "--profile-right", "--profile-bottom", "--profile-left"]) element.style.removeProperty(property);
      if (!profile) return;
      for (const [key, property] of Object.entries(profileStyles)) {
        const value = profile[key];
        element.style.setProperty(property, key.endsWith("Size") ? `${value}pt` : ["heading", "body"].includes(key) ? `"${value}", serif` : value);
      }
      for (const property of ["--doc-title", "--doc-table", "--doc-link"]) element.style.setProperty(property, profile.accent);
      element.style.setProperty("--doc-title-font", "var(--doc-heading-font)");
      for (const side of ["top", "right", "bottom", "left"]) element.style.setProperty(`--profile-${side}`, `min(${profile[side] * .75}in, 16vw)`);
    },
  };
}
