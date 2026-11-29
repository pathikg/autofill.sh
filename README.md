# autofill.sh

A Chrome extension that turns uploaded documents into an editable profile and uses it to fill selected web form fields. This scaffold is the starting point for the V1 implementation.

See the [visual V1 roadmap](docs/v1-roadmap.md) for the milestones and the [V1 design](docs/v1-design.md) for how the services fit together.

## Run the checks

Use Node.js 24 and npm from the repository root.

```sh
npm ci
npm run check
```

The Chrome build is in `apps/extension/.output/chrome-mv3`. Load that folder as an unpacked extension. The Lambda bundles are in `apps/backend/dist/lambda/api` and `apps/backend/dist/lambda/ingestion`.

The SAM template deploys the API, the ingestion worker, and the SQS queues. The repository checks run without cloud credentials.

## Set up Google sign-in

1. Copy `apps/extension/.env.example` to `apps/extension/.env.local` and enter the Supabase project URL and publishable key. Use the optional Chrome extension public key to keep the same extension ID across installations.
2. In Google Cloud, create a **Web application** OAuth client. Set the Authorized redirect URI to the Supabase Google provider callback, typically `https://<project-ref>.supabase.co/auth/v1/callback`. In Supabase, enable the Google provider and enter the Google client ID and secret there. [Supabase Google setup](https://supabase.com/docs/guides/auth/social-sign-in/auth-google)
3. Run `npm run build --workspace @autofill-sh/extension` and load or reload the unpacked extension at `chrome://extensions`. Copy its ID and allowlist `https://<extension-id>.chromiumapp.org/auth/callback` in Supabase under **Authentication → URL Configuration → Redirect URLs**. [Supabase redirect URLs](https://supabase.com/docs/guides/auth/redirect-urls) · [Stable extension IDs](https://developer.chrome.com/docs/extensions/reference/manifest/key)
4. Open the popup and choose **Sign in with Google**. Reopen the popup to verify the account persists, then choose **Sign out**. If the Google app uses Testing mode, test with an account on its test-user list.

## Run the milestone 1 upload demo

1. Apply the milestone migration in `supabase/migrations` to the development project. Provision separate Postgres login roles that inherit `autofill_api` and `autofill_worker`. Copy the shared transaction pooler host from Supabase’s Connect dialog. Use port `6543` and the username `<login-role>.<project-ref>` in each Lambda’s connection URL. [Supabase database connections](https://supabase.com/docs/guides/database/connecting-to-postgres)
2. Create a private R2 Standard bucket and a bucket-scoped **Object Read & Write** credential. Keep public access disabled. The extension sends a signed PUT directly to R2 with a five-minute expiry, an exact byte count and type, and `If-None-Match: *`. The API uses a signed HEAD to verify it. [R2 presigned URLs](https://developers.cloudflare.com/r2/api/s3/presigned-urls/)
3. Run `npm run check` to build both Lambda bundles. Download the CA certificate from Supabase’s Database Settings and copy it as `supabase-root-ca.pem` into both bundle directories. Add `sslmode=verify-full&sslrootcert=/var/task/supabase-root-ca.pem` to the two database URLs. Deploy `infra/template.yaml` with AWS SAM to the development AWS account. Supply the Supabase URL, the two database connection URLs, and the R2 endpoint, bucket, and scoped S3 credentials through your deployment environment. Keep database passwords and R2 secrets out of the extension. [Supabase certificate setup](https://supabase.com/docs/guides/database/psql)
4. Set `WXT_UPLOAD_API_URL` to the stack’s `UploadApiUrl` output and `WXT_R2_ENDPOINT` to the account’s R2 S3 endpoint in `apps/extension/.env.local`. Rebuild and reload the unpacked extension.
5. Sign in, open the workspace, save or skip the optional basics, and choose **Upload sample PDF**. Reopen the workspace to check the upload status and see the sample result under **Saved info**. The worker writes a fixture result, and completed results are labeled as samples.

[AGENTS.md](AGENTS.md) maps responsibilities and records the code conventions.

## Website and extension onboarding

Run `npm run dev --workspace @autofill-sh/website` to preview the public landing page. Its install link opens the Chrome Web Store listing. The website builds to `apps/website/dist` and can be served by a static host. The extension opens its own welcome page after installation for Google sign-in and workspace access.
