# Milestone 2 · Extract and review specification

A user uploads a synthetic PDF containing a work email and a work address. The worker proposes both values with their source pages. The user can confirm, edit, or dismiss each proposal in **Saved info**. A later PDF with an old address leaves the saved address in place until the user confirms the replacement.

This spec covers PDF extraction and review. DOCX and text uploads keep the existing labeled sample flow until they have an extractor. Quick Fill and sidebar chat are later milestones.

## Postgres schema

Keep the tables in the private `autofill` schema. The API identifies the owner from the Supabase session. The worker receives a job ID and resolves its owner and source document from Postgres.

| Table | Columns and constraints |
| --- | --- |
| `documents` | Keep the existing upload metadata, R2 object key, and verification status. Enqueue only verified, owned documents. |
| `ingestion_jobs` | Keep the existing owner-scoped request key, document reference, state, deadline, and lease. Give new successful results the shape `{ kind: "extraction", candidateCount }`. Keep legacy `fixture` results readable as samples. |
| `extraction_candidates` | Add a UUID, owner, job ID, field type, suggested slot if known, typed value, and 1-based PDF page. Store the review state, review timestamp, accepted fact ID and version where applicable, and the replay data for the final review request. A composite foreign key `(user_id, job_id)` references the owned job. Resolve the source document through that job. |
| `profile_facts` | Add a UUID, owner, field type, slot, typed value, version, and updated timestamp. Add a unique constraint on `(user_id, field_type, slot)`. Optionally link an accepted source candidate using an owner-scoped foreign key. Keep the fact ID stable and increment the version when the user edits or replaces the value. |
| `profiles` | Keep the owner row as the onboarding marker, including for users who skipped onboarding. Backfill populated basics into fact slots. After cutover, build the onboarding read shape from those facts and use the fact store for manual writes. |

Start with `full_name`, `email`, `phone`, and `address`. Use the `default` slot for full name, the `default`, `home`, or `work` slots for email and phone, and the `home` or `work` slots for addresses. A candidate may omit its suggested slot. The reviewer chooses one before saving. Keep addresses as text in this slice, matching the existing onboarding format. Validate field types, slots, and value limits through the shared contract. Enforce slot uniqueness, owner-scoped references, and valid review states in SQL.

Candidates start as `pending` and end as `accepted` or `dismissed`. An edit during review records the final value on the fact and retains the original proposal on the candidate. Index pending candidates by owner and creation time for the review list. Keep the existing API and worker database roles. Grant the worker the document reads and candidate inserts it needs. Profile facts and review writes belong to the API role.

## Proposed API contract

| Operation | Request and result |
| --- | --- |
| `POST /ingestion-jobs` | Keep `{ documentId, idempotencyKey }`. Return `202 { jobId }` once dispatch is accepted. The same key and document reuse the job. The same key with another document returns `409`. The extension keeps the key across retries. |
| `GET /ingestion-jobs/{id}` | Keep the status response. Add the extraction result variant to completed jobs. Zero candidates is a successful extraction and the UI can say it found no supported details. |
| `GET /workspace` | Preserve the profile and upload fields. Add confirmed facts and pending candidates with their source name and page. Include the current fact ID, value, and version when the suggested slot is occupied. |
| `POST /extraction-candidates/{id}/review` | Send a UUID `requestId` and `action` of `accept` or `dismiss`. Acceptance supplies a slot, the suggested or edited value, and `expectedFact`. Use `{ id, version }` for the fact shown to the user or `null` for an empty slot. Return `200` with the recorded outcome, plus the accepted fact ID and version when applicable. |
| Manual profile edits | Write through the same fact store and increment the fact version. During cutover, update the onboarding and review UI together so both read the facts the API writes. |

Require authentication and verify ownership for every operation above. Return `404` for another user's job or candidate, `400` for an invalid review payload, and `409` with a distinct error code for a stale fact, a resolved candidate, or reuse of a review request ID with different inputs. On a stale fact, reload the workspace so the user can review the current value.

## Retry and concurrency rules

- **Finishing a job.** In one transaction, conditionally mark the job complete under its live lease and deadline, then insert all validated candidates. Roll back everything on an insert error. A stale lease or a second delivery of a completed job cannot publish candidates. The worker receives a read-only path to the specific R2 input and validates typed output before writing.
- **Reviewing a candidate.** Lock the owned candidate row. Check that the chosen slot still contains the fact ID and version the user reviewed. Use a conditional update for an occupied slot or a unique insert for an empty slot. Write the fact and the review outcome in the same transaction. A conflict leaves the candidate pending.
- **Replaying a review.** Store the first successful review's request UUID, a fingerprint of its normalized action and input, and its response fields on the candidate. The scope is one candidate. A matching replay returns the original outcome even if the fact was subsequently edited. Reusing the UUID with different inputs returns a conflict.
- **Identical documents.** Keep file hashes and extraction caching out of this migration. Request UUIDs identify action retries. File hashes would identify identical bytes for future cache reuse.
- **Waiting.** Preserve the one-minute **Still processing** message. Terminal failures and missed deadlines take the job to `failed`. A slow worker must renew its lease while it is live, within the existing job deadline.

## Acceptance tests before implementation

Use synthetic documents and a disposable Postgres database for the behaviors that depend on transactions or constraints. Start with one failing test, implement the smallest change that passes it, and repeat for the next behavior.

| Order | Test | Expected result |
| --- | --- | --- |
| 1 | Complete a leased job twice using a deterministic extraction result. | One completed job and one pair of source-linked candidates. The saved profile is unchanged. |
| 2 | Complete with a stale lease or force a candidate insert to fail. | No candidates become visible from that attempt. A current worker can retry a failed transaction. |
| 3 | Start a job again after a dispatch failure, then try the same key with another document. | The retry recovers the same job. The second document receives a conflict. |
| 4 | Confirm an older work address twice using the same review request. Replay that UUID with a changed value. | The address changes once after confirmation. The same payload replays the original outcome. The changed payload receives a conflict. |
| 5 | Edit the saved address after the review screen opened, or confirm competing candidates into the same empty slot. | A stale confirmation receives a conflict. The first empty-slot write wins and the other candidate stays pending. |
| 6 | Backfill an onboarding profile and an empty, skipped profile. Attempt to review a candidate as another user. | Populated basics remain visible, skipped onboarding stays skipped, and the other user receives `404`. |
| 7 | Run Pi on a synthetic PDF containing a work email and an older address, then open **Saved info**. | Both proposals have source pages. Dismissing a proposal leaves the saved fact intact. Confirming a replacement updates the fact and the derived `user.md` view. |

The first implementation slice covers tests 1 and 2 with deterministic inputs so the database behavior can be verified before Pi is connected. The earlier sample upload remains a regression check for existing users.
