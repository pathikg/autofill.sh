# Profile revisions and retry rules

Saving onboarding publishes version 1 of `user.md`, even when the user skips uploads. Postgres stores the current revision pointer and the history of published versions. Private R2 stores the Markdown and original uploads. The [migrations](../supabase/migrations) implement the revision schema and ingestion progress. The correction and Fill flows below remain planned.

## Tables

| Table               | One row represents                       | Fields and constraints                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| ------------------- | ---------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `profiles`          | A user's onboarding and current revision | Keep `user_id` as the primary key. Retain `basics` JSONB for compatibility and synchronize it with nullable `full_name`, `preferred_email`, `phone`, `home_address`, and `work_address` text columns. Add nullable `current_revision_id` referencing a revision owned by the same user. The typed values are the initial onboarding inputs. After publication, reusable saved details come from the current Markdown and corrections use the revision flow. |
| `documents`         | An uploaded source file                  | Keep the existing owner, R2 object key, filename, size, content type, verification status, and creation time. Only an owned and verified document can be attached to a new job.                                                                                                                                                                                                                                                                             |
| `ingestion_jobs`    | One requested profile operation          | Keep the job ID, owner, idempotency key, status, progress, deadline, lease, result, and failure details. Add an operation kind and the durable normalized input described below. Make the owner-scoped `document_id` optional for operations without an uploaded file. Keep `UNIQUE (user_id, idempotency_key)`. New successful operations identify their published revision. Existing sample results remain readable.                                      |
| `profile_revisions` | A published snapshot of `user.md`        | Add `id`, `user_id`, `version`, `parent_revision_id`, `object_key`, `producing_job_id`, and `created_at`. The parent is empty for version 1. A parent and producing job must belong to the revision's owner. Require a positive version and unique `(user_id, version)`, `object_key`, and `producing_job_id`.                                                                                                                                              |

Use the existing document owners and session-derived user ID throughout. The application can look up the owner-scoped key for the current revision in Postgres and read that exact object from R2. Unpublished objects cannot become visible until the profile pointer advances.

## Durable job inputs

This is the stored meaning of a request. The SQS message remains the job UUID.

| Operation            | Input needed for a retry                                                                                                                                                      |
| -------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `publish_onboarding` | A normalized snapshot of the submitted onboarding fields. The expected current revision is empty. A successful retry returns the original revision, even after later updates. |
| `add_source`         | The verified document ID or a stable source ID and the submitted text for a pasted note. The worker chooses its base when it processes the job.                               |
| `apply_correction`   | A stable source ID, the submitted correction text, and the exact revision the user reviewed.                                                                                  |

Normalize UUIDs before comparison and use the same validation for the stored and incoming inputs. Preserve the meaning of user-entered text. Compare the entire operation and input for a retry, including the expected revision for corrections. The job must carry enough information to run again after a crash.

## First save and later updates

1. **Onboarding.** Render a small Markdown document directly from the submitted fields and their labels. This preserves the values the user typed, even when they skip uploads. A completely skipped profile can publish empty notes. Save the initial typed values, set the revision pointer to version 1, and complete the onboarding operation together. Report a successful save once the revision is published.
2. **New source.** With a current revision, give the Pi update skill the Markdown and the new source. Keep older or conflicting evidence with its source. The Pi ingestion skill remains the create-from-sources contract for a flow with no published notes.
3. **Correction.** Give the update skill the reviewed Markdown and the explicit correction. If the current revision has changed, surface the conflict and ask for confirmation against the latest version. Reconfirmation is a new action.
4. **Fill.** Read the current published snapshot once per fill request. Use the same snapshot across any batches for that request.

## Publication and retries

1. Write the proposed Markdown to a unique R2 key per attempt. Treat published keys as immutable. A failed write leaves the previous revision readable.
2. In a short Postgres transaction, lock the job and profile rows in a consistent order. After any lock wait, check the job state, lease token, and actual clock against the lease and deadline. PostgreSQL's `now()` is the transaction start time, so use a live clock for the final check.
3. Check that the current revision is still the exact base this attempt read, including the empty base for version 1. Insert the revision with that parent, advance the pointer, and mark the job complete in the same transaction. A failed check rolls back the publication. A source job can retry against the latest base within its deadline. A correction waits for fresh confirmation.
4. Reuse the original key for a network retry. Same key and same normalized input return the existing job or result. Same key and changed input return `409`. A deliberate retry after terminal failure gets a fresh key. If the earlier request left a job in `pending_dispatch`, a same-key retry can send it to SQS.
5. A queue redelivery after publication sees the completed job and skips it. A worker that crashes after the R2 write but before publication leaves an unreferenced object. Cleanup must check that the key is unpublished and that its attempt can no longer publish. Keep the one-minute UI wait message separate from job failure.

## Migration and retention decisions to review

- Backfill typed onboarding values from existing `profiles.basics` and preserve users who skipped onboarding. Publish an initial revision for those profiles through the same guarded flow. Existing upload records and sample job results remain readable.
- Keep producing job metadata while a published revision references it. The current document-to-job delete cascade would conflict with that rule. Decide source removal and historical Markdown retention together before enabling source deletion. Source deletion remains a separate decision.

## Acceptance checks for the implementation PR

- Save onboarding without uploading a file. Quick Fill can read the saved email from version 1. Replaying the same save produces one revision.
- Retry after a lost response, retry with an equivalent UUID spelling, and reuse the same key with changed input. Expect the original job for the first two cases and `409` for the third.
- Simulate an interrupted SQS dispatch, a duplicate delivery after completion, and a deliberate retry after terminal failure. Check that the first two reuse the original job and the last creates a fresh one.
- Start two updates from the same base. Assert that the losing attempt cannot publish against that base. Expire the lease while a worker waits on a lock and assert it cannot advance the pointer.
- Stage an R2 object and fail before the Postgres commit. Assert that Fill still sees the previous revision and the retry can publish once.
- Submit two competing explicit changes from the same reviewed revision. The second requires a fresh review and cannot overwrite the first silently.

A PDF job can finish with `{"kind":"no_change"}` when Pi finds no useful new profile facts. The worker checks the lease, deadline and base revision. It completes the job without writing an R2 object or advancing the revision. Redelivery skips the completed job.
