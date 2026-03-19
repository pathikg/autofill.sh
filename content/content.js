// Content script — two-phase AI form detection and filling

(function () {
  const BUTTON_CLASS = "autofill-sh-btn";
  const BADGE_CLASS = "autofill-sh-badge";
  const MARKER_ATTR = "data-autofill-id";
  let settings = { enabled: true, pageMode: false };

  // Track last right-clicked element
  let lastRightClickedEl = null;
  document.addEventListener("contextmenu", (e) => {
    lastRightClickedEl = e.target;
  });

  // Listen for context menu messages from background
  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    console.log("[autofill.sh] Received message:", message.type);
    if (message.type === "FILL_SECTION_AT_CLICK") {
      if (lastRightClickedEl) {
        console.log("[autofill.sh] Filling section near:", lastRightClickedEl.tagName, lastRightClickedEl.className);
        fillSection(lastRightClickedEl);
      } else {
        console.log("[autofill.sh] No right-click target found");
      }
    }
    return true;
  });

  // Init
  async function init() {
    const stored = await chrome.storage.local.get(["settings", "context"]);
    settings = stored.settings || settings;
    const hasContext = !!stored.context;

    if (!settings.enabled || !hasContext) return;

    injectFloatingButton();

    // Listen for settings changes
    chrome.storage.onChanged.addListener((changes) => {
      if (changes.settings) {
        settings = changes.settings.newValue || settings;
      }
    });
  }

  // Floating button + prompt panel
  function injectFloatingButton() {
    if (document.querySelector(`.${BUTTON_CLASS}`)) return;

    // Container for button + panel
    const wrapper = document.createElement("div");
    wrapper.className = "autofill-sh-wrapper";

    // Prompt panel (hidden by default)
    const panel = document.createElement("div");
    panel.className = "autofill-sh-panel";
    panel.innerHTML = `
      <textarea class="autofill-sh-prompt" placeholder="e.g. &quot;fill employment details&quot; or &quot;just name and email&quot; or leave empty to fill all"></textarea>
      <div class="autofill-sh-panel-actions">
        <span class="autofill-sh-status"></span>
        <button type="button" class="autofill-sh-go">Fill →</button>
      </div>
    `;

    // Toggle button
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = `${BUTTON_CLASS} ${BUTTON_CLASS}--page`;
    btn.innerHTML = `<span class="${BADGE_CLASS}">⚡ autofill.sh</span>`;

    let panelOpen = false;

    btn.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      panelOpen = !panelOpen;
      panel.style.display = panelOpen ? "flex" : "none";
      if (panelOpen) {
        panel.querySelector(".autofill-sh-prompt").focus();
      }
    });

    // Fill button inside panel
    const goBtn = panel.querySelector(".autofill-sh-go");
    const promptInput = panel.querySelector(".autofill-sh-prompt");
    const statusEl = panel.querySelector(".autofill-sh-status");

    // Enter key triggers fill
    promptInput.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && !e.shiftKey) {
        e.preventDefault();
        goBtn.click();
      }
    });

    goBtn.addEventListener("click", async (e) => {
      e.preventDefault();
      e.stopPropagation();
      const userPrompt = promptInput.value.trim();
      await runAutofill(goBtn, statusEl, userPrompt);
    });

    wrapper.appendChild(panel);
    wrapper.appendChild(btn);
    document.body.appendChild(wrapper);
  }

  async function runAutofill(btn, statusEl, userPrompt) {
    btn.disabled = true;
    btn.textContent = "Filling...";
    statusEl.textContent = "";

    try {
      const stored = await chrome.storage.local.get(["context", "apiKey", "settings"]);
      if (!stored.apiKey) throw new Error("No API key");
      if (!stored.context) throw new Error("No context");

      const s = stored.settings || {};
      const analyzeModel = s.fillModel || "google/gemini-3-flash-preview";
      const fillModel = s.fillModel || "google/gemini-3-flash-preview";

      // --- Phase 1: Analyze page (cached, invalidated by element changes) ---
      statusEl.textContent = "Analyzing page...";
      const cacheKey = getCacheKey();
      const { pageCache = {} } = await chrome.storage.local.get("pageCache");
      let identifiedFields = null;

      const currentFingerprint = buildPageFingerprint();

      const cached = pageCache[cacheKey];
      if (cached && cached.fingerprint === currentFingerprint) {
        statusEl.textContent = "Using cached analysis...";
        identifiedFields = cached.fields;
        retagElements(identifiedFields);
      }

      if (!identifiedFields || identifiedFields.length === 0) {
        statusEl.textContent = "Analyzing page...";

        const pageSnapshot = buildPageSnapshot();

        const analysisResponse = await chrome.runtime.sendMessage({
          type: "ANALYZE_PAGE",
          apiKey: stored.apiKey,
          model: analyzeModel,
          snapshot: pageSnapshot,
        });

        if (analysisResponse.error) throw new Error(analysisResponse.error);

        identifiedFields = analysisResponse.fields;
        if (!identifiedFields || identifiedFields.length === 0) {
          throw new Error("No fillable fields found");
        }

        pageCache[cacheKey] = {
          fields: identifiedFields,
          fingerprint: currentFingerprint,
          url: window.location.href,
        };
        await chrome.storage.local.set({ pageCache });
      }

      // --- Phase 2: Fill fields ---
      statusEl.textContent = `Filling ${identifiedFields.length} fields...`;

      const fillResponse = await chrome.runtime.sendMessage({
        type: "FILL_FORM",
        apiKey: stored.apiKey,
        model: fillModel,
        context: stored.context,
        fields: identifiedFields,
        userPrompt,
      });

      if (fillResponse.error) throw new Error(fillResponse.error);

      const results = applyValues(fillResponse.values);
      statusEl.textContent = `✓ ${results.filled} filled`;
      btn.textContent = "Fill →";
      btn.disabled = false;

      setTimeout(() => { statusEl.textContent = ""; }, 3000);
    } catch (err) {
      statusEl.textContent = `✗ ${err.message}`;
      btn.textContent = "Fill →";
      btn.disabled = false;

      setTimeout(() => { statusEl.textContent = ""; }, 4000);
    }
  }

  // --- Right-click "Fill this section" ---
  async function fillSection(clickedEl) {
    // Find the nearest section/container with inputs around the click target
    const container = findSectionContainer(clickedEl);
    if (!container) return;

    // Highlight the detected section briefly
    container.style.outline = "2px dashed #4ade80";
    container.style.outlineOffset = "4px";

    try {
      const stored = await chrome.storage.local.get(["context", "apiKey", "settings"]);
      if (!stored.apiKey || !stored.context) return;

      const s = stored.settings || {};
      const model = s.fillModel || "google/gemini-3-flash-preview";

      // Tag interactive elements inside this container
      const interactiveSelector = [
        "input", "textarea", "select",
        '[contenteditable="true"]', '[role="textbox"]',
        '[role="combobox"]', '[role="listbox"]', '[role="spinbutton"]',
      ].join(", ");

      const elements = container.querySelectorAll(interactiveSelector);
      const taggedElements = [];
      let idCounter = 0;

      elements.forEach((el) => {
        const type = el.type?.toLowerCase();
        if (type === "hidden" || type === "submit" || type === "button" || type === "reset" || type === "file" || type === "image") return;
        if (el.offsetParent === null) return;

        const id = `ctx_${idCounter++}`;
        el.setAttribute(MARKER_ATTR, id);

        taggedElements.push({
          id,
          tag: el.tagName.toLowerCase(),
          type: el.type || "",
          role: el.getAttribute("role") || "",
          placeholder: el.placeholder || "",
          name: el.name || "",
          ariaLabel: el.getAttribute("aria-label") || "",
          currentValue: el.value || el.textContent?.trim().substring(0, 50) || "",
          isRequired: el.required || el.getAttribute("aria-required") === "true",
          options: el.tagName === "SELECT"
            ? Array.from(el.options).filter((o) => o.value).map((o) => o.textContent.trim())
            : [],
        });
      });

      if (taggedElements.length === 0) {
        container.style.outline = "";
        container.style.outlineOffset = "";
        return;
      }

      // Get section text for context
      const sectionText = container.textContent.trim().substring(0, 4000);

      // Analyze just this section
      const elementsDesc = taggedElements
        .map((el) => {
          let desc = `[${el.id}] <${el.tag}`;
          if (el.type) desc += ` type="${el.type}"`;
          if (el.name) desc += ` name="${el.name}"`;
          if (el.placeholder) desc += ` placeholder="${el.placeholder}"`;
          if (el.ariaLabel) desc += ` aria-label="${el.ariaLabel}"`;
          desc += `>`;
          if (el.options?.length) desc += ` Options: [${el.options.join(", ")}]`;
          return desc;
        })
        .join("\n");

      const analysisResponse = await chrome.runtime.sendMessage({
        type: "ANALYZE_PAGE",
        apiKey: stored.apiKey,
        model,
        snapshot: {
          url: window.location.href,
          title: document.title,
          pageText: sectionText,
          elements: taggedElements,
        },
      });

      if (analysisResponse.error) throw new Error(analysisResponse.error);
      if (!analysisResponse.fields?.length) throw new Error("No fields found");

      // Fill
      const fillResponse = await chrome.runtime.sendMessage({
        type: "FILL_FORM",
        apiKey: stored.apiKey,
        model,
        context: stored.context,
        fields: analysisResponse.fields,
        userPrompt: "",
      });

      if (fillResponse.error) throw new Error(fillResponse.error);
      applyValues(fillResponse.values);

      container.style.outline = "2px solid #4ade80";
      setTimeout(() => {
        container.style.outline = "";
        container.style.outlineOffset = "";
      }, 2000);
    } catch (err) {
      container.style.outline = "2px solid #f87171";
      setTimeout(() => {
        container.style.outline = "";
        container.style.outlineOffset = "";
      }, 2000);
    }
  }

  function findSectionContainer(el) {
    // Walk up from clicked element to find a meaningful section with inputs
    const interactiveSelector =
      'input:not([type="hidden"]):not([type="submit"]):not([type="button"]), textarea, select, [contenteditable="true"], [role="textbox"]';

    let current = el;
    for (let i = 0; i < 20; i++) {
      if (!current || current === document.body) break;

      // Check if this element is or is inside a form, section, fieldset, or div with inputs
      const tag = current.tagName;
      const role = current.getAttribute("role");
      const inputs = current.querySelectorAll(interactiveSelector);

      if (inputs.length >= 1 && (
        tag === "FORM" || tag === "FIELDSET" || tag === "SECTION" ||
        tag === "ARTICLE" || role === "form" || role === "group" ||
        (tag === "DIV" && inputs.length >= 1 && current.children.length > 1)
      )) {
        return current;
      }

      current = current.parentElement;
    }

    // Fallback: just use the immediate parent with at least 1 input
    current = el;
    for (let i = 0; i < 10; i++) {
      if (!current || current === document.body) break;
      if (current.querySelectorAll(interactiveSelector).length >= 1) {
        return current;
      }
      current = current.parentElement;
    }

    return null;
  }

  // Build a snapshot of the page for the analyzer model
  function buildPageSnapshot() {
    // 1. Tag all interactive elements with unique IDs
    const interactiveSelector = [
      "input",
      "textarea",
      "select",
      '[contenteditable="true"]',
      '[role="textbox"]',
      '[role="combobox"]',
      '[role="listbox"]',
      '[role="spinbutton"]',
    ].join(", ");

    const elements = document.querySelectorAll(interactiveSelector);
    const taggedElements = [];
    let idCounter = 0;

    elements.forEach((el) => {
      // Skip hidden, submit, button, file inputs
      const type = el.type?.toLowerCase();
      if (type === "hidden" || type === "submit" || type === "button" || type === "reset" || type === "file" || type === "image") return;
      if (el.offsetParent === null && !el.closest('[style*="position: fixed"]')) return;

      const id = `af_${idCounter++}`;
      el.setAttribute(MARKER_ATTR, id);

      const info = {
        id,
        tag: el.tagName.toLowerCase(),
        type: el.type || "",
        role: el.getAttribute("role") || "",
        placeholder: el.placeholder || "",
        name: el.name || "",
        ariaLabel: el.getAttribute("aria-label") || "",
        currentValue: el.value || el.textContent?.trim().substring(0, 50) || "",
        isRequired: el.required || el.getAttribute("aria-required") === "true",
      };

      // Get options for selects
      if (el.tagName === "SELECT") {
        info.options = Array.from(el.options)
          .filter((o) => o.value)
          .map((o) => o.textContent.trim());
      }

      // Checkbox/radio state
      if (type === "checkbox" || type === "radio") {
        info.checked = el.checked;
      }

      taggedElements.push(info);
    });

    // 2. Build a simplified text representation of the page
    const pageText = extractVisibleText(document.body);

    return {
      url: window.location.href,
      title: document.title,
      pageText: pageText.substring(0, 8000), // Cap at 8k chars
      elements: taggedElements,
    };
  }

  function extractVisibleText(root) {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
      acceptNode: (node) => {
        const parent = node.parentElement;
        if (!parent) return NodeFilter.FILTER_REJECT;
        if (parent.closest("script, style, noscript, svg")) return NodeFilter.FILTER_REJECT;
        if (parent.offsetParent === null && !parent.closest('[style*="position: fixed"]')) return NodeFilter.FILTER_REJECT;

        const text = node.textContent.trim();
        if (!text) return NodeFilter.FILTER_REJECT;
        return NodeFilter.FILTER_ACCEPT;
      },
    });

    const chunks = [];
    while (walker.nextNode()) {
      const text = walker.currentNode.textContent.trim();
      if (text) chunks.push(text);
    }
    return chunks.join(" ");
  }

  // Apply AI-returned values to the DOM elements
  function applyValues(values) {
    const results = { filled: 0, skipped: 0 };

    for (const [id, value] of Object.entries(values)) {
      if (!value) {
        results.skipped++;
        continue;
      }

      const el = document.querySelector(`[${MARKER_ATTR}="${id}"]`);
      if (!el) {
        results.skipped++;
        continue;
      }

      try {
        if (el.tagName === "SELECT") {
          fillSelect(el, value);
        } else if (el.type === "checkbox" || el.type === "radio") {
          fillCheckable(el, value);
        } else if (el.getAttribute("contenteditable") === "true" || el.getAttribute("role") === "textbox") {
          fillContentEditable(el, value);
        } else {
          fillInput(el, value);
        }

        // Green outline feedback
        el.style.outline = "2px solid #4ade80";
        setTimeout(() => (el.style.outline = ""), 2500);

        results.filled++;
      } catch {
        results.skipped++;
      }
    }

    return results;
  }

  function fillInput(el, value) {
    const proto =
      el.tagName === "TEXTAREA"
        ? HTMLTextAreaElement.prototype
        : HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;

    if (setter) setter.call(el, value);
    else el.value = value;

    el.dispatchEvent(new Event("focus", { bubbles: true }));
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
    el.dispatchEvent(new FocusEvent("blur", { bubbles: true }));
  }

  function fillSelect(el, value) {
    const vLower = value.toLowerCase();
    const opts = Array.from(el.options);
    const match =
      opts.find((o) => o.textContent.trim().toLowerCase() === vLower) ||
      opts.find((o) => o.value.toLowerCase() === vLower) ||
      opts.find((o) => o.textContent.trim().toLowerCase().includes(vLower)) ||
      opts.find((o) => vLower.includes(o.textContent.trim().toLowerCase()));

    if (match) {
      el.value = match.value;
      el.dispatchEvent(new Event("change", { bubbles: true }));
      el.dispatchEvent(new FocusEvent("blur", { bubbles: true }));
    }
  }

  function fillCheckable(el, value) {
    const shouldCheck =
      value === true ||
      value === "true" ||
      value === "yes" ||
      value === "Yes" ||
      value === el.value;
    if (el.checked !== shouldCheck) {
      el.click();
    }
  }

  function fillContentEditable(el, value) {
    el.focus();
    el.textContent = value;
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
    el.dispatchEvent(new FocusEvent("blur", { bubbles: true }));
  }

  // Fingerprint — hash of element count, types, names, placeholders
  // If the page structure changes (fields added/removed/renamed), fingerprint changes → cache invalidated
  function buildPageFingerprint() {
    const interactiveSelector = [
      "input", "textarea", "select",
      '[contenteditable="true"]', '[role="textbox"]',
      '[role="combobox"]', '[role="listbox"]', '[role="spinbutton"]',
    ].join(", ");

    const elements = document.querySelectorAll(interactiveSelector);
    const parts = [];

    elements.forEach((el) => {
      const type = el.type?.toLowerCase();
      if (type === "hidden" || type === "submit" || type === "button" || type === "reset" || type === "file" || type === "image") return;
      if (el.offsetParent === null && !el.closest('[style*="position: fixed"]')) return;

      parts.push(`${el.tagName}|${el.type || ""}|${el.name || ""}|${el.placeholder || ""}`);
    });

    return parts.join(";;");
  }

  // Cache key — use pathname to group same form pages, ignore query params noise
  function getCacheKey() {
    const url = new URL(window.location.href);
    return `${url.hostname}${url.pathname}`;
  }

  // Re-tag DOM elements with data-autofill-id from cached analysis
  // Matches cached fields back to current DOM by tag + type + name + placeholder
  function retagElements(fields) {
    const interactiveSelector = [
      "input", "textarea", "select",
      '[contenteditable="true"]', '[role="textbox"]',
      '[role="combobox"]', '[role="listbox"]', '[role="spinbutton"]',
    ].join(", ");

    const elements = Array.from(document.querySelectorAll(interactiveSelector)).filter((el) => {
      const type = el.type?.toLowerCase();
      if (type === "hidden" || type === "submit" || type === "button" || type === "reset" || type === "file" || type === "image") return false;
      if (el.offsetParent === null && !el.closest('[style*="position: fixed"]')) return false;
      return true;
    });

    // Build a lookup from the cached fields by their original properties
    for (const field of fields) {
      // Try to find the matching element — the af_N id corresponds to the order they appeared
      const idx = parseInt(field.id.replace("af_", ""), 10);
      if (idx < elements.length) {
        elements[idx].setAttribute(MARKER_ATTR, field.id);
      }
    }
  }

  function debounce(fn, ms) {
    let timer;
    return (...args) => {
      clearTimeout(timer);
      timer = setTimeout(() => fn(...args), ms);
    };
  }

  // Go
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
