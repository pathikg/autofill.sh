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
import { parseServiceUrl } from "../features/service-url";
import {
  getWorkspaceRoute,
  requestWorkspaceApi,
  type WorkspaceRoute,
} from "../features/uploads/workspace-api";

export default defineBackground(() => {
  browser.runtime.onInstalled.addListener(({ reason }) => {
    if (reason === "install")
      void browser.tabs.create({
        url: browser.runtime.getURL("/welcome.html"),
      });
  });
  const projectUrl = parseServiceUrl(import.meta.env.WXT_SUPABASE_URL);
  const uploadApiUrl = parseServiceUrl(import.meta.env.WXT_UPLOAD_API_URL);
  const key: unknown = import.meta.env.WXT_SUPABASE_PUBLISHABLE_KEY;

  let client: ReturnType<typeof createAuthClient> | undefined;
  let signIn: Promise<SignInResult> | undefined;
  let lastSignInIssue: Exclude<SignInResult, { kind: "signed-in" }> | undefined;
  const trustedOrigin = browser.runtime.getURL("/");

  function authClient() {
    if (
      !projectUrl ||
      typeof key !== "string" ||
      !key.startsWith("sb_publishable_")
    ) {
      return undefined;
    }
    client ??= createAuthClient(projectUrl, key);
    return client;
  }

  async function handle(request: AuthRequest): Promise<AuthState> {
    const ready = authClient();
    if (!ready) return { kind: "unconfigured" };
    if (signIn) return { kind: "signing-in" };

    const auth = await ready;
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

  async function handleWorkspace(route: WorkspaceRoute) {
    const ready = authClient();
    if (!ready || !uploadApiUrl)
      return { ok: false, message: "Uploads are unavailable in this build." };
    const { data, error } = await (await ready).getSession();
    if (error || !data.session)
      return { ok: false, message: "Sign in from the extension to continue." };
    return requestWorkspaceApi(uploadApiUrl, route, data.session.access_token);
  }

  browser.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (
      sender.id !== browser.runtime.id ||
      !sender.url?.startsWith(trustedOrigin)
    ) {
      return false;
    }
    if (isAuthRequest(message)) {
      void handle(message).then(sendResponse, () =>
        sendResponse({ kind: "error" } satisfies AuthState),
      );
      return true;
    }
    const route = getWorkspaceRoute(message);
    if (route) {
      void handleWorkspace(route).then(sendResponse, () =>
        sendResponse({
          ok: false,
          message: "Couldn’t reach the upload service. Try again.",
        }),
      );
      return true;
    }
    return false;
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
