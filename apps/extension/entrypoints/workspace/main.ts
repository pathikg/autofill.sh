import type {
  OnboardingProfile,
  UploadRequest,
  Workspace,
} from "@autofill-sh/contracts";
import { documentContentTypes, maxUploadBytes } from "@autofill-sh/contracts";
import MarkdownIt from "markdown-it";
import { parseServiceUrl } from "../../features/service-url";
import { workspaceApi } from "../../features/uploads/workspace-api";
import "./style.css";

function element(id: string) {
  const found = document.getElementById(id);
  if (!found) throw new Error(`Missing workspace element: ${id}`);
  return found;
}
function form(id: string) {
  const found = element(id);
  if (!(found instanceof HTMLFormElement))
    throw new Error(`Expected form: ${id}`);
  return found;
}

const feedback = element("feedback");
const onboarding = element("onboarding");
const content = element("workspace-content");
const profileForm = form("profile-form");
const uploadForm = form("upload-form");
const pasteForm = form("paste-form");
const r2Origin = parseServiceUrl(import.meta.env.WXT_R2_ENDPOINT)?.origin;
const emptyProfile: OnboardingProfile = {
  fullName: "",
  email: "",
  phone: "",
  addresses: [],
};
let current: Workspace | undefined;
let pollTimer: number | undefined;
let active: Promise<void> | undefined;
let editing = false;
let onboardingAttempt:
  | { submitted: string; idempotencyKey: string }
  | undefined;
let pollFailed = false;
let selectedSource: string | undefined;
let notesStatus = "";
const sourceFacts = new Map<string, string[]>();

function toggleSources(open: boolean) {
  element("uploads").parentElement?.classList.toggle("sources-open", open);
  element("mobile-sources").setAttribute("aria-expanded", String(open));
}
element("mobile-sources").addEventListener("click", () =>
  toggleSources(
    element("mobile-sources").getAttribute("aria-expanded") !== "true",
  ),
);

function refreshSourceDetail() {
  const list = element("cited-details");
  list.replaceChildren();
  for (const fact of sourceFacts.get(selectedSource ?? "") ?? [])
    appendItem(list, fact);
  if (!list.children.length)
    appendItem(
      list,
      notesStatus ||
        "No cited details from this document in the current profile.",
    );
}
function markSource() {
  for (const button of document.querySelectorAll<HTMLButtonElement>(
    "[data-source]",
  )) {
    button.setAttribute(
      "aria-current",
      String(button.dataset.source === selectedSource),
    );
  }
}
let previewRequest = 0;
let objectUrl: string | undefined;
function closePreview() {
  previewRequest++;
  element("source-preview").replaceChildren();
  if (objectUrl) URL.revokeObjectURL(objectUrl);
  objectUrl = undefined;
}

async function fetchSavedSource(id: string) {
  const ticket = await workspaceApi.preview(id);
  const url = new URL(ticket.url);
  if (url.origin !== r2Origin || url.username || url.password)
    throw new Error("Unexpected source location.");
  const response = await fetch(url, {
    credentials: "omit",
    redirect: "error",
    cache: "no-store",
    signal: AbortSignal.timeout(30000),
  });
  if (!response.ok) throw new Error("Couldn’t read this source.");
  return {
    blob: await response.blob(),
    fileName: ticket.fileName,
    contentType: ticket.contentType,
  };
}

function localSource(file: File) {
  const ext = file.name.split(".").pop()?.toLowerCase();
  if (ext !== "pdf" && ext !== "txt" && ext !== "docx")
    throw new Error("Choose a PDF, DOCX, or TXT file.");
  return {
    blob: file,
    fileName: file.name,
    contentType: documentContentTypes[ext === "txt" ? "text" : ext],
  };
}
async function previewSource(id: string | File, page: number) {
  const request = previewRequest;
  const target = element("source-preview");
  target.textContent = "Opening source…";
  try {
    const { blob, fileName, contentType } =
      typeof id === "string" ? await fetchSavedSource(id) : localSource(id);
    if (blob.size > maxUploadBytes)
      throw new Error("Source exceeds the preview limit.");
    const isPdf = contentType === "application/pdf";
    if (isPdf && !(await blob.slice(0, 1024).text()).includes("%PDF-"))
      throw new Error("The file could not be read as a PDF.");

    if (request !== previewRequest) return;
    element("source-title").textContent = fileName;
    objectUrl = URL.createObjectURL(
      blob.slice(
        0,
        blob.size,
        isPdf ? "application/pdf" : "application/octet-stream",
      ),
    );
    target.replaceChildren();
    const download = document.createElement("a");
    download.href = objectUrl;
    download.download = fileName;
    download.textContent = "Download original";
    target.append(download);
    if (isPdf) {
      const viewer = document.createElement("iframe");
      viewer.title = fileName;
      viewer.src = `${objectUrl}#page=${page}`;
      target.prepend(viewer);
    } else {
      let plain: string;
      try {
        plain =
          contentType === documentContentTypes.docx
            ? await (await import("../../features/uploads/docx-text")).docxText(
                blob,
              )
            : await blob.text();
      } catch {
        plain =
          "A text preview is unavailable. Download the original to open it.";
      }
      if (request !== previewRequest) return;
      const pre = document.createElement("pre");
      pre.textContent = plain;
      target.prepend(pre);
    }
  } catch (error) {
    if (request === previewRequest) target.textContent = describeError(error);
  }
}

