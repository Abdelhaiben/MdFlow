const checkInterval = 12 * 60 * 60 * 1000;
const settingsKey = "markdown-to-word:v1:updates";

export function setupUpdates({ request, readStorage, downloadFile, prepareDrafts, releaseDrafts }) {
  const get = id => document.getElementById(id);
  const automatic = get("automatic-updates");
  const check = get("check-updates");
  const notice = get("update-notice");
  const later = get("dismiss-update");
  const update = get("update-now");
  const settingsUpdate = get("settings-update-now");
  const detail = get("update-detail");
  const progress = get("update-progress");
  const settingsStatus = get("updates-status");
  const desktop = window.chrome?.webview;
  let started = false;
  let portable = false;
  let checking = false;
  let installing = false;
  let deferred = false;
  let lastCheck = 0;
  let available;

  function save() {
    try {
      localStorage.setItem(settingsKey, JSON.stringify({ automatic: automatic.checked }));
    } catch {
      settingsStatus.textContent = "Update preferences couldn’t be saved on this device.";
    }
  }

  function render() {
    settingsUpdate.hidden = !available;
    notice.hidden = !available || deferred;
    update.disabled = settingsUpdate.disabled = later.disabled = installing;
    check.disabled = checking || installing;
    if (available) get("update-message").textContent = "MdFlow " + available.version + " is available";
  }

  function report(text, percent = null) {
    detail.textContent = settingsStatus.textContent = text;
    detail.hidden = !text;
    progress.hidden = percent === null;
    if (percent !== null) progress.value = percent;
  }

  async function checkLatest(manual = false) {
    if (checking || installing) return;
    checking = true;
    render();
    if (manual) report("Checking for updates…");
    try {
      const result = await (await request("check-update", {})).json();
      if (result.status === "available") {
        if (available?.version !== result.version) deferred = false;
        available = result;
        report(portable ? "Download the portable ZIP and extract it to update." : "");
      } else if (result.status === "current") {
        available = null;
        if (manual) report("MdFlow is up to date.");
      } else if (manual) {
        report("Couldn’t check for updates. Try again later.");
      }
    } catch {
      if (manual) report("Couldn’t check for updates. Try again later.");
    } finally {
      lastCheck = Date.now();
      checking = false;
      render();
    }
  }

  function checkIfDue() {
    if (automatic.checked && document.visibilityState === "visible" && Date.now() - lastCheck >= checkInterval) {
      void checkLatest();
    }
  }

  async function apply() {
    if (!available || installing || checking) return;
    installing = true;
    deferred = false;
    render();
    if (!portable && desktop) {
      report("Preparing the update…");
      desktop.postMessage({ type: "update-now", version: available.version });
      return;
    }
    try {
      if (!portable) throw new Error("Open the installed MdFlow window to update.");
      const version = available.version;
      report("Downloading and verifying the portable ZIP…");
      const response = await request("download-update", { version });
      downloadFile(await response.blob(), "MdFlow-Portable-" + version + "-win-x64.zip", false);
      report("ZIP download started. Extract it and open Start MdFlow.cmd.");
    } catch (error) {
      report(error.message);
    } finally {
      installing = false;
      render();
    }
  }

  desktop?.addEventListener("message", async ({ data }) => {
    if (data?.type === "prepare-update-drafts") {
      let ready = false;
      try { ready = await prepareDrafts(); }
      finally { desktop.postMessage({ type: "update-draft-ready", ready }); }
      return;
    }
    if (data?.type !== "update-state") return;
    installing = data.state === "busy";
    report(data.text, data.percent ?? null);
    if (!installing) releaseDrafts();
    render();
  });

  check.onclick = () => checkLatest(true);
  automatic.onchange = () => {
    save();
    if (automatic.checked) void checkLatest();
  };
  later.onclick = () => {
    deferred = true;
    render();
  };
  update.onclick = settingsUpdate.onclick = apply;

  return function start({ version, portable: edition }) {
    if (started || typeof version !== "string") return;
    started = true;
    portable = edition === true;
    automatic.checked = readStorage(settingsKey).automatic !== false;
    get("app-version").textContent = "Version " + version;
    get("app-updates").hidden = false;
    document.addEventListener("visibilitychange", checkIfDue);
    setInterval(checkIfDue, 5 * 60 * 1000);
    if (automatic.checked) void checkLatest();
  };
}
