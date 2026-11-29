import "../../features/auth/account-controls";
import "./style.css";

function getTab(id: string) {
  const button = document.getElementById(id);
  if (!(button instanceof HTMLButtonElement))
    throw Error("Missing preview tab");
  return button;
}
const notes = getTab("notes-tab");
const source = getTab("source-tab");
function preview(isSource: boolean) {
  notes.setAttribute("aria-pressed", String(!isSource));
  source.setAttribute("aria-pressed", String(isSource));
  for (const [id, value] of Object.entries(
    isSource
      ? {
          "sheet-meta": "Biscuit’s résumé.pdf / page 1",
          "sheet-title": "Experience",
          "sheet-body":
            "Bed tester, Nap Works. Tested 42 dog beds. Rejected one for squeaking when I rolled over.",
          "sheet-source": "Source document",
        }
      : {
          "sheet-meta": "user.md / v2",
          "sheet-title": "Biscuit Crumb",
          "sheet-body":
            "Biscuit is the bulldog who tests every dog bed at Nap Works. He signs off by falling asleep.",
          "sheet-source": "↳ Biscuit’s résumé.pdf · page 1",
        },
  )) {
    const node = document.getElementById(id);
    if (node) node.textContent = value;
  }
}
notes.addEventListener("click", () => preview(false));
source.addEventListener("click", () => preview(true));

const stage = document.querySelector<HTMLElement>("#quick-demo");
const groups = document.querySelectorAll<HTMLFieldSetElement>(
  "#quick-demo fieldset",
);
const sources = document.querySelectorAll<HTMLElement>(".source-groups span");
const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

let sequence = 0;

async function playQuickFill(stage: HTMLElement, run: number) {
  const fields = stage.querySelectorAll<HTMLInputElement>("input");
  const status = stage.querySelector<HTMLElement>("#fill-status");
  stage.style.setProperty("--progress", "0");
  for (const field of fields) {
    field.value = "";
    field.classList.remove("filled");
  }
  for (const source of sources) source.classList.remove("active", "sent");
  if (status) status.textContent = "";
  let filled = 0;
  for (const [index, group] of groups.entries()) {
    const source = sources.item(index);
    source.classList.add("active");
    if (!reduced.matches) {
      const origin = source.getBoundingClientRect();
      const dest = group.getBoundingClientRect();
      const box = stage.getBoundingClientRect();
      const chip = document.createElement("span");
      chip.className = "flying-chip";
      chip.setAttribute("aria-hidden", "true");
      chip.textContent = source.textContent;
      chip.style.left = `${origin.left - box.left}px`;
      chip.style.top = `${origin.top - box.top}px`;
      stage.append(chip);
      const dx = dest.left - origin.left + 10;
      const dy = dest.top - origin.top;
      const flight = chip.animate(
        [
          { transform: "translate(0,0)", opacity: 0 },
          {
            transform: `translate(${dx * 0.45}px,${dy * 0.45 - 24}px)`,
            opacity: 1,
            offset: 0.45,
          },
          { transform: `translate(${dx}px,${dy}px) scale(.85)`, opacity: 0 },
        ],
        { duration: 480, easing: "ease-in-out" },
      );
      await flight.finished;
      chip.remove();
      if (run !== sequence) return;
    }
    for (const field of group.querySelectorAll("input")) {
      field.value = field.dataset.sample ?? "";
      field.classList.add("filled");
      stage.style.setProperty("--progress", String(++filled / fields.length));
      if (!reduced.matches) await wait(100);
      if (run !== sequence) return;
    }
    source.classList.remove("active");
    source.classList.add("sent");
  }
  if (status) status.textContent = `${filled} fields filled.`;
}
if (stage) {
  const scene = stage;
  let inView = false;
  let nextRun: number | undefined;
  function stop() {
    sequence++;
    window.clearTimeout(nextRun);
    scene.querySelector(".flying-chip")?.remove();
  }
  async function start() {
    stop();
    const run = sequence;
    await playQuickFill(scene, run);
    if (run === sequence && inView && !document.hidden && !reduced.matches)
      nextRun = window.setTimeout(start, 3500);
  }
  function sync() {
    if (inView && !document.hidden) void start();
    else stop();
  }
  const observer = new IntersectionObserver(
    ([entry]) => {
      inView = (entry?.intersectionRatio ?? 0) >= 0.25;
      sync();
    },
    { threshold: 0.25 },
  );
  observer.observe(scene.querySelector(".sample-site") ?? scene);
  document.addEventListener("visibilitychange", sync);
  reduced.addEventListener("change", sync);
  getTab("quick-fill").addEventListener("click", start);
}

const documents =
  document.querySelectorAll<HTMLButtonElement>("[data-document]");
const mapDetails = document.querySelectorAll("#profile-map [data-source]");
function highlightDocument(button: HTMLButtonElement, announce: boolean) {
  const facts: string[] = [];
  for (const [index, card] of documents.entries()) {
    card.setAttribute("aria-pressed", String(card === button));
    if (card === button)
      card.parentElement?.style.setProperty("--active-row", String(index));
  }
  for (const detail of mapDetails) {
    const selected =
      detail.getAttribute("data-source") === button.dataset.document;
    detail.classList.toggle("selected", selected);
    if (selected && detail.classList.contains("fact-node")) {
      facts.push(
        `${detail.querySelector("small")?.textContent}: ${detail.querySelector("strong")?.textContent}`,
      );
    }
  }
  const summary = document.getElementById("document-summary");
  if (summary) summary.textContent = announce ? facts.join(". ") : "";
}
const documentSection = document.getElementById("how");
if (documentSection && documents.length) {
  let selected = 0;
  let visible = false;
  let timer: number | undefined;
  function schedule() {
    window.clearTimeout(timer);
    if (!visible || document.hidden || reduced.matches) return;
    timer = window.setTimeout(() => {
      selected = (selected + 1) % documents.length;
      highlightDocument(documents.item(selected), false);
      schedule();
    }, 1000);
  }
  for (const [index, card] of documents.entries()) {
    card.addEventListener("click", () => {
      selected = index;
      highlightDocument(card, true);
      schedule();
    });
  }
  highlightDocument(documents.item(selected), false);
  const observer = new IntersectionObserver(
    ([entry]) => {
      visible = (entry?.intersectionRatio ?? 0) >= 0.25;
      schedule();
    },
    { threshold: 0.25 },
  );
  observer.observe(documentSection);
  reduced.addEventListener("change", schedule);
  document.addEventListener("visibilitychange", schedule);
}
