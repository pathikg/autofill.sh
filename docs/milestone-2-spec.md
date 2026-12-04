# Milestone 2 · Profile notes and fill contracts

## Current dev contract

Onboarding publishes v1, including when uploads are skipped. For a verified PDF, the authorized dev account starts an ingestion job. The worker sends Pi the base revision ID, current Markdown, and one PDF source with numbered pages. Pi treats source text as untrusted evidence and groups new facts under relevant headings. It can return `NO_USEFUL_FACTS` for examples, placeholders, or repetitions, which completes the job at the existing revision. The worker publishes the revision, and Profile reads it through `GET /profile/notes`. See the [Pi message types](../apps/backend/src/adapters/pi-contract.ts), [revision rules](profile-revision-schema.md), and [current and proposed diagrams](v1-design.md#current-pdf-ingestion-in-dev).

## Proposed Pi ingestion skill

The examples below describe future create-from-sources, explicit correction, and Fill contracts.

After the API verifies an upload, the worker uses the queued job ID to look up the owned document and fetch it from private R2. It supplies source IDs and page text to a fresh Pi session. The worker selects trusted ingestion instructions and limits the session to that job's inputs. Start with synthetic PDFs with selectable text and pasted notes.

**Input**

```json
{
  "sources": [
    {
      "kind": "pdf",
      "sourceId": "doc-1",
      "fileName": "employment-letter.pdf",
      "pages": [
        {
          "number": 1,
          "text": "Maya Rao works at Acme. Work email: maya@acme.example. Office address: 10 Park Road, Pune."
        }
      ]
    },
    {
      "kind": "note",
      "sourceId": "note-1",
      "text": "My preferred contact email is maya@personal.example."
    }
  ]
}
```

**Output** · the complete contents of `user.md`

```markdown
# Maya Rao

- Works at Acme. Work email: maya@acme.example. [doc-1, p. 1]
- Acme office address: 10 Park Road, Pune. [doc-1, p. 1]
- Preferred contact email: maya@personal.example. [note-1]
```

The skill preserves useful details, source references, and any dates or labels supplied by the source. The worker saves the Markdown in private R2. The extension continues to poll the API for job status.

## Pi update skill

The worker supplies the full current Markdown and one change. An explicit correction can establish the current value. A newly uploaded document adds evidence, with dates and conflicts preserved when relevant.

**Input** · user correction

```json
{
  "currentMarkdown": "<full contents of the current user.md>",
  "change": {
    "kind": "user_correction",
    "sourceId": "note-2",
    "text": "My work address is now 22 Lake Road, Pune."
  }
}
```

For an upload, use `change.kind: "add_source"` and give Pi the new document in `change.source` using the ingestion source shape.

**Output** · the complete revised `user.md`

```markdown
# Maya Rao

- Works at Acme. Work email: maya@acme.example. [doc-1, p. 1]
- Current work address: 22 Lake Road, Pune. [note-2]
- Previous work address: 10 Park Road, Pune. [doc-1, p. 1]
- Preferred contact email: maya@personal.example. [note-1]
```

Pi proposes the revision. The backend publishes it only if the revision Pi read is still current. A stale attempt must leave the newer revision intact.

## Fill Service

The extension sends the selected fields. The backend loads the signed-in user's `user.md` and passes it to the matching model with those fields. Start with one structured model call for the whole form.

**Model input**

```json
{
  "profileMarkdown": "<full contents of user.md>",
  "fields": [
    {
      "id": "field-1",
      "label": "Email",
      "section": "Work contact",
      "type": "email"
    },
    {
      "id": "field-2",
      "label": "City",
      "section": "Office address",
      "type": "select",
      "options": [
        { "id": "pune", "label": "Pune" },
        { "id": "mumbai", "label": "Mumbai" }
      ]
    },
    {
      "id": "field-3",
      "label": "Address",
      "section": "Billing",
      "type": "text"
    },
    {
      "id": "field-4",
      "label": "Postal code",
      "section": "Office address",
      "type": "text"
    }
  ]
}
```

**Output**

```json
{
  "results": [
    { "fieldId": "field-1", "status": "fill", "value": "maya@acme.example" },
    { "fieldId": "field-2", "status": "fill", "value": "pune" },
    {
      "fieldId": "field-3",
      "status": "needs_review",
      "reason": "billing_address_unspecified"
    },
    { "fieldId": "field-4", "status": "no_match" }
  ]
}
```

Each requested ID gets exactly one outcome. The service checks IDs and output shapes and requires a supplied option ID for select fields. The extension applies only `fill` results to eligible fields. The user submits the form.

**Address defaults.** Quick Fill leaves a billing field blank and returns `needs_review` when the notes contain a work address and lack an explicit billing address. Once chat is added, it can ask which address to use for this form. The user can explicitly choose to save it as a billing default for future forms.

**Batching.** Compare the whole-form baseline against section-based batches with limited concurrency. Keep related fields together, such as city and postcode. Use the same synthetic forms and measure correct fills, unsupported guesses, latency, and token cost before picking a batch size.

## Acceptance examples

- Ingest a synthetic PDF and a pasted note. Open the resulting Markdown and check both source references.
- Add an older PDF and then submit an explicit address correction. Check that arrival order alone leaves the old address historical and that a stale update leaves the latest Markdown intact.
- Run the fill example. Check the work email, select option ID, blank billing address, and missing postcode. Exercise an unknown or duplicate field ID and an invalid select option.
- Compare whole-form and section-based calls against the same expected answers before changing the batching strategy.

The revision schema is deployed. The public Fill route remains a proposal.
