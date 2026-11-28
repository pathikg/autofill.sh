# autofill.sh V1 roadmap

V1 gives users an editable profile they can build through chat and document uploads, then reuse on everyday web forms. See the [V1 design](v1-design.md) for the service and data flows.

```mermaid
flowchart TD
    upload["<b>1 · Sign in and upload</b><br/>Google sign-in · optional profile basics<br/>Private upload · real job · sample result"]
    ingest["<b>2 · Extract and review</b><br/>Pi reads the uploaded document<br/>User confirms facts in Saved info"]
    fill["<b>3 · Quick Fill and sidebar chat</b><br/>Fill from confirmed facts<br/>Use new details once or save them"]

    upload -->|"Verify upload and job status"| ingest
    ingest -->|"Verify extracted facts and edits"| fill

    classDef milestone fill:#e8f1ff,stroke:#5b7fc0,color:#142747,stroke-width:1.5px;
    class upload,ingest,fill milestone;
```

## 1. Sign in and upload

- Use Supabase Google sign-in. Offer a skippable screen for full name, preferred email, phone, and labeled addresses such as **Home** and **Work**. Then offer PDF, DOCX, TXT, or pasted text.
- Upload synthetic documents to private R2. The orchestrator Lambda records the job in Postgres, sends it to SQS, and returns a job ID. The worker Lambda records a sample result. The extension polls the orchestrator, lists the uploads, and shows the latest job status. Include a staging chat preview to test how it fits beside **Uploads** and **Saved info**.
- Show **Still processing** at one minute. A job becomes failed on a terminal error or when it reaches its deadline. Reopening the extension should restore the latest status.

**Demo** · Sign in, upload a synthetic PDF, close and reopen the extension, then see the completed job and its sample result.

## 2. Extract and review

See the [Milestone 2 specification](milestone-2-spec.md) for the Postgres schema, API contract, and acceptance tests.

- Replace the sample result with Pi extraction. Give each run only its own input files and approved document-reading tools. Keep the extraction instructions in a trusted `AGENTS.md`. Validate the structured candidates and keep the source with each one.
- Show extracted details in **Saved info** for review. Store confirmed facts in Postgres and generate `user.md` from them. Keep source files in private R2.
- Start with names, labeled emails, phones, and addresses. Add organization, job title, and links when present. Work history, education, and certifications can follow as real forms call for them. Father’s name and gender are optional details users can provide when relevant.

**Demo** · Extract an address and a work email from a synthetic document, confirm them, and verify that a later upload with an older address asks for review before changing the saved value.

## 3. Quick Fill and sidebar chat

- Add **Quick Fill** for recognized empty fields using confirmed profile values. Leave ambiguous fields for review and let the user submit the form.
- Reuse the same chat in onboarding and the Chrome sidebar. Interpret the user’s message as a one-form instruction or a proposed profile change. Ask when the scope or saved entry is unclear. Show the proposed change before saving it.

**Demo** · Save a work address in chat, use it in Quick Fill, then use a home address for one form. Ask to replace the saved work address in chat and verify that a later fill uses the new value.

## After V1

Revisit a graph or GraphRAG if real fill requests outgrow the structured profile. Evaluate Aadhaar, PAN, and payment card support separately before accepting real documents or card details.
