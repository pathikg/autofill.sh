# autofill.sh

A Chrome extension that turns uploaded documents into an editable profile and uses it to fill selected web form fields. This scaffold is the starting point for the V1 implementation.

See the [visual V1 roadmap](docs/v1-roadmap.md) for the milestones and the [V1 design](docs/v1-design.md) for how the services fit together.

## Run the checks

Use Node.js 24 and npm from the repository root.

```sh
npm ci
npm run check
```

The Chrome build is in `apps/extension/.output/chrome-mv3`. Load that folder as an unpacked extension to see the placeholder popup. The Lambda bundles are in `apps/backend/dist/lambda/api` and `apps/backend/dist/lambda/ingestion`.

The SAM template points at those bundles and exposes only a health route. The ingestion handler is a placeholder and has no queue trigger yet. The scaffold checks run without AWS, Supabase, or Cloudflare credentials.

[AGENTS.md](AGENTS.md) maps responsibilities and records the code conventions.