const viewerSelect =
  document.querySelector<HTMLSelectElement>("#viewer-source")!;
const localInput = document.querySelector<HTMLInputElement>("#viewer-file")!;
function openViewer() {
  history.replaceState(null, "", "#viewer");
  showPanel("source-detail");
  element("viewer-controls").hidden = false;
  viewerSelect.value = "";
  localInput.value = "";
  element("source-title").textContent = "File viewer";
  element("basics-detail").hidden = true;
  element("document-detail").hidden = false;
  element("source-facts").hidden = true;
}
viewerSelect.addEventListener("change", () => {
  history.replaceState(null, "", location.pathname);
  if (viewerSelect.value) openSource(viewerSelect.value);
  else openViewer();
});
localInput.addEventListener("change", () => {
  const file = localInput.files?.[0];
  if (!file) return;
  openViewer();
  element("source-title").textContent = file.name;
  void previewSource(file, 1);
});
function openSource(id: string, page = 1) {
  const upload = current?.uploads.find((entry) => entry.id === id);
  showPanel("source-detail");
  selectedSource = id;
  viewerSelect.value = id;
  localInput.value = "";
  element("viewer-controls").hidden = id === "basics";
  element("source-facts").hidden = false;
  element("source-title").textContent =
    upload?.fileName ??
    (id === "basics" ? "Onboarding details" : "Source document");
  element("basics-detail").hidden = id !== "basics";
  element("document-detail").hidden = id === "basics";
  if (id !== "basics") void previewSource(id, page);
  markSource();
  refreshSourceDetail();
  element("source-title").focus();
}
element("basics-source").dataset.source = "basics";
element("basics-source").addEventListener("click", () => openSource("basics"));

// The publisher ends each PDF-derived bullet with [document UUID, p. N].
function linkCitations(target: HTMLElement) {
  const uploads = new Map(
    current?.uploads.map((upload) => [upload.id, upload]),
  );
  for (const item of target.querySelectorAll("li")) {
    const walker = document.createTreeWalker(item, NodeFilter.SHOW_TEXT);
    let last: Node | null = null;
    while (walker.nextNode()) {
      if (walker.currentNode.textContent?.trim()) last = walker.currentNode;
    }
    const text = last?.textContent ?? "";
    const match = /\[([0-9a-f-]{36}), p\. ([1-9]\d*)\]\s*$/i.exec(text);
    if (!match?.[1] || !last?.parentNode) continue;
    const upload = uploads.get(match[1]);
    const id = match[1];
    const page = match[2];
    last.textContent = text.slice(0, match.index);
    const fact = item.textContent?.trim() ?? "";
    const facts = sourceFacts.get(id) ?? [];
    facts.push(`${fact} · Page ${page}`);
    sourceFacts.set(id, facts);
    const link = document.createElement("a");
    link.href = `#source/${id}/${page}`;
    link.className = "citation";
    link.textContent = `${upload?.fileName ?? "Source document"} · p. ${page}`;

    last.parentNode.insertBefore(link, last.nextSibling);
  }
}

