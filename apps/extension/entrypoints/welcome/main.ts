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
          "sheet-meta": "Résumé.pdf / page 1",
          "sheet-title": "Experience",
          "sheet-body":
            "Avery Morgan · Product Designer. Designed accessible digital services for local government.",
          "sheet-source": "Source document",
        }
      : {
          "sheet-meta": "user.md / v2",
          "sheet-title": "Avery Morgan",
          "sheet-body":
            "Product designer with experience designing accessible public services.",
          "sheet-source": "↳ Résumé.pdf · page 1",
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

async function playQuickFill(stage: HTMLElement) {
  const fields = stage.querySelectorAll<HTMLInputElement>("input");
  const status = stage.querySelector<HTMLElement>("#fill-status");
  let filled = 0;
  stage.classList.add("playing");
  for (const [index, group] of groups.entries()) {
    const source = sources.item(index);
    source.classList.add("active");
    group.classList.add("receiving");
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
    }
    for (const field of group.querySelectorAll("input")) {
      field.value = field.dataset.sample ?? "";
      field.classList.add("filled");
      stage.style.setProperty("--progress", String(++filled / fields.length));
      if (!reduced.matches) await wait(100);
    }
    group.classList.remove("receiving");
    source.classList.remove("active");
    source.classList.add("sent");
  }
  if (status) status.textContent = `${filled} fields filled.`;
  stage.classList.remove("playing");
}
if (stage) {
  const observer = new IntersectionObserver(
    (entries) => {
      if (entries.some((entry) => entry.isIntersecting)) {
        observer.disconnect();
        void playQuickFill(stage);
      }
    },
    { threshold: 0.25 },
  );
  observer.observe(stage.querySelector(".sample-site") ?? stage);
}
