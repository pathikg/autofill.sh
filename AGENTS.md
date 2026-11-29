# Working on autofill.sh

This is the V1 Chrome extension and AWS backend. Start changes in the feature that owns the behavior. Keep the extension, the API, worker, and Pi Lambda entrypoints, and the shared API schemas independently buildable.

## Where changes go

| Responsibility                                            | Location                              |
| --------------------------------------------------------- | ------------------------------------- |
| Chrome UI, background work, and DOM interaction           | `apps/extension`                      |
| API Gateway and SQS event handling                        | `apps/backend/src/entrypoints`        |
| Upload, resume, and deletion                              | `apps/backend/src/features/documents` |
| Dispatch, claims, deadlines, and job outcomes             | `apps/backend/src/features/ingestion` |
| Extracted facts and manual user edits                     | `apps/backend/src/features/profiles`  |
| Field matching, fill requests, and credit accounting      | `apps/backend/src/features/fill`      |
| Connections to Postgres, R2, SQS, identity, and the model | `apps/backend/src/adapters`           |
| Browser-safe request and response schemas                 | `packages/contracts`                  |
| SQL migrations and AWS resources                          | `supabase/migrations` and `infra`     |

## Names and responsibilities

- Use `kebab-case` for directories and source files. Follow required framework names for entrypoints. Use `camelCase` for functions and variables and `PascalCase` for types and components.
- Name files after what they own, such as `start-ingestion.ts` and `job-store.ts`. Use verbs that reveal side effects, such as `getJob`, `claimJob`, and `markJobFailed`. Include units in names like `pollIntervalMs` and `maxUploadBytes`.
- Keep a feature flat while it is small. Keep a helper beside its first caller unless the helper owns a distinct responsibility. Extract shared rules where they have an owner, and keep public exports intentional.
- Keep handlers thin. Translate transport inputs, call the feature, and translate the result. The ingestion feature owns atomic state transitions shared by the API and worker. The adapter provides the connection, and the feature owns the queries and policies.
- Keep the extension and contracts independent of backend code, including type-only imports. Define request and response schemas once at the API boundary. Keep credentials, database rows, and provider clients in the backend.

## Verify changes

- Run `npm ci` and `npm run check` from the repository root. The check runs formatting and lint checks, source import rules, type checking, and builds.
- When implementing behavior, use a focused failing test first where there is a clear local test path. Keep tests beside the behavior with matching names such as `start-ingestion.test.ts`. Use realistic inputs and pin down externally visible results, including retry and deadline behavior.
- Build from the workspace root. Each Lambda deploys from its own bundle.

## Pull requests and deployment

Run the repository’s [PR documentation skill](.agents/skills/pr-docs/SKILL.md) on every PR and again when its scope changes.

Before opening or updating a PR, review the diff against its base. Remove unrelated changes and explain the behavior and how you verified it. Use the P Stack `unslop` skill for the PR description when available.

Use P Stack's Babysit playbook in `poteto-mode` when available. After pushing, watch the PR checks with `gh pr checks --watch`. Inspect failed jobs, fix the cause on the PR branch and watch the new run. When a requested merge reaches main, watch the Check workflow for that merge SHA with `gh run watch <run-id> --exit-status`. Report the dev deployment and smoke check results separately from the PR checks.
