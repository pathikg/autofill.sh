// Dashboard — document management, context view, settings

document.addEventListener("DOMContentLoaded", async () => {
  // --- Tab Navigation ---
  const navItems = document.querySelectorAll(".nav-item");
  const tabContents = document.querySelectorAll(".tab-content");

  navItems.forEach((item) => {
    item.addEventListener("click", () => {
      navItems.forEach((n) => n.classList.remove("active"));
      tabContents.forEach((t) => t.classList.remove("active"));
      item.classList.add("active");
      document.getElementById(`tab-${item.dataset.tab}`).classList.add("active");
    });
  });

  // --- Storage Helpers ---
  async function getStore(...keys) {
    return chrome.storage.local.get(keys);
  }

  async function setStore(obj) {
    await chrome.storage.local.set(obj);
  }

  function toast(msg, isError = false) {
    const el = document.createElement("div");
    el.className = `toast${isError ? " error" : ""}`;
    el.textContent = msg;
    document.body.appendChild(el);
    setTimeout(() => el.remove(), 3000);
  }

  // --- Documents Tab ---
  const fileInput = document.getElementById("fileInput");
  const dropZone = document.getElementById("dropZone");
  const docList = document.getElementById("docList");

  async function loadDocuments() {
    const { documents = [] } = await getStore("documents");
    renderDocList(documents);
  }

  function renderDocList(docs) {
    if (docs.length === 0) {
      docList.innerHTML = "";
      return;
    }

    docList.innerHTML = docs
      .map(
        (doc) => {
          const isParsing = doc._parsing;
          const statusClass = isParsing ? "parsing" : doc.parsedMd ? "parsed" : "error";
          const statusText = isParsing ? "Parsing..." : doc.parsedMd ? "Parsed" : "Failed";
          return `
      <div class="doc-item ${isParsing ? "doc-item--parsing" : ""}" data-id="${doc.id}">
        <div class="doc-info">
          <span class="doc-icon">${isParsing ? "⏳" : getDocIcon(doc.type)}</span>
          <div>
            <div class="doc-name">${escapeHtml(doc.name)}</div>
            <div class="doc-meta">${formatSize(doc.size)} · ${isParsing ? "Uploading..." : formatDate(doc.uploadedAt)}</div>
          </div>
        </div>
        <div class="doc-actions">
          <span class="doc-status ${statusClass}">${statusText}</span>
          ${isParsing ? "" : `<button class="btn btn-danger btn-sm" data-remove="${doc.id}">Remove</button>`}
        </div>
      </div>
    `;
        }
      )
      .join("");

    // Bind remove buttons
    docList.querySelectorAll("[data-remove]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const id = btn.dataset.remove;
        const { documents = [] } = await getStore("documents");
        const filtered = documents.filter((d) => d.id !== id);
        await setStore({ documents: filtered });
        await rebuildContext(filtered);
        renderDocList(filtered);
        toast("Document removed");
      });
    });
  }

  // File upload handler
  fileInput.addEventListener("change", () => handleFiles(fileInput.files));

  // Drag and drop
  dropZone.addEventListener("dragover", (e) => {
    e.preventDefault();
    dropZone.classList.add("dragover");
  });
  dropZone.addEventListener("dragleave", () => dropZone.classList.remove("dragover"));
  dropZone.addEventListener("drop", (e) => {
    e.preventDefault();
    dropZone.classList.remove("dragover");
    handleFiles(e.dataTransfer.files);
  });

  async function handleFiles(fileList) {
    const { apiKey, settings = {} } = await getStore("apiKey", "settings");
    if (!apiKey) {
      toast("Set your OpenRouter API key first!", true);
      return;
    }

    const parseModel = settings.parseModel || "google/gemini-3.1-flash-lite-preview";

    for (const file of fileList) {
      await processFile(file, apiKey, parseModel);
    }
  }

  async function processFile(file, apiKey, model) {
    // Add a temporary "parsing" entry to the doc list
    const tempId = crypto.randomUUID();
    const { documents: currentDocs = [] } = await getStore("documents");
    const tempDoc = {
      id: tempId,
      name: file.name,
      type: file.type,
      size: file.size,
      rawText: "",
      parsedMd: null,
      uploadedAt: Date.now(),
      _parsing: true,
    };
    renderDocList([...currentDocs, tempDoc]);
    toast(`Parsing ${file.name}...`);

    try {
      let rawText = "";
      let imageData = null;

      // PDFs and images go through multimodal (base64 image) path
      const isImage = file.type.startsWith("image/");
      const isPdf = file.type === "application/pdf" || file.name.toLowerCase().endsWith(".pdf");
      const useVision = isImage || isPdf;

      if (useVision) {
        const base64 = await fileToBase64(file);
        imageData = {
          base64,
          mimeType: isPdf ? "application/pdf" : file.type,
        };
      } else {
        rawText = await readFileAsText(file);
      }

      // Send to background for parsing
      const response = await chrome.runtime.sendMessage({
        type: "PARSE_DOCUMENT",
        apiKey,
        model,
        rawText,
        imageData,
        fileName: file.name,
      });

      if (response.error) throw new Error(response.error);

      // Save document
      const { documents = [] } = await getStore("documents");
      documents.push({
        id: crypto.randomUUID(),
        name: file.name,
        type: file.type,
        size: file.size,
        rawText: useVision ? `[${isPdf ? "PDF" : "Image"}: ${file.name}]` : rawText,
        parsedMd: response.parsedMd,
        uploadedAt: Date.now(),
      });

      await setStore({ documents });
      await rebuildContext(documents);
      renderDocList(documents);
      toast(`${file.name} parsed successfully`);
    } catch (err) {
      // Remove temp entry and show error
      const { documents = [] } = await getStore("documents");
      renderDocList(documents);
      toast(`Failed to parse ${file.name}: ${err.message}`, true);
    }
  }

  function readFileAsText(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(new Error("Failed to read file"));
      reader.readAsText(file);
    });
  }

  function fileToBase64(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        // Strip the data URL prefix to get raw base64
        const base64 = reader.result.split(",")[1];
        resolve(base64);
      };
      reader.onerror = () => reject(new Error("Failed to read file"));
      reader.readAsDataURL(file);
    });
  }

  async function rebuildContext(docs) {
    const sections = docs
      .filter((d) => d.parsedMd)
      .map((d) => `## ${d.name}\n\n${d.parsedMd}`);
    const context = sections.join("\n\n---\n\n");
    await setStore({ context });
  }

  // --- Context Tab ---
  const contextEditor = document.getElementById("contextEditor");
  const saveContextBtn = document.getElementById("saveContext");

  async function loadContext() {
    const { context = "" } = await getStore("context");
    contextEditor.value = context;
  }

  saveContextBtn.addEventListener("click", async () => {
    await setStore({ context: contextEditor.value });
    toast("Context saved");
  });

  // Reload context when switching to tab
  document.querySelector('[data-tab="context"]').addEventListener("click", loadContext);

  // --- Settings Tab ---
  const apiKeyInput = document.getElementById("apiKeyInput");
  const saveApiKeyBtn = document.getElementById("saveApiKey");
  const parseModelInput = document.getElementById("parseModelInput");
  const fillModelInput = document.getElementById("fillModelInput");
  const saveModelsBtn = document.getElementById("saveModels");
  const settingsEnabled = document.getElementById("settingsEnabled");
  const settingsPageMode = document.getElementById("settingsPageMode");

  async function loadSettings() {
    const { apiKey = "", settings = {} } = await getStore("apiKey", "settings");

    if (apiKey) apiKeyInput.value = apiKey;
    parseModelInput.value = settings.parseModel || "google/gemini-3.1-flash-lite-preview";
    fillModelInput.value = settings.fillModel || "google/gemini-3-flash-preview";
    settingsEnabled.checked = settings.enabled !== false;
    settingsPageMode.checked = settings.pageMode || false;
  }

  saveApiKeyBtn.addEventListener("click", async () => {
    const key = apiKeyInput.value.trim();
    if (!key) {
      toast("Enter a valid API key", true);
      return;
    }
    await setStore({ apiKey: key });
    toast("API key saved");
  });

  saveModelsBtn.addEventListener("click", async () => {
    const { settings = {} } = await getStore("settings");
    settings.parseModel = parseModelInput.value.trim() || "google/gemini-3.1-flash-lite-preview";
    settings.fillModel = fillModelInput.value.trim() || "google/gemini-3-flash-preview";
    await setStore({ settings });
    toast("Models saved");
  });

  settingsEnabled.addEventListener("change", async () => {
    const { settings = {} } = await getStore("settings");
    settings.enabled = settingsEnabled.checked;
    await setStore({ settings });
  });

  settingsPageMode.addEventListener("change", async () => {
    const { settings = {} } = await getStore("settings");
    settings.pageMode = settingsPageMode.checked;
    await setStore({ settings });
  });

  // --- Cache Management ---
  const cacheCount = document.getElementById("cacheCount");
  const clearCacheBtn = document.getElementById("clearCache");

  async function loadCacheInfo() {
    const { pageCache = {} } = await getStore("pageCache");
    const count = Object.keys(pageCache).length;
    cacheCount.textContent = `${count} page${count !== 1 ? "s" : ""} cached`;
  }

  clearCacheBtn.addEventListener("click", async () => {
    await setStore({ pageCache: {} });
    loadCacheInfo();
    toast("Page cache cleared");
  });

  // Load cache info when switching to settings tab
  document.querySelector('[data-tab="settings"]').addEventListener("click", loadCacheInfo);

  // --- Helpers ---
  function getDocIcon(type) {
    if (type?.includes("pdf")) return "📕";
    if (type?.includes("word") || type?.includes("doc")) return "📘";
    if (type?.includes("image")) return "🖼️";
    if (type?.includes("text") || type?.includes("markdown")) return "📄";
    return "📁";
  }

  function formatSize(bytes) {
    if (!bytes) return "—";
    if (bytes < 1024) return bytes + " B";
    if (bytes < 1048576) return (bytes / 1024).toFixed(1) + " KB";
    return (bytes / 1048576).toFixed(1) + " MB";
  }

  function formatDate(ts) {
    if (!ts) return "";
    return new Date(ts).toLocaleDateString("en-US", {
      month: "short",
      day: "numeric",
      year: "numeric",
    });
  }

  function escapeHtml(str) {
    const div = document.createElement("div");
    div.textContent = str;
    return div.innerHTML;
  }

  // --- Init ---
  await loadDocuments();
  await loadContext();
  await loadSettings();
});