const markdown = new MarkdownIt({ html: false, linkify: false }).disable([
  "image",
  "link",
  "autolink",
]);
function fetchNotes() {
  return workspaceApi.notes().then(
    (notes) => ({ notes }),
    (error: unknown) => ({ error }),
  );
}
let initialNotes: ReturnType<typeof fetchNotes> | undefined;
let notesRequest = 0;
async function loadNotes() {
  const request = ++notesRequest;
  const target = element("published-notes");
  sourceFacts.clear();
  notesStatus = "Loading profile notes…";
  refreshSourceDetail();
  target.textContent = notesStatus;
  element("revision").textContent = "";
  try {
    const prefetched = initialNotes;
    const pending = prefetched ?? fetchNotes();
    initialNotes = undefined;
    let result = await pending;
    // A job can publish between the parallel notes and workspace reads.
    if (prefetched && "notes" in result) {
      const version = result.notes?.version ?? 0;
      if (
        current?.uploads.some(
          ({ job }) =>
            job?.status === "complete" &&
            job.result.kind === "profile_revision" &&
            job.result.version > version,
        )
      )
        result = await fetchNotes();
    }
    if ("error" in result) throw result.error;
    const notes = result.notes;
    if (request !== notesRequest) return;
    notesStatus = "";
    if (notes) {
      target.innerHTML = markdown.render(notes.markdown);
      linkCitations(target);
      element("revision").textContent = `user.md · v${notes.version}`;
      if (notes.markdown.trim() === "# Profile notes")
        target.append("Upload a PDF to add details to your profile.");
    } else target.textContent = "You don’t have published profile notes yet.";
  } catch (error) {
    if (request !== notesRequest) return;
    notesStatus = describeError(error);
    target.textContent = notesStatus;
  }
  refreshSourceDetail();
}
function showPanel(id: string) {
  if (location.hash && id !== "source-detail")
    history.replaceState(null, "", location.pathname);
  closePreview();
  toggleSources(false);
  selectedSource = undefined;
  markSource();
  element("source-detail").hidden = id !== "source-detail";
  if (
    id === "saved-info" &&
    notesStatus &&
    notesStatus !== "Loading profile notes…"
  )
    void loadNotes();
  for (const button of document.querySelectorAll<HTMLButtonElement>(
    "[data-panel]",
  )) {
    const target = button.dataset.panel;
    if (!target) continue;
    button.setAttribute("aria-pressed", String(target === id));
    element(target).hidden = target !== id;
  }
}
for (const button of document.querySelectorAll<HTMLButtonElement>(
  "[data-panel]",
)) {
  button.addEventListener("click", () =>
    button.dataset.panel === "source-detail"
      ? openViewer()
      : showPanel(button.dataset.panel ?? "saved-info"),
  );
}

function setFeedback(text: string) {
  feedback.textContent = text;
}
function describeError(error: unknown) {
  return error instanceof Error && error.name === "Error"
    ? error.message
    : "Something went wrong. Try again.";
}
function appendItem(list: HTMLElement, text: string): HTMLLIElement {
  const item = document.createElement("li");
  item.textContent = text;
  list.append(item);
  return item;
}

function startJob(id: string, pdf: boolean) {
  return workspaceApi.queueUpload(id, pdf);
}

function describeUpload(upload: Workspace["uploads"][number]) {
  const job = upload.job;
  if (job?.status === "complete") return "Complete";
  if (job?.status === "failed") return job.message;
  if (upload.status === "expired") return "Upload window expired";
  if (upload.status === "pending") return "Waiting for verification";
  if (!job || job.status === "pending_dispatch")
    return "Verified · waiting to queue";
  if (job.status === "processing" && job.progress) {
    const step = { loading: 1, extracting: 2, analyzing: 3, publishing: 4 }[
      job.progress.stage
    ];
    return `${job.progress.label}… · Step ${step} of 4${Date.now() - Date.parse(job.createdAt) >= 60_000 ? " · Still processing" : ""}`;
  }
  if (Date.now() - Date.parse(job.createdAt) >= 60_000)
    return "Still processing";
  return job.status === "processing" ? "Processing" : "Queued";
}

