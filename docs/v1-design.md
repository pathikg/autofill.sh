# autofill.sh V1 design

The extension helps users build an editable profile and reuse it on web forms. The [roadmap](v1-roadmap.md) describes the build order and the demo for each milestone.

## Services

| Component                           | Responsibility                                                                                                                                              |
| ----------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Chrome extension                    | Google sign-in, onboarding, upload status, Saved info, Quick Fill, and sidebar chat. The content script reads selected fields and applies values.           |
| API Gateway and orchestrator Lambda | One public API. Verifies the Supabase session and ownership, signs uploads, dispatches jobs, answers status requests, and handles fill and profile changes. |
| SQS and ingestion Lambda            | Delivers job IDs and runs extraction. The worker records extraction candidates and job status.                                                              |
| Supabase Auth and Postgres          | Sign-in and durable storage for document metadata, job state, source-linked candidates, and confirmed profile facts.                                        |
| Cloudflare R2                       | Private storage for original files.                                                                                                                         |

## Upload and extraction

1. The extension asks the API for a short-lived, create-only upload URL and sends the file directly to R2. The API verifies ownership, object presence, and size before marking the document ready.
2. The extension starts ingestion using the document ID and a saved request UUID. The API creates or finds the Postgres job, publishes its ID to SQS, and returns `202` with the job ID after SQS accepts it. A client retry with the same UUID can recover a dispatch interrupted between the database write and the queue send. The worker claims each job once at a time and skips completed work. Consider scheduled recovery when the server needs to recover interrupted dispatches independently.
3. In the first milestone, the real worker completes the job with a fixture from synthetic input. For real extraction, evaluate the Pi SDK in the worker. Use a temporary workspace per job, trusted `AGENTS.md` instructions, and a limited set of document-reading tools. Validate the structured candidates and save them with their sources. Keep extracted values pending until the user reviews them.
4. The extension polls the API and resumes status checks after reopening. At one minute, show **Still processing**. A job becomes failed on a terminal error, retry exhaustion, or its deadline. The worker checks its lease and deadline before saving results.

## Saved info and chat

- Postgres holds the confirmed profile. Generate `user.md` as a readable view. Start with names, multiple labeled emails, phone numbers, and addresses. Add organization, roles, links, and other facts as forms and imports call for them.
- Show a before-and-after proposal when a user asks to change a saved value. Ask which entry they mean when multiple entries match. Save the change after confirmation and check that the value is still current. An older upload can suggest a conflicting value for review.
- Share the chat behavior between onboarding and the Chrome sidebar. “Use my office address for this form” applies to that form. “Replace my office address” proposes a profile update.

## Quick Fill

On request, send field descriptions and relevant options to the API. Match against confirmed facts and apply clear suggestions to eligible empty fields in the original tab and frame. Leave ambiguous, unsupported, and manually edited fields for review. The user submits the form.

Keep the first fill API synchronous. The proposed timings are **Still filling** after 5 seconds and a retryable timeout at 20 seconds. Profile updates and one-form overrides are distinct actions.

## Later decisions

Defer GraphRAG until a measured retrieval problem warrants it. Evaluate Aadhaar, PAN, and payment-card handling separately before accepting those details. Use synthetic documents for the upload demo.
