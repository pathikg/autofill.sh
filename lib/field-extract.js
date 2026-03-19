// Form field extraction utilities

export function extractFormFields(form) {
  const fields = [];
  const selector = [
    'input:not([type="hidden"]):not([type="submit"]):not([type="button"])',
    ':not([type="reset"]):not([type="file"]):not([type="image"])',
    ':not([type="checkbox"]):not([type="radio"])',
    ", textarea, select",
  ].join("");

  const elements = form.querySelectorAll(selector);

  elements.forEach((el, idx) => {
    // Skip invisible fields
    if (el.offsetParent === null && el.type !== "hidden") return;

    const field = {
      index: fields.length,
      element: el,
      id: el.id || "",
      name: el.name || "",
      type: el.type || el.tagName.toLowerCase(),
      label: getFieldLabel(el),
      placeholder: el.placeholder || "",
      options: [],
      currentValue: el.value || "",
    };

    if (el.tagName === "SELECT") {
      field.options = Array.from(el.options)
        .filter((o) => o.value)
        .map((o) => o.textContent.trim());
    }

    fields.push(field);
  });

  return fields;
}

function getFieldLabel(el) {
  // 1. aria-label
  const ariaLabel = el.getAttribute("aria-label");
  if (ariaLabel) return ariaLabel.trim();

  // 2. Explicit <label for="...">
  if (el.id) {
    const label = document.querySelector(`label[for="${CSS.escape(el.id)}"]`);
    if (label) return label.textContent.trim();
  }

  // 3. Parent <label>
  const parentLabel = el.closest("label");
  if (parentLabel) {
    const text = parentLabel.textContent.trim();
    if (text) return text;
  }

  // 4. aria-labelledby
  const labelledBy = el.getAttribute("aria-labelledby");
  if (labelledBy) {
    const labelEl = document.getElementById(labelledBy);
    if (labelEl) return labelEl.textContent.trim();
  }

  // 5. Previous sibling text
  const prev = el.previousElementSibling;
  if (prev && (prev.tagName === "LABEL" || prev.tagName === "SPAN")) {
    return prev.textContent.trim();
  }

  // 6. Nearby text in parent
  const parent = el.parentElement;
  if (parent) {
    const siblings = Array.from(parent.childNodes);
    for (const node of siblings) {
      if (node === el) break;
      if (node.nodeType === Node.TEXT_NODE && node.textContent.trim()) {
        return node.textContent.trim();
      }
    }
  }

  // 7. Fallback to placeholder or name
  return el.placeholder || el.name || el.id || "";
}

// Serialize fields for API (strip DOM elements)
export function serializeFields(fields) {
  return fields.map((f) => ({
    index: f.index,
    label: f.label,
    type: f.type,
    placeholder: f.placeholder,
    options: f.options,
  }));
}
