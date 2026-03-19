// chrome.storage.local helpers

export async function get(key) {
  const result = await chrome.storage.local.get(key);
  return result[key] ?? null;
}

export async function set(key, value) {
  await chrome.storage.local.set({ [key]: value });
}

export async function remove(key) {
  await chrome.storage.local.remove(key);
}

// Document management

export async function getDocuments() {
  return (await get("documents")) || [];
}

export async function addDocument(doc) {
  const docs = await getDocuments();
  docs.push({
    id: crypto.randomUUID(),
    name: doc.name,
    type: doc.type,
    size: doc.size,
    rawText: doc.rawText,
    parsedMd: doc.parsedMd,
    uploadedAt: Date.now(),
  });
  await set("documents", docs);
  await rebuildContext();
  return docs;
}

export async function removeDocument(id) {
  const docs = await getDocuments();
  const filtered = docs.filter((d) => d.id !== id);
  await set("documents", filtered);
  await rebuildContext();
  return filtered;
}

// Rebuild merged MD context from all parsed docs
export async function rebuildContext() {
  const docs = await getDocuments();
  const sections = docs
    .filter((d) => d.parsedMd)
    .map((d) => `## ${d.name}\n\n${d.parsedMd}`);
  const context = sections.join("\n\n---\n\n");
  await set("context", context);
  return context;
}

export async function getContext() {
  return (await get("context")) || "";
}

export async function getApiKey() {
  return (await get("apiKey")) || "";
}

export async function setApiKey(key) {
  await set("apiKey", key);
}

export async function getSettings() {
  return (
    (await get("settings")) || {
      enabled: true,
      pageMode: false,
      parseModel: "google/gemini-3.1-flash-lite-preview",
      fillModel: "google/gemini-3-flash-preview",
    }
  );
}

export async function setSettings(settings) {
  await set("settings", settings);
}
