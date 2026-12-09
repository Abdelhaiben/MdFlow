// Apply saved appearance before the stylesheets can paint the workspace.
(() => {
  let settings;
  try { settings = JSON.parse(localStorage.getItem("markdown-to-word:v2:preferences")); }
  catch { /* Match Windows when preferences cannot be read. */ }
  const dark = settings?.theme === "dark" ||
    (settings?.theme !== "light" && matchMedia("(prefers-color-scheme: dark)").matches);
  document.documentElement.dataset.theme = dark ? "dark" : "light";
  document.documentElement.dataset.surface = settings?.solidSurfaces === true ? "solid" : "glass";
})();
