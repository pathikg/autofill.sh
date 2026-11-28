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

The SAM template points at those bundles and exposes only a health route. The ingestion handler is a placeholder and has no queue trigger yet. The scaffold checks run without AWS, Supabase, or Cloudflare credentials.

## Set up Google sign-in

1. Copy `apps/extension/.env.example` to `apps/extension/.env.local` and enter the Supabase project URL and publishable key. Use the optional Chrome extension public key to keep the same extension ID across installations.
2. In Google Cloud, create a **Web application** OAuth client. Set the Authorized redirect URI to the Supabase Google provider callback, typically `https://<project-ref>.supabase.co/auth/v1/callback`. In Supabase, enable the Google provider and enter the Google client ID and secret there. [Supabase Google setup](https://supabase.com/docs/guides/auth/social-sign-in/auth-google)
3. Run `npm run build --workspace @autofill-sh/extension` and load or reload the unpacked extension at `chrome://extensions`. Copy its ID and allowlist `https://<extension-id>.chromiumapp.org/auth/callback` in Supabase under **Authentication → URL Configuration → Redirect URLs**. [Supabase redirect URLs](https://supabase.com/docs/guides/auth/redirect-urls) · [Stable extension IDs](https://developer.chrome.com/docs/extensions/reference/manifest/key)
4. Open the popup and choose **Sign in with Google**. Reopen the popup to verify the account persists, then choose **Sign out**. If the Google app uses Testing mode, test with an account on its test-user list.

[AGENTS.md](AGENTS.md) maps responsibilities and records the code conventions.
