# autofill.sh V1 roadmap

V1 gives users an editable profile they can build through chat and document uploads, then reuse on everyday web forms. See the [V1 design](v1-design.md) for the service and data flows.

```mermaid
flowchart TD
    upload["<b>1 · Sign in and upload</b><br/>Google sign-in · optional profile basics<br/>Private upload · real job · sample result"]
    ingest["<b>2 · Create and update profile notes</b><br/>Pi reads the uploaded document<br/>Review source-linked notes in Saved info"]
    fill["<b>3 · Quick Fill and sidebar chat</b><br/>Match fields against user.md<br/>Use a detail once or choose a default"]

    upload -->|"Verify upload and job status"| ingest
    ingest -->|"Verify the Markdown and updates"| fill

    classDef milestone fill:#e8f1ff,stroke:#5b7fc0,color:#142747,stroke-width:1.5px;
    class upload,ingest,fill milestone;
```

## 1. Sign in and upload

- Use Supabase Google sign-in. Offer a skippable screen for full name, preferred email, phone, and labeled addresses such as **Home** and **Work**. Then offer PDF, DOCX, TXT, or pasted text.
- Upload synthetic documents to private R2. The orchestrator Lambda records the job in Postgres, sends it to SQS, and returns a job ID. The worker Lambda records a sample result. The extension polls the orchestrator, lists the uploads, and shows the latest job status. Include a staging chat preview to test how it fits beside **Uploads** and **Saved info**.
- Show **Still processing** at one minute. A job becomes failed on a terminal error or when it reaches its deadline. Reopening the extension should restore the latest status.

**Demo** · Sign in, upload a synthetic PDF, close and reopen the extension, then see the completed job and its sample result.

## 2. Create and update profile notes

Dev currently publishes onboarding v1 and adds cited notes from one selectable-text PDF at a time. The [design diagrams](v1-design.md#current-pdf-ingestion-in-dev) show this path and the proposed multi-document flow. The [contracts](milestone-2-spec.md) and [revision rules](profile-revision-schema.md) describe current behavior and later milestones.

- Use a Pi skill to turn source material into a readable `user.md` with source references. Give each run only its own inputs and approved document-reading tools. Keep source files and notes in private R2.
- Publish the first `user.md` when the user saves onboarding, including when they skip uploads.
- Use a separate Pi skill to revise the current Markdown from one new source or user correction. Show the notes in **Saved info** for review.
- Start with useful details from synthetic PDFs and pasted notes, including names, labeled emails, phones, and addresses.

**Demo** · Create notes from a synthetic PDF, add an older source, then apply an explicit work-address correction. Verify that the Markdown keeps the sources and distinguishes the current address from the older one.

## 3. Quick Fill and sidebar chat

- Add **Quick Fill** for recognized empty fields using a matching call with `user.md` and the requested field descriptions. Leave ambiguous fields for review and let the user submit the form.
- Reuse the same chat in onboarding and the Chrome sidebar. Ask which address to use when the form needs a choice. Let the user apply it once and explicitly choose whether to save it as a default for future forms. Show proposed profile changes before saving.

**Demo** · Save a work address in chat, use it in Quick Fill, then use a home address for one form. Ask to replace the saved work address in chat and verify that a later fill uses the new value.

## After V1

Revisit a graph or GraphRAG if real fill requests outgrow the structured profile. Evaluate Aadhaar, PAN, and payment card support separately before accepting real documents or card details.
