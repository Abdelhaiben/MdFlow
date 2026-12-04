const checkInterval = 12 * 60 * 60 * 1000;
const settingsKey = "markdown-to-word:v1:updates";

export function setupUpdates({ request, readStorage }) {
  const get = id => document.getElementById(id);
  const automatic = get("automatic-updates"), check = get("check-updates");
  const status = get("updates-status"), notice = get("update-notice");
  const release = get("update-release"), settingsRelease = get("settings-update-release");
  let enabled = false;
  let checking = false;
  let lastCheck = 0;
  let installedVersion;
  let dismissed;
  let available;
  let timer;

  function save() {
    try {
      localStorage.setItem(settingsKey, JSON.stringify({
        automatic: automatic.checked, installedVersion, lastCheck, dismissed, available: available?.version,
      }));
    } catch {
      status.textContent = "Update preferences couldn’t be saved on this device.";
    }
  }

  function render() {
    settingsRelease.hidden = !available;
    notice.hidden = !available || dismissed === available.version;
    if (!available) return;
    get("update-message").textContent = `QuillLatch ${available.version} is available`;
    release.href = available.url;
    settingsRelease.href = available.url;
  }

  async function checkLatest(manual = false) {
    if (checking) return;
    checking = true;
    check.disabled = true;
    if (manual) status.textContent = "Checking GitHub…";
    try {
      const response = await request("check-update", {});
      const result = await response.json();
      if (result.status === "available") {
        available = result;
        render();
        status.textContent = `Version ${result.version} is ready to download.`;
      } else if (result.status === "current") {
        available = null;
        render();
        status.textContent = "QuillLatch is up to date.";
      } else if (manual) {
        status.textContent = "GitHub couldn’t be checked. Try again later.";
      }
    } catch {
      if (manual) status.textContent = "Couldn’t check for updates. Try again later.";
    } finally {
      checking = false;
      check.disabled = false;
      lastCheck = Date.now();
      save();
    }
  }

  function checkIfDue() {
    const elapsed = Date.now() - lastCheck;
    if (automatic.checked && document.visibilityState === "visible" && (elapsed < 0 || elapsed >= checkInterval)) {
      checkLatest();
    }
  }

  function schedule() {
    clearInterval(timer);
    if (!automatic.checked) return;
    checkIfDue();
    timer = setInterval(checkIfDue, 5 * 60 * 1000);
  }

  check.onclick = () => checkLatest(true);
  automatic.onchange = () => {
    save();
    schedule();
  };
  get("dismiss-update").onclick = () => {
    dismissed = available?.version;
    save();
    render();
    get("settings").focus();
  };

  return function start(version) {
    if (enabled || typeof version !== "string") return;
    enabled = true;
    installedVersion = version;
    const preferences = readStorage(settingsKey);
    automatic.checked = preferences.automatic !== false;
    dismissed = preferences.dismissed;
    if (preferences.installedVersion === version) {
      lastCheck = Number.isFinite(preferences.lastCheck) ? preferences.lastCheck : 0;
      if (typeof preferences.available === "string" && /^\d{1,6}\.\d{1,6}\.\d{1,6}$/.test(preferences.available)) {
        available = { version: preferences.available, url: `https://github.com/Abdelhaiben/QuillLatch/releases/tag/v${preferences.available}` };
        render();
      }
    }
    get("app-version").textContent = `Version ${version}`;
    get("app-updates").hidden = false;
    document.addEventListener("visibilitychange", checkIfDue);
    schedule();
  };
}
