import assert from "node:assert/strict";
import test from "node:test";
import { signInWithGoogle } from "./google-sign-in.ts";

const redirectUrl = "https://example-extension.chromiumapp.org/auth/callback";
const authorizeUrl = "https://example.supabase.co/auth/v1/authorize";
const account = { email: "sam@example.com" };

test("exchanges the Google OAuth callback for the signed-in account", async () => {
  const exchanged = [];
  const result = await signInWithGoogle({
    redirectUrl,
    async begin(callback) {
      assert.equal(callback, redirectUrl);
      return authorizeUrl;
    },
    async launch(url) {
      assert.equal(url, authorizeUrl);
      return `${redirectUrl}?code=example-code`;
    },
    async exchange(code) {
      exchanged.push(code);
      return account;
    },
  });

  assert.deepEqual(exchanged, ["example-code"]);
  assert.deepEqual(result, { kind: "signed-in", account });
});

test("never exchanges a code from another callback or a denied sign-in", async () => {
  const cases = [
    [
      "https://other-extension.chromiumapp.org/auth/callback?code=example-code",
      "error",
    ],
    [`${redirectUrl}/other?code=example-code`, "error"],
    [`${redirectUrl}?error=access_denied&code=example-code`, "cancelled"],
    [undefined, "cancelled"],
  ];

  for (const [callback, kind] of cases) {
    const result = await signInWithGoogle({
      redirectUrl,
      async begin() {
        return authorizeUrl;
      },
      async launch() {
        return callback;
      },
      async exchange() {
        assert.fail("Rejected callbacks must never reach the token endpoint.");
      },
    });
    assert.equal(result.kind, kind);
  }
});
