import { AuthClient } from "@supabase/auth-js";
import { browser } from "wxt/browser";
import { defineBackground } from "wxt/utils/define-background";
import {
  type AuthRequest,
  type AuthState,
  isAuthRequest,
} from "../features/auth/auth-state";
import {
  type SignInResult,
  signInWithGoogle,
} from "../features/auth/google-sign-in";
import { parseSupabaseUrl } from "../features/auth/supabase-url";

export default defineBackground(() => {
  const projectUrl = parseSupabaseUrl(import.meta.env.WXT_SUPABASE_URL);
  const key: unknown = import.meta.env.WXT_SUPABASE_PUBLISHABLE_KEY;

  let client: ReturnType<typeof createAuthClient> | undefined;
  let signIn: Promise<SignInResult> | undefined;
  let lastSignInIssue: Exclude<SignInResult, { kind: "signed-in" }> | undefined;
  const trustedOrigin = browser.runtime.getURL("/");

  async function handle(request: AuthRequest): Promise<AuthState> {
    if (
      !projectUrl ||
      typeof key !== "string" ||
      !key.startsWith("sb_publishable_")
    ) {
      return { kind: "unconfigured" };
    }
    if (signIn) return { kind: "signing-in" };

    client ??= createAuthClient(projectUrl, key);
    const auth = await client;
    if (signIn) return { kind: "signing-in" };

    switch (request) {
      case "auth:status": {
        const { data, error } = await auth.getSession();
        if (error) return { kind: "error" };
        return data.session
          ? {
              kind: "signed-in",
              account: { email: data.session.user.email ?? null },
            }
          : (lastSignInIssue ?? { kind: "signed-out" });
      }
      case "auth:sign-out": {
        const { error } = await auth.signOut({ scope: "local" });
        if (!error) lastSignInIssue = undefined;
        return error ? { kind: "error" } : { kind: "signed-out" };
      }
      case "auth:sign-in": {
        lastSignInIssue = undefined;
        signIn = signInWithGoogle({
          redirectUrl: browser.identity.getRedirectURL("auth/callback"),
          async begin(redirectTo) {
            const { data, error } = await auth.signInWithOAuth({
              provider: "google",
              options: {
                redirectTo,
                skipBrowserRedirect: true,
                queryParams: { prompt: "select_account" },
              },
            });
            if (error || !data.url)
              throw new Error("Could not start Google OAuth");
            return data.url;
          },
          async launch(url) {
            try {
              return await browser.identity.launchWebAuthFlow({
                url,
                interactive: true,
              });
            } catch (error) {
              if (
                error instanceof Error &&
                /did not approve|cancel/i.test(error.message)
              ) {
                return undefined;
              }
              throw error;
            }
          },
          async exchange(code, flowId) {
            const { data, error } = await auth.exchangeCodeForSession(
              code,
              flowId ? { flowId } : undefined,
            );
            if (error || !data.session)
              throw new Error("OAuth session exchange failed");
            return { email: data.session.user.email ?? null };
          },
        });
        try {
          const result = await signIn;
          if (result.kind !== "signed-in") lastSignInIssue = result;
          return result;
        } finally {
          signIn = undefined;
        }
      }
    }
  }

  browser.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (
      sender.id !== browser.runtime.id ||
      !sender.url?.startsWith(trustedOrigin) ||
      !isAuthRequest(message)
    ) {
      return false;
    }
    void handle(message).then(sendResponse, () =>
      sendResponse({ kind: "error" } satisfies AuthState),
    );
    return true;
  });
});

async function createAuthClient(projectUrl: URL, key: string) {
  await browser.storage.local.setAccessLevel({
    accessLevel: "TRUSTED_CONTEXTS",
  });
  return new AuthClient({
    url: new URL("/auth/v1", projectUrl).href,
    headers: { apikey: key },
    storageKey: `autofill.auth.${projectUrl.origin}`,
    storage: {
      async getItem(name) {
        const values = await browser.storage.local.get(name);
        const value: unknown = values[name];
        return typeof value === "string" ? value : null;
      },
      async setItem(name, value) {
        await browser.storage.local.set({ [name]: value });
      },
      async removeItem(name) {
        await browser.storage.local.remove(name);
      },
    },
    persistSession: true,
    autoRefreshToken: false,
    detectSessionInUrl: false,
    flowType: "pkce",
  });
}
