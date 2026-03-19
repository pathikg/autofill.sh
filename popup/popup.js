document.addEventListener("DOMContentLoaded", async () => {
  const enableToggle = document.getElementById("enableToggle");
  const pageModeToggle = document.getElementById("pageModeToggle");
  const docCount = document.getElementById("docCount");
  const contextStatus = document.getElementById("contextStatus");
  const apiStatus = document.getElementById("apiStatus");
  const openDashboard = document.getElementById("openDashboard");

  // Load current state
  const stored = await chrome.storage.local.get([
    "settings",
    "documents",
    "context",
    "apiKey",
  ]);

  const settings = stored.settings || {
    enabled: true,
    pageMode: false,
    parseModel: "google/gemini-3.1-flash-lite-preview",
    fillModel: "google/gemini-3-flash-preview",
  };

  const docs = stored.documents || [];

  // Update UI
  enableToggle.checked = settings.enabled;
  pageModeToggle.checked = settings.pageMode;
  docCount.textContent = docs.length;
  contextStatus.textContent = stored.context ? "ready" : "—";
  contextStatus.style.color = stored.context ? "#4ade80" : "#888";
  apiStatus.textContent = stored.apiKey ? "set" : "—";
  apiStatus.style.color = stored.apiKey ? "#4ade80" : "#f87171";

  // Event listeners
  enableToggle.addEventListener("change", async () => {
    settings.enabled = enableToggle.checked;
    await chrome.storage.local.set({ settings });
  });

  pageModeToggle.addEventListener("change", async () => {
    settings.pageMode = pageModeToggle.checked;
    await chrome.storage.local.set({ settings });
  });

  openDashboard.addEventListener("click", () => {
    chrome.tabs.create({
      url: chrome.runtime.getURL("dashboard/dashboard.html"),
    });
    window.close();
  });
});
