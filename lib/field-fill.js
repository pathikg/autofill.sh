// Field filling with proper event dispatch for React/Vue/Angular

export function fillFields(fields, values) {
  const results = { filled: 0, skipped: 0, errors: [] };

  for (const field of fields) {
    const value = values[String(field.index)];
    if (!value) {
      results.skipped++;
      continue;
    }

    try {
      fillSingleField(field.element, value, field.type);
      results.filled++;
    } catch (err) {
      results.errors.push({ field: field.label, error: err.message });
    }
  }

  return results;
}

function fillSingleField(el, value, type) {
  if (el.tagName === "SELECT") {
    fillSelect(el, value);
  } else if (type === "textarea" || el.tagName === "TEXTAREA") {
    fillTextInput(el, value, "HTMLTextAreaElement");
  } else {
    fillTextInput(el, value, "HTMLInputElement");
  }
}

function fillTextInput(el, value, protoName) {
  // Use native setter to trigger React/Vue/Angular state updates
  const proto = window[protoName]?.prototype;
  const nativeSetter = proto
    ? Object.getOwnPropertyDescriptor(proto, "value")?.set
    : null;

  if (nativeSetter) {
    nativeSetter.call(el, value);
  } else {
    el.value = value;
  }

  // Dispatch events in order frameworks expect
  el.dispatchEvent(new Event("input", { bubbles: true }));
  el.dispatchEvent(new Event("change", { bubbles: true }));
  el.dispatchEvent(new FocusEvent("blur", { bubbles: true }));
}

function fillSelect(el, value) {
  const valueLower = value.toLowerCase();
  const options = Array.from(el.options);

  // Try exact match first
  let match = options.find(
    (o) =>
      o.textContent.trim().toLowerCase() === valueLower ||
      o.value.toLowerCase() === valueLower
  );

  // Then partial match
  if (!match) {
    match = options.find(
      (o) =>
        o.textContent.trim().toLowerCase().includes(valueLower) ||
        valueLower.includes(o.textContent.trim().toLowerCase())
    );
  }

  if (match) {
    el.value = match.value;
    el.dispatchEvent(new Event("change", { bubbles: true }));
    el.dispatchEvent(new FocusEvent("blur", { bubbles: true }));
  }
}
