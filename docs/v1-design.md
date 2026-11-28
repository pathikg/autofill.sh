# autofill.sh V1 design

The extension helps users build an editable profile and reuse it on web forms. The [roadmap](v1-roadmap.md) describes the build order. The [Milestone 2 draft](milestone-2-spec.md) shows the proposed Pi and Fill Service contracts.

## Services

| Component                           | Responsibility                                                                                                                                              |
| ----------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Chrome extension                    | Google sign-in, onboarding, upload status, Saved info, Quick Fill, and sidebar chat. The content script reads selected fields and applies values.           |
| API Gateway and orchestrator Lambda | One public API. Verifies the Supabase session and ownership, signs uploads, dispatches jobs, answers status requests, and handles fill and profile changes. |
| SQS and ingestion Lambda            | Delivers job IDs and runs the Pi ingestion or update skill. The worker publishes the Markdown and records job status.                                       |
| Supabase Auth and Postgres          | Sign-in and durable storage for document metadata and job state. The schema for Markdown revisions is open.                                                 |
| Cloudflare R2                       | Private storage for original files and the proposed `user.md` artifact.                                                                                     |
| Fill Service                        | Uses a separate model call to match selected fields against the signed-in user's Markdown.                                                                  |

## Upload and extraction

1. The extension asks the API for a short-lived, create-only upload URL and sends the file directly to R2. The API verifies ownership, object presence, and size before marking the document ready.
2. The extension starts ingestion using the document ID and a saved request UUID. The API creates or finds the Postgres job, publishes its ID to SQS, and returns `202` with the job ID after SQS accepts it. A client retry with the same UUID can recover a dispatch interrupted between the database write and the queue send. The worker claims each job once at a time and skips completed work. Consider scheduled recovery when the server needs to recover interrupted dispatches independently.
3. In the first milestone, the worker completes the job with a fixture from synthetic input. For real ingestion, the worker gives a fresh Pi session the job's source material and trusted skill instructions. Pi returns a readable `user.md` with source references. For an update, a separate skill reads the current Markdown and one new source or user correction, then proposes a full revision.
4. The extension polls the API and resumes status checks after reopening. At one minute, show **Still processing**. A job becomes failed on a terminal error, retry exhaustion, or its deadline. The worker checks its lease and deadline before saving results.

## Saved info and chat

- `user.md` holds reusable notes with sources, dates, and labels where available. Start with names, emails, phone numbers, and addresses. Preserve conflicting evidence when its meaning is unclear.
- Show a before-and-after proposal when a user asks to change a saved value. Ask which entry they mean when multiple entries match. Check that the Markdown revision is still current before saving the change.
- Share the chat behavior between onboarding and the Chrome sidebar. Chat can ask which address to use when the form needs a choice. The user can apply their selection to this form and explicitly choose whether to save a default for future forms.

## Quick Fill

On request, send field IDs, labels, section context, input types, and relevant options to the API. The Fill Service loads the user's Markdown and asks the matching model for one outcome per field. Apply validated suggestions to eligible empty fields in the original tab and frame. Leave ambiguous, unsupported, and manually edited fields for review. The user submits the form.

Keep the first fill API synchronous and use one model call for the whole form as the batching baseline. The proposed timings are **Still filling** after 5 seconds and a retryable timeout at 20 seconds. A billing field without an explicit billing address stays blank pending review. Address defaults come later with chat.

## Later decisions

Defer GraphRAG until a measured retrieval problem warrants it. Evaluate Aadhaar, PAN, and payment-card handling separately before accepting those details. Use synthetic documents for the upload demo.