function render(data: Workspace) {
  const previous = current;
  current = data;
  viewerSelect.replaceChildren(
    new Option("Choose a document", ""),
    ...data.uploads
      .filter((upload) => upload.status === "ready")
      .map((upload) => new Option(upload.fileName, upload.id)),
  );
  viewerSelect.value = selectedSource ?? "";
  if (
    data.profile &&
    (!previous?.profile ||
      data.uploads.some(
        (upload) =>
          upload.job?.status === "complete" &&
          !previous?.uploads.some(
            (old) =>
              old.job?.id === upload.job?.id && old.job?.status === "complete",
          ),
      ))
  )
    void loadNotes();
  onboarding.hidden = Boolean(data.profile) && !editing;
  content.hidden = !onboarding.hidden;

  const uploadList = element("upload-list");
  element("profile-name").textContent =
    data.profile?.fullName || "Your profile";
  const profileList = element("profile-list");
  const resultList = element("result-list");
  uploadList.replaceChildren();
  profileList.replaceChildren();
  resultList.replaceChildren();

  if (!data.uploads.length)
    appendItem(uploadList, "Your uploads will appear here.");
  for (const upload of data.uploads) {
    const item = appendItem(uploadList, "");
    const source = document.createElement("button");
    source.type = "button";
    source.className = "source";
    source.dataset.source = upload.id;
    source.setAttribute("aria-current", String(selectedSource === upload.id));
    source.textContent = upload.fileName;
    const status = document.createElement("small");
    status.textContent = describeUpload(upload);
    status.classList.toggle("processing", upload.job?.status === "processing");
    source.append(status);
    source.addEventListener("click", () => {
      history.replaceState(null, "", location.pathname);
      openSource(upload.id);
    });
    item.append(source);
    if (upload.job?.status === "complete") {
      appendItem(
        resultList,
        upload.job.result.kind === "profile_revision"
          ? `Updated user.md to version ${upload.job.result.version} from ${upload.fileName}`
          : upload.job.result.kind === "no_change"
            ? `No new profile details from ${upload.fileName}`
            : `${upload.job.result.field} · ${upload.job.result.value} (sample from ${upload.fileName})`,
      );
    }
    const canIngestSample =
      upload.job?.status === "complete" &&
      upload.job.result.kind === "fixture" &&
      /\.pdf$/i.test(upload.fileName);
    if (
      canIngestSample ||
      upload.status !== "ready" ||
      !upload.job ||
      upload.job.status === "pending_dispatch"
    ) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "secondary";
      button.textContent = canIngestSample
        ? "Add PDF to profile"
        : upload.status === "ready"
          ? "Retry processing"
          : "Verify upload";
      button.addEventListener("click", () =>
        run("Checking upload…", async () => {
          if (upload.status !== "ready")
            await workspaceApi.verifyUpload(upload.id);
          await startJob(upload.id, /\.pdf$/i.test(upload.fileName));
          setFeedback("Upload verified. Processing queued.");
        }),
      );
      item.append(button);
    }
  }
  if (!resultList.children.length)
    appendItem(resultList, "Completed jobs will appear here.");
  const profile = data.profile;
  if (profile) {
    const values = [
      { label: "Full name", value: profile.fullName },
      { label: "Email", value: profile.email },
      { label: "Phone", value: profile.phone },
      ...profile.addresses,
    ].filter((entry) => entry.value);
    for (const { label, value } of values) {
      const term = document.createElement("dt");
      const description = document.createElement("dd");
      term.textContent = label;
      description.textContent = value;
      profileList.append(term, description);
    }
    if (!values.length) {
      const placeholder = document.createElement("div");
      placeholder.textContent = "You haven’t saved any details yet.";
      profileList.append(placeholder);
    }
  }
}

async function refresh() {
  window.clearTimeout(pollTimer);
  try {
    const data = await workspaceApi.list();
    render(data);
    if (pollFailed) setFeedback("");
    pollFailed = false;
    if (
      data.uploads.some(
        (upload) =>
          upload.job && ["queued", "processing"].includes(upload.job.status),
      )
    ) {
      pollTimer = window.setTimeout(() => void refresh(), 4_000);
    }
  } catch (error) {
    setFeedback(describeError(error));
    pollFailed = true;
    pollTimer = window.setTimeout(() => void refresh(), 10_000);
  }
}

function run(status: string, operation: () => Promise<void>) {
  if (active) return;
  setFeedback(status);
  const controls = Array.from(
    document.querySelectorAll<HTMLButtonElement>("button:not([disabled])"),
  );
  for (const control of controls) control.disabled = true;
  active = operation()
    .catch((error) => setFeedback(describeError(error)))
    .finally(async () => {
      await refresh();
      for (const control of controls) control.disabled = false;
      active = undefined;
    });
}

function showBasics() {
  editing = true;
  const basics = current?.profile ?? emptyProfile;
  for (const [name, value] of Object.entries({
    fullName: basics.fullName,
    email: basics.email,
    phone: basics.phone,
    home:
      basics.addresses.find((address) => address.label === "Home")?.value ?? "",
    work:
      basics.addresses.find((address) => address.label === "Work")?.value ?? "",
  })) {
    const field = profileForm.elements.namedItem(name);
    if (
      field instanceof HTMLInputElement ||
      field instanceof HTMLTextAreaElement
    )
      field.value = value;
  }
  if (current) render(current);
}
element("edit-profile").addEventListener("click", showBasics);

