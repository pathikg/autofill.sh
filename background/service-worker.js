// Background service worker — handles API calls to avoid CORS in content scripts

const OPENROUTER_URL = "https://openrouter.ai/api/v1/chat/completions";

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message.type === "PARSE_DOCUMENT") {
    handleParse(message)
      .then(sendResponse)
      .catch((err) => sendResponse({ error: err.message }));
    return true;
  }

  if (message.type === "ANALYZE_PAGE") {
    handleAnalyzePage(message)
      .then(sendResponse)
      .catch((err) => sendResponse({ error: err.message }));
    return true;
  }

  if (message.type === "FILL_FORM") {
    handleFill(message)
      .then(sendResponse)
      .catch((err) => sendResponse({ error: err.message }));
    return true;
  }
});

async function callOpenRouter(apiKey, model, messages, maxTokens = 2048) {
  const response = await fetch(OPENROUTER_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiKey}`,
      "HTTP-Referer": "https://autofill.sh",
      "X-Title": "autofill.sh",
    },
    body: JSON.stringify({
      model,
      messages,
      temperature: 0.1,
      max_tokens: maxTokens,
    }),
  });

  if (!response.ok) {
    const err = await response.json().catch(() => ({}));
    throw new Error(
      err.error?.message || `OpenRouter API error: ${response.status}`
    );
  }

  const data = await response.json();
  return data.choices[0].message.content;
}

// --- Phase 0: Document Parsing ---
async function handleParse({ apiKey, model, rawText, imageData, fileName }) {
  const systemMsg = {
    role: "system",
    content: `You are a document parser. Extract ALL information from the provided document and output it as clean, structured markdown. Include every detail — personal info, contact details, work experience, education, skills, certifications, projects, achievements, and any other relevant data. Preserve exact dates, numbers, company names, and titles. Do not summarize or omit anything.`,
  };

  let userContent;

  if (imageData) {
    userContent = {
      role: "user",
      content: [
        {
          type: "text",
          text: `Parse this document image (${fileName}) and extract all information as structured markdown:`,
        },
        {
          type: "image_url",
          image_url: {
            url: `data:${imageData.mimeType};base64,${imageData.base64}`,
          },
        },
      ],
    };
  } else {
    userContent = {
      role: "user",
      content: `Parse this document (${fileName}) and extract all information as structured markdown:\n\n${rawText}`,
    };
  }

  const result = await callOpenRouter(apiKey, model, [systemMsg, userContent], 4096);
  return { parsedMd: result };
}

// --- Phase 1: Page Analysis ---
// AI reads the page content + all interactive elements and identifies which are fillable form fields
async function handleAnalyzePage({ apiKey, model, snapshot }) {
  const elementsDesc = snapshot.elements
    .map((el) => {
      let desc = `[${el.id}] <${el.tag}`;
      if (el.type) desc += ` type="${el.type}"`;
      if (el.role) desc += ` role="${el.role}"`;
      if (el.name) desc += ` name="${el.name}"`;
      if (el.placeholder) desc += ` placeholder="${el.placeholder}"`;
      if (el.ariaLabel) desc += ` aria-label="${el.ariaLabel}"`;
      if (el.isRequired) desc += ` required`;
      desc += `>`;
      if (el.options?.length) desc += ` Options: [${el.options.join(", ")}]`;
      if (el.currentValue) desc += ` Current value: "${el.currentValue}"`;
      return desc;
    })
    .join("\n");

  const messages = [
    {
      role: "system",
      content: `You are a page analyzer for a form autofill tool. You are given:
1. The visible text content of a web page
2. A list of all interactive elements found on the page

Your job is to identify which elements are fillable form fields (things a user would type into, select from, or check to submit an application/form). Analyze the surrounding page text to understand what each field is asking for.

Return ONLY valid JSON — an array of objects with this structure:
[
  {
    "id": "af_0",
    "label": "What this field is asking for (e.g. 'First Name', 'Years of experience', etc.)",
    "type": "text|textarea|select|checkbox|radio|email|tel|url|number|date|contenteditable",
    "placeholder": "placeholder text if any",
    "options": ["option1", "option2"] // only for select/dropdown fields
  }
]

Rules:
- ONLY include elements that are actual form fields a user would fill out
- SKIP navigation elements, search bars, login fields, cookie banners, chat widgets
- Use the page text to determine the REAL label/question for each field — often the label is in a paragraph or heading above the input, not in the input attributes
- For textareas with long questions above them, use the FULL question as the label
- Return an empty array [] if no fillable form fields are found
- Return ONLY the JSON array, no explanation`,
    },
    {
      role: "user",
      content: `PAGE URL: ${snapshot.url}
PAGE TITLE: ${snapshot.title}

PAGE TEXT CONTENT:
${snapshot.pageText}

INTERACTIVE ELEMENTS FOUND:
${elementsDesc}

Identify the fillable form fields and return as JSON array:`,
    },
  ];

  const response = await callOpenRouter(apiKey, model, messages, 2048);

  // Extract JSON array from response
  const jsonMatch = response.match(/\[[\s\S]*\]/);
  if (!jsonMatch) return { fields: [] };

  const fields = JSON.parse(jsonMatch[0]);
  return { fields };
}

// --- Phase 2: Form Filling ---
// AI maps user context to the identified form fields
async function handleFill({ apiKey, model, context, fields, userPrompt }) {
  const fieldDescriptions = fields
    .map((f) => {
      let desc = `[${f.id}] Label: "${f.label}", Type: "${f.type}"`;
      if (f.placeholder) desc += `, Placeholder: "${f.placeholder}"`;
      if (f.options?.length)
        desc += `, Options: [${f.options.map((o) => `"${o}"`).join(", ")}]`;
      return desc;
    })
    .join("\n");

  const promptInstruction = userPrompt
    ? `\nUSER INSTRUCTION: ${userPrompt}\nOnly fill the fields that match the user's instruction. Leave all other fields as empty string "".`
    : "";

  const messages = [
    {
      role: "system",
      content: `You are a form-filling assistant. Given a user's profile context and a list of form fields, return a JSON object that maps field IDs to the values that should be filled in.

Rules:
- Use ONLY information from the provided context
- For select/dropdown fields, pick the closest matching option from the given options list
- For open-ended questions, write a natural, concise answer based on the user's profile
- For fields you cannot confidently fill from the context, use an empty string ""
- If the user gives a specific instruction, ONLY fill fields relevant to that instruction
- Return ONLY valid JSON, no explanation
- Keys must be the field ID strings (e.g. "af_0", "af_1")`,
    },
    {
      role: "user",
      content: `MY PROFILE:\n${context}\n\nFORM FIELDS:\n${fieldDescriptions}${promptInstruction}\n\nReturn JSON mapping field IDs to values:`,
    },
  ];

  const response = await callOpenRouter(apiKey, model, messages, 2048);

  const jsonMatch = response.match(/\{[\s\S]*\}/);
  if (!jsonMatch) throw new Error("Invalid response: no JSON found");

  return { values: JSON.parse(jsonMatch[0]) };
}

// --- Context Menu ---
chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.create({
    id: "autofill-section",
    title: "Fill this section with autofill.sh",
    contexts: ["all"],
  });
});

chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  if (info.menuItemId === "autofill-section" && tab?.id) {
    try {
      await chrome.tabs.sendMessage(tab.id, { type: "FILL_SECTION_AT_CLICK" });
    } catch (err) {
      console.error("autofill.sh: Failed to send message to tab", err);
    }
  }
});

// Open dashboard on extension icon click (when no popup configured)
chrome.action.onClicked.addListener(() => {
  chrome.tabs.create({
    url: chrome.runtime.getURL("dashboard/dashboard.html"),
  });
});
