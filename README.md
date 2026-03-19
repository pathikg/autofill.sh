# autofill.sh

AI-powered form autofill from your resume and documents. Upload once, fill any job application in seconds.

![autofill.sh](icons/icon128.png)

## How it works

1. **Upload your documents** — resume, CV, certificates, anything (PDF, DOCX, TXT, images)
2. **AI parses them** into a structured profile using `google/gemini-3.1-flash-lite-preview` via OpenRouter
3. **Click ⚡ on any page** → type what you want filled → hit Fill
4. AI reads the page, identifies form fields, and fills them from your profile

Two-phase pipeline:
```
Phase 1 — Page Analysis:  page content + fields → Gemini → identified field list (cached)
Phase 2 — Form Fill:      field list + your profile → Gemini → values → DOM fill
```

## Setup

### 1. Get an OpenRouter API key

Sign up at [openrouter.ai](https://openrouter.ai) and create an API key. You pay only for what you use — a typical fill session costs fractions of a cent.

### 2. Load the extension in Chrome / Arc / Brave

1. Open `chrome://extensions/` (or `arc://extensions/`)
2. Enable **Developer mode** (top-right toggle)
3. Click **Load unpacked**
4. Select the `autofill.sh/` folder

### 3. Configure

1. Click the ⚡ extension icon → **Open Dashboard**
2. Go to **Settings** → paste your OpenRouter API key → **Save**
3. Go to **Documents** → upload your resume or any relevant documents
4. Wait for parsing to complete (status shows "Parsed")

### 5. Use it

- Visit any job application page
- Click the **⚡ autofill.sh** button (bottom-right of every page)
- Optionally type an instruction: *"fill employment details"*, *"just name and email"*
- Press **Enter** or click **Fill →**

**Right-click to fill a specific section:**
Right-click anywhere on a page → **Fill this section with autofill.sh**

## Project structure

```
autofill.sh/
├── manifest.json              # Chrome Extension Manifest V3
├── background/
│   └── service-worker.js      # OpenRouter API calls (parse, analyze, fill)
├── content/
│   ├── content.js             # Page injection, form detection, fill logic
│   └── content.css            # Floating button + prompt panel styles
├── popup/
│   ├── popup.html             # Quick status popup
│   ├── popup.js
│   └── popup.css
├── dashboard/
│   ├── dashboard.html         # Full management UI (new tab)
│   ├── dashboard.js
│   └── dashboard.css
├── lib/
│   ├── api.js                 # OpenRouter constants
│   ├── storage.js             # chrome.storage helpers
│   ├── field-extract.js       # Form field extraction utilities
│   └── field-fill.js          # Field filling with React/Vue/Angular support
├── icons/
│   ├── icon16.png
│   ├── icon48.png
│   └── icon128.png
└── docs/
    └── architecture.md        # System design and decisions
```

## Models used

| Task | Model | Why |
|---|---|---|
| Document parsing | `google/gemini-3.1-flash-lite-preview` | Cheap, fast, one-time per doc |
| Page analysis | `google/gemini-3-flash-preview` | Understands page context, cached |
| Form filling | `google/gemini-3-flash-preview` | Handles ambiguous fields + open-ended questions |

Models are configurable in Dashboard → Settings.

## Features

- **Universal** — works on any site, any ATS (Ashby, Workday, Greenhouse, Lever, Taleo, etc.)
- **Prompt-guided** — type natural instructions to control what gets filled
- **Right-click fill** — fill a specific section without touching the rest of the page
- **Smart caching** — page analysis is cached and only re-runs when the page structure changes
- **Multi-document** — upload as many documents as you want, all merged into one context
- **Editable context** — view and edit your parsed profile in Dashboard → Context
- **Privacy-first** — all data stays in your browser, processed via your own API key

## Privacy

- Documents are stored locally in `chrome.storage.local`
- No data is sent to any server other than OpenRouter (via your own API key) during parsing/filling
- No analytics, no tracking

## Contributing

Pull requests welcome. Open an issue first for major changes.

## License

MIT
