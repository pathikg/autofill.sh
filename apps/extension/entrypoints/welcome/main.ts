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
