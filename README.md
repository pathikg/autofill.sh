# autofill.sh

A Chrome extension that turns uploaded documents into an editable profile and uses it to fill selected web form fields. This scaffold is the starting point for the V1 implementation.

See the [visual V1 roadmap](docs/v1-roadmap.md) for the milestones and the [V1 design](docs/v1-design.md) for how the services fit together.

## Document ingestion design

Today, the worker reads selectable PDF text and updates a single versioned `user.md`. The proposal below adds format-specific extraction and batches documents before updating the profile.

![Proposed flow from uploaded documents through format-specific extraction to a cited profile](docs/architecture/document-ingestion.svg)

[Editable Excalidraw source](docs/architecture/document-ingestion.excalidraw) · [Design decisions and OCR candidates](docs/v1-design.md#proposed-multi-document-ingestion)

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
3. Run `npm run check` to build both Lambda bundles. The build includes the public Supabase CA certificate in each database client Lambda. Add `sslmode=verify-full&sslrootcert=/var/task/supabase-root-ca.pem` to the two database URLs. Deploy `infra/template.yaml` with AWS SAM to the development AWS account. Supply the Supabase URL, the two database connection URLs, and the R2 endpoint, bucket, and scoped S3 credentials through your deployment environment. Keep database passwords and R2 secrets out of the extension. [Supabase certificate setup](https://supabase.com/docs/guides/database/psql)
4. Set `WXT_UPLOAD_API_URL` to the stack’s `UploadApiUrl` output and `WXT_R2_ENDPOINT` to the account’s R2 S3 endpoint in `apps/extension/.env.local`. Rebuild and reload the unpacked extension.
5. Sign in, open the workspace, save or skip the optional basics, and choose **Upload sample PDF**. Reopen the workspace to check the upload status and see the sample result under **Saved info**. The worker writes a fixture result, and completed results are labeled as samples.

[AGENTS.md](AGENTS.md) maps responsibilities and records the code conventions.

## Continuous deployment to dev

After the one-time setup below, each push to main first runs the repository checks and Postgres tests. The deployment job packages the checked API, ingestion, and Pi Lambda bundles, updates the existing dev CloudFormation stack, then checks API health and verifies that the profile route requires sign-in. Updates reuse the stack's current parameters. GitHub obtains a short-lived AWS session through OIDC.

Dev ingestion is limited to the Supabase user ID stored in the GitHub Actions secret `DEV_INGESTION_USER_ID`. Set it to the UUID of the approved Google-linked account before deploying. The API checks the verified token's subject before creating or dispatching a job. Changing this secret takes effect on the next dev deployment.

### One-time setup after review

Apply any pending Supabase migrations to dev before enabling deployments, including the ingestion progress column required by the Pi worker. Schema migrations, extension distribution, and R2 bucket administration are separate from this AWS workflow.

The bootstrap template targets the existing personal AWS account in ap-south-1. It creates the GitHub OIDC provider and role. If that provider is introduced separately in the meantime, reuse the existing provider before creating the stack. From this repository, run:

```sh
export AWS_PROFILE=aws-personal AWS_REGION=ap-south-1
test "$(aws sts get-caller-identity --query Account --output text)" = 140627073986 || exit 1
resource_id() {
  aws cloudformation describe-stack-resource --stack-name autofill-sh-dev \
    --logical-resource-id "$1" --query StackResourceDetail.PhysicalResourceId --output text
}
aws cloudformation deploy --stack-name autofill-github-dev-access \
  --template-file infra/github-dev-deploy.yaml --capabilities CAPABILITY_IAM \
  --parameter-overrides ApiId="$(resource_id UploadApi)" QueueMappingId="$(resource_id IngestionFunctionQueue)"
role=$(aws cloudformation describe-stacks --stack-name autofill-github-dev-access \
  --query "Stacks[0].Outputs[?OutputKey=='DeployRoleArn'].OutputValue | [0]" --output text)
gh variable set DEV_DEPLOY_ROLE_ARN --repo pathikg/autofill.sh --body "$role"
```

Enable the variable before merging the workflow to deploy on that merge. If enabled later, the next main push deploys. To retry a failed deployment, rerun the main workflow in Actions. To pause future deployments, remove the variable. Keep schema changes compatible with the currently deployed Lambdas during rollout.

### Planned production rollout

When production is ready, change the dev workflow trigger, revision check, and AWS trust policy together so only pushes to `dev` deploy to the dev stack. Promote tested changes through a PR from `dev` to `main`. Give the production workflow its own deployment role, stack, and environment settings before enabling deployments from `main`.

## Website and extension onboarding

Run `npm run dev --workspace @autofill-sh/website` to preview the public landing page. Its install link opens the Chrome Web Store listing. The website builds to `apps/website/dist` and can be served by a static host. The extension opens its own welcome page after installation for Google sign-in and workspace access.
