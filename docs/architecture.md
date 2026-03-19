# autofill.sh — Architecture

## Overview

A Chromium browser extension that autofills job application forms (and any web form) using context parsed from user-uploaded documents (resume, CV, certs, etc.) via AI.

## Core Pipeline

```
[User Uploads Docs] → [Parse via Gemini Flash Lite] → [Stored MD Context]
                                                            ↓
[User clicks Fill on form] → [Extract form fields] → [Gemini Flash + MD Context] → [Fill fields]
```

### Step 1 — Document Parsing (one-time per doc)

- User uploads files (PDF, DOCX, TXT, MD, images) via the dashboard
- **Images** (PNG, JPG, WEBP): sent as base64 via OpenRouter's multimodal image_url format
- **Text files** (TXT, MD, DOCX): read as text and sent as message content
- Parsed by `google/gemini-3.1-flash-lite-preview` via OpenRouter
- Model extracts structured info and outputs markdown
- All parsed docs are merged into a single MD context stored in `chrome.storage.local`

### Step 2 — Form Filling (per form interaction)

- Content script detects `<form>` elements on the page
- Extracts field metadata: label, name, id, placeholder, type, options
- Sends field list + MD context to `google/gemini-3-flash-preview` via OpenRouter
- Model returns JSON mapping of field identifiers → values
- Content script fills fields with proper event dispatching (React/Vue/Angular compatible)

## Extension Structure

```
autofill.sh/
├── manifest.json              # Manifest V3
├── background/
│   └── service-worker.js      # Handles OpenRouter API calls
├── content/
│   └── content.js             # Form detection, field extraction, fill logic
│   └── content.css            # Injected button styles
├── popup/
│   ├── popup.html             # Quick status, toggles, "Open Dashboard"
│   ├── popup.js
│   └── popup.css
├── dashboard/
│   ├── dashboard.html         # Full-page tab (chrome-extension:// page)
│   ├── dashboard.js
│   └── dashboard.css
├── lib/
│   └── storage.js             # Shared chrome.storage helpers
│   └── api.js                 # OpenRouter API client
│   └── parser.js              # Document parsing logic
│   └── field-extract.js       # Form field extraction utilities
│   └── field-fill.js          # Field filling with event dispatch
├── icons/
│   ├── icon16.png
│   ├── icon48.png
│   └── icon128.png
└── docs/
    └── architecture.md        # This file
```

## UI Layers

### Popup (extension icon click)

- Extension on/off toggle
- Quick stats ("3 docs loaded", "Context ready")
- Page-mode toggle (form-level vs page-level)
- "Open Dashboard" button

### Dashboard (new tab, lives in extension)

- **Documents tab** — Upload/remove files, see parse status per file
- **Context tab** — View/edit the generated MD context
- **Settings tab** — OpenRouter API key, model selection, page-mode default

### Content Script (injected on pages)

- Per-form: floating "Fill" button anchored to each detected form
- Page-level (when toggled): floating button in viewport corner to fill all forms
- Visual feedback: highlight filled fields, show errors

## Tech Decisions

| Decision | Choice | Reason |
|---|---|---|
| Manifest | V3 | Required for Chrome Web Store, modern standard |
| API provider | OpenRouter | Access to multiple models, single key |
| Parse model | `google/gemini-3.1-flash-lite-preview` | Cheap, fast, good enough for extraction |
| Fill model | `google/gemini-3-flash-preview` | Smarter, handles ambiguous fields + open-ended Qs |
| Context format | Markdown | Human-readable, editable, good LLM input |
| Storage | `chrome.storage.local` | No server needed, privacy-first |
| UI framework | Vanilla HTML/CSS/JS | No build step, fast, simple for MVP |
| Browser | Chromium-first | Chrome, Edge, Brave, Arc |

## API Flow

All API calls go through the background service worker (avoids CORS).

```
Content Script                    Service Worker                  OpenRouter
     │                                 │                              │
     │── FILL_FORM {fields, context} ──│                              │
     │                                 │── POST /chat/completions ────│
     │                                 │                              │
     │                                 │◄─── { field_id: value } ─────│
     │◄── { values } ─────────────────│                              │
     │                                 │                              │
     [fills fields]
```

## Field Filling Strategy

To support React/Vue/Angular controlled inputs:

1. Use native property setter (`Object.getOwnPropertyDescriptor`)
2. Dispatch `input` event (bubbles)
3. Dispatch `change` event (bubbles)
4. Dispatch `blur` event (bubbles)

For `<select>` elements: fuzzy match option text/value, then dispatch `change`.

## Privacy

- All data stored locally in the browser
- Documents never leave the device except as text sent to OpenRouter for parsing/filling
- No analytics, no tracking, no server
- User owns their API key

## Future Considerations (not MVP)

- Site-specific profiles (different context per job type)
- Answer history / application tracking
- Firefox support (Manifest V2 compat)
- Bulk apply mode
- Custom prompt templates per field type
- Website / landing page
