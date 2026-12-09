import { loadTemplates, saveTemplate } from "./draft-storage.js";
import { readLocalImage } from "./local-images.js";

const get = id => document.getElementById(id);
const profileKeys = ["name", "heading", "body", "headingSize", "bodySize", "accent", "spacing", "top", "right", "bottom", "left"];
const presentationFields = { header: "", footer: "", tableStyle: "default" };
const profileStyles = { heading: "--doc-heading-font", body: "--doc-body-font", headingSize: "--doc-title-size", bodySize: "--doc-size", spacing: "--doc-leading", accent: "--doc-heading" };

export function setupTemplates({ request, selectors, saved, fileMode, projectTemplates }) {
  const dialog = get("template-dialog"), form = get("template-form"), existing = get("template-existing"), status = get("template-status");
  const logoInput = get("template-logo"), logoPreview = get("template-logo-preview"), logoImage = get("template-logo-image");
  const saveButton = form.querySelector("[type=submit]");
  let profiles = {};
  let logo = "", logoRevision = 0, loadingLogo = false, saving = false;

  function setLogo(uri) {
    ++logoRevision;
    loadingLogo = false;
    saveButton.disabled = saving;
    logo = uri || "";
    logoInput.value = "";
    logoPreview.hidden = !logo;
    if (logo) logoImage.src = logo;
    else logoImage.removeAttribute("src");
  }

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
    for (const [key, fallback] of Object.entries(presentationFields)) form.elements.namedItem(key).value = profile?.[key] ?? fallback;
    form.elements.namedItem("pageNumbers").checked = profile?.pageNumbers === true;
    setLogo(profile?.logo);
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
  logoInput.onchange = async () => {
    const file = logoInput.files[0];
    if (!file) return;
    const revision = ++logoRevision;
    loadingLogo = true;
    saveButton.disabled = true;
    status.textContent = "";
    try {
      if (file.size > 1024 * 1024) throw new Error("Choose a PNG or JPEG logo up to 1 MB.");
      const image = await readLocalImage(file);
      if (revision === logoRevision) setLogo(image.uri);
    } catch (error) {
      if (revision !== logoRevision) return;
      logoInput.value = "";
      status.textContent = error.message;
    } finally {
      if (revision === logoRevision) {
        loadingLogo = false;
        saveButton.disabled = saving;
      }
    }
  };
  get("template-logo-remove").onclick = () => {
    setLogo("");
    status.textContent = "";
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
    if (loadingLogo || saving) return;
    saving = true;
    saveButton.disabled = true;
    try {
      const keys = [...profileKeys, ...Object.keys(presentationFields)];
      const profile = Object.fromEntries(keys.map(key => [key, form.elements.namedItem(key).value]));
      profile.pageNumbers = form.elements.namedItem("pageNumbers").checked;
      profile.logo = logo;
      const id = existing.value || `custom-${crypto.randomUUID()}`;
      const response = await request("template/validate", profile);
      profiles = { ...await projectTemplates(), ...await saveTemplate(id, await response.json()) };
      options();
      dialog.close();
      saved(id);
    } catch (error) { status.textContent = error.message; }
    finally {
      saving = false;
      saveButton.disabled = loadingLogo;
    }
  };
  return {
    async load() { try { profiles = { ...await projectTemplates(), ...await loadTemplates() }; options(); } catch { status.textContent = "Saved templates could not be loaded."; } },
    choices() { return Array.from(selectors[0].options, item => [item.textContent, item.value]); },
    get(id) { return Object.hasOwn(profiles, id) ? profiles[id] : null; },
    apply(element, id) {
      this.applyProfile(element, this.get(id));
    },
    applyProfile(element, profile) {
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
