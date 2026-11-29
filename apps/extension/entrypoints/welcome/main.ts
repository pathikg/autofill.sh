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

const quickFill = getTab("quick-fill");
const fields = document.querySelectorAll<HTMLInputElement>("#quick-demo input");
const fillStatus = document.getElementById("fill-status");
const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
const wait = (ms: number) =>
  new Promise((resolve) => window.setTimeout(resolve, ms));

async function playQuickFill() {
  if (!fillStatus || quickFill.disabled) return;
  observer.disconnect();
  quickFill.disabled = true;
  quickFill.textContent = "Quick fill";
  fillStatus.textContent = "";
  for (const field of fields) {
    field.value = "";
    field.classList.remove("filled");
  }
  if (!reducedMotion.matches) {
    quickFill.classList.add("demo-click");
    await wait(850);
    quickFill.classList.remove("demo-click");
  }
  fillStatus.textContent = "Filling…";
  for (const field of fields) {
    const value = field.dataset.sample ?? "";
    field.classList.add("filled");
    if (!reducedMotion.matches) {
      field.classList.add("writing");
      for (const letter of value) {
        if (reducedMotion.matches) break;
        field.value += letter;
        await wait(28);
      }
      field.classList.remove("writing");
    }
    field.value = value;
  }
  fillStatus.textContent = `${fields.length} fields filled.`;
  quickFill.textContent = "Replay Quick fill";
  quickFill.disabled = false;
}

const observer = new IntersectionObserver(
  (entries) => {
    if (entries.some((entry) => entry.intersectionRatio >= 0.5))
      void playQuickFill();
  },
  { threshold: 0.5 },
);
const sampleSite = quickFill.closest(".sample-site");
if (sampleSite) observer.observe(sampleSite);
quickFill.addEventListener("click", playQuickFill);
