# autofill.sh V1 design

The extension helps users build an editable profile and reuse it on web forms. The [roadmap](v1-roadmap.md) describes the build order. The [Milestone 2 draft](milestone-2-spec.md) shows the proposed Pi and Fill Service contracts.

## Current PDF ingestion in dev

The original Shared Pi service drawing from Obsidian shows two uses for Pi. PDF ingestion runs in dev today. The chat correction and clarification paths are planned. In both paths, the backend owns publication of `user.md`.

![Shared Pi service for PDF ingestion and planned chat corrections](architecture/current-ingestion.svg)

[Open the editable Shared Pi service diagram](architecture/current-ingestion.excalidraw)

## Services

| Component                           | Responsibility                                                                                                                                         |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Chrome extension                    | Google sign-in, onboarding, upload status, and Profile. Quick Fill and sidebar chat are planned.                                                       |
| API Gateway and orchestrator Lambda | One public API. Verifies the Supabase session and ownership, signs uploads, dispatches jobs, answers status requests, and serves the current profile.  |
| Private Pi Lambda                   | Accepts numbered PDF text and current notes from the worker. Streams a progress label and a cited proposal. Only this function receives the model key. |
| SQS and ingestion Lambda            | Delivers job IDs. The worker loads the owned source and current revision, records progress, and publishes Markdown.                                    |
| Supabase Auth and Postgres          | Sign-in and durable storage for document metadata and job state. Tracks published Markdown revisions and each profile’s current revision.              |
| Cloudflare R2                       | Private storage for original files and published `user.md` revisions.                                                                                  |
| Planned Fill Service                | Uses a separate model call to match selected fields against the signed-in user's Markdown.                                                             |

## Upload and extraction

1. The extension asks the API for a short-lived, create-only upload URL and sends the file directly to R2. The API verifies ownership, object presence, and size before marking the document ready.
2. The extension starts ingestion using the document ID and a saved request UUID. The API creates or finds the Postgres job, publishes its ID to SQS, and returns `202` with the job ID after SQS accepts it. A client retry with the same UUID can recover a dispatch interrupted between the database write and the queue send. The worker claims each job once at a time and skips completed work. Consider scheduled recovery when the server needs to recover interrupted dispatches independently.
3. For PDF ingestion, the worker claims the job and reads the current `user.md` and PDF from private R2 in parallel. It extracts page text and invokes Pi directly using IAM. This happens for each job, on both warm and cold workers. Pi creates a fresh agent per invocation and checks the 45-second extraction budget. Sol 6.2 with medium reasoning proposes cited additions. A concurrent Luna call can supply a short activity label using the filename and a short excerpt.
4. The worker recognizes the bundled example by its full extracted text and completes it without a model call. For other PDFs, Pi decides whether the source contains useful new facts. The worker checks the proposal against the source pages and base revision before publishing. The extension polls the existing workspace endpoint every four seconds. Both workspace and job-detail responses expose the current stage for an active job. Step numbers represent loading, extraction, analysis, and publication. A late or unavailable activity label leaves the stage text visible.
5. The extension polls the API and resumes status checks after reopening. At one minute, show **Still processing**. A job becomes failed on a terminal error, retry exhaustion, or its deadline. The worker checks its lease and deadline before saving results.

Source Desk starts the workspace and notes reads together. The open tab reuses its rendered profile and refreshes it when a job completes. Citations resolve by document ID and page, including for older revisions. Selecting a source calls `GET /uploads/{id}/preview`. The API checks the signed-in owner and ready status before signing a two-minute GET for that R2 object. The File viewer tab displays PDF pages or text from TXT and DOCX files. Users can also open a local file in the viewer without starting an upload or an ingestion job.

## Saved info and chat

- `user.md` holds reusable notes with sources, dates, and labels where available. Start with names, emails, phone numbers, and addresses. Preserve conflicting evidence when its meaning is unclear.
- Show a before-and-after proposal when a user asks to change a saved value. Ask which entry they mean when multiple entries match. Check that the Markdown revision is still current before saving the change.
- Share the chat behavior between onboarding and the Chrome sidebar. Chat can ask which address to use when the form needs a choice. The user can apply their selection to this form and explicitly choose whether to save a default for future forms.

## Planned Quick Fill

On request, send field IDs, labels, section context, input types, and relevant options to the API. The Fill Service loads the user's Markdown and asks the matching model for one outcome per field. Apply validated suggestions to eligible empty fields in the original tab and frame. Leave ambiguous, unsupported, and manually edited fields for review. The user submits the form.

Keep the first fill API synchronous and use one model call for the whole form as the batching baseline. The proposed timings are **Still filling** after 5 seconds and a retryable timeout at 20 seconds. A billing field without an explicit billing address stays blank pending review. Address defaults come later with chat.

## Later decisions

Defer GraphRAG until a measured retrieval problem warrants it. Evaluate Aadhaar, PAN, and payment-card handling separately before accepting those details. Use synthetic documents for the upload demo.

## Proposed multi-document ingestion

![Proposed format-specific extraction and batch publication](architecture/document-ingestion.svg)

[Edit the proposed diagram](architecture/document-ingestion.excalidraw)

Each document produces a private Markdown extract with a stable source ID and version. Preserve table headers and rows, page boundaries, document sections, and spreadsheet cell ranges so a reader can trace a profile fact back to its source. The current implementation stores uploaded originals and published profiles in private R2. Storage and retention for the proposed intermediate extracts are open decisions.

For PDFs, compare embedded text with a small file-capable model on pages where layout carries meaning. For scans, evaluate OpenRouter's Mistral OCR parser against a direct file-capable model on synthetic examples with known table cells and page references. DOCX paragraphs and tables, CSV records, and XLSX sheets can use format-specific readers. Pi handles unsupported layouts through a skill or returns a review state. [OpenRouter OCR comparison](https://openrouter.ai/blog/insights/best-ocr-model/) · [OpenRouter table extraction study](https://openrouter.ai/blog/tutorials/extract-tables-from-pdf-llm/)

Once the expected extracts are ready, the orchestrator reads the current revision to choose create or update. Onboarding may already have published v1 before the first upload. An update uses the current profile and the changed extracts. The worker checks citations and the base revision before publishing. Future field matching can use the cited Markdown directly. A graph can be evaluated later if matching tests show a need.

GitHub tracks the editable scene and its SVG preview together. To revise the diagram, open the `.excalidraw` file in Excalidraw, save the scene, export the SVG, and commit both in the same PR.

## Planned production rollout

When production is ready, change the dev workflow trigger, revision check, and AWS trust policy together so only pushes to `dev` deploy to the dev stack. Promote tested changes through a PR from `dev` to `main`. Give the production workflow its own deployment role, stack, and environment settings before enabling deployments from `main`.