function saveBasics(profile: OnboardingProfile) {
  run("Saving your details…", async () => {
    if (current?.profile) {
      await workspaceApi.saveProfile(profile);
    } else {
      const submitted = JSON.stringify(profile);
      if (onboardingAttempt?.submitted !== submitted) {
        onboardingAttempt = { submitted, idempotencyKey: crypto.randomUUID() };
      }
      await workspaceApi.saveOnboarding({
        basics: profile,
        idempotencyKey: onboardingAttempt.idempotencyKey,
      });
      onboardingAttempt = undefined;
    }
    editing = false;
    showPanel("saved-info");
    setFeedback("");
  });
}
profileForm.addEventListener("submit", (event) => {
  event.preventDefault();
  const data = new FormData(profileForm);
  const read = (key: string) => String(data.get(key) ?? "").trim();
  const addresses: OnboardingProfile["addresses"] = [
    { label: "Home", value: read("home") },
    { label: "Work", value: read("work") },
  ];
  saveBasics({
    fullName: read("fullName"),
    email: read("email"),
    phone: read("phone"),
    addresses: addresses.filter((entry) => entry.value),
  });
});
element("skip").addEventListener("click", () =>
  saveBasics(current?.profile ?? emptyProfile),
);

async function upload(
  file: Blob,
  fileName: string,
  documentType: UploadRequest["documentType"],
) {
  if (!r2Origin) throw new Error("File storage is unavailable in this build.");
  if (file.size === 0 || file.size > maxUploadBytes)
    throw new Error("Choose a non-empty file up to 10 MB.");
  const ticket = await workspaceApi.openUpload({
    fileName,
    documentType,
    sizeBytes: file.size,
  });
  const url = new URL(ticket.uploadUrl);
  if (url.origin !== r2Origin || url.username || url.password) {
    throw new Error(
      "The upload location didn’t match this build’s file storage.",
    );
  }
  const response = await fetch(url, {
    method: "PUT",
    headers: ticket.headers,
    body: file,
    credentials: "omit",
    redirect: "error",
    signal: AbortSignal.timeout(60_000),
  });
  if (!response.ok) throw new Error("The file didn’t upload. Try again.");
  await workspaceApi.verifyUpload(ticket.documentId);
  return ticket.documentId;
}

async function queueVerified(documentId: string, pdf: boolean) {
  setFeedback("Upload verified. Starting processing…");
  await startJob(documentId, pdf);
  setFeedback("Upload verified. Processing queued.");
}

uploadForm.addEventListener("submit", (event) => {
  event.preventDefault();
  const input = element("upload-file");
  const file = input instanceof HTMLInputElement ? input.files?.[0] : undefined;
  if (!file) return;
  const extension = file.name.toLowerCase().split(".").pop();
  const type = extension === "txt" ? "text" : extension;
  if (type !== "pdf" && type !== "docx" && type !== "text") {
    setFeedback("Choose a PDF, DOCX, or TXT file.");
    return;
  }
  run("Uploading your file…", async () => {
    const documentId = await upload(file, file.name, type);
    uploadForm.reset();
    await queueVerified(documentId, type === "pdf");
  });
});
pasteForm.addEventListener("submit", (event) => {
  event.preventDefault();
  const input = element("paste-text");
  if (!(input instanceof HTMLTextAreaElement) || !input.value.trim()) return;
  const file = new Blob([input.value], { type: "text/plain" });
  run("Uploading your text…", async () => {
    const documentId = await upload(file, "Pasted text.txt", "text");
    pasteForm.reset();
    await queueVerified(documentId, false);
  });
});

element("sample-pdf").addEventListener("click", () => {
  run("Uploading the sample PDF…", async () => {
    const response = await fetch("/synthetic-upload.pdf");
    if (!response.ok) throw new Error("The sample PDF couldn’t be opened.");
    await queueVerified(
      await upload(await response.blob(), "synthetic-upload.pdf", "pdf"),
      true,
    );
  });
});

function followCitation() {
  const match = /^#source\/([0-9a-f-]{36})\/([1-9]\d*)$/i.exec(location.hash);
  if (location.hash === "#viewer") openViewer();
  else if (match?.[1]) openSource(match[1], Number(match[2]));
  else if (current?.profile) showPanel("saved-info");
}
window.addEventListener("hashchange", followCitation);
initialNotes = fetchNotes();
void refresh().then(() => {
  if (location.hash && current?.profile) followCitation();
  initialNotes = undefined;
  if (!current) return;
  const waiting = current.uploads.filter(
    (upload) =>
      upload.status === "ready" &&
      (!upload.job || upload.job.status === "pending_dispatch"),
  );
  if (!waiting.length) {
    setFeedback("");
    return;
  }
  run("Reconnecting to your pending uploads…", async () => {
    for (const upload of waiting)
      await startJob(upload.id, /\.pdf$/i.test(upload.fileName));
    setFeedback("");
  });
});
