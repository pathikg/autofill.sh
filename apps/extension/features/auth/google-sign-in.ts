export interface Account {
  email: string | null;
}

export type SignInResult =
  | { kind: "signed-in"; account: Account }
  | { kind: "cancelled" }
  | { kind: "error" };

interface GoogleSignInOptions {
  redirectUrl: string;
  begin: (redirectUrl: string) => Promise<string>;
  launch: (authorizeUrl: string) => Promise<string | undefined>;
  exchange: (code: string, flowId: string | undefined) => Promise<Account>;
}

export async function signInWithGoogle({
  redirectUrl,
  begin,
  launch,
  exchange,
}: GoogleSignInOptions): Promise<SignInResult> {
  try {
    const callbackUrl = await launch(await begin(redirectUrl));
    if (!callbackUrl) return { kind: "cancelled" };

    const callback = new URL(callbackUrl);
    const expected = new URL(redirectUrl);
    if (
      callback.origin !== expected.origin ||
      callback.pathname !== expected.pathname ||
      callback.username ||
      callback.password
    ) {
      return { kind: "error" };
    }

    const error = callback.searchParams.get("error");
    if (error === "access_denied") return { kind: "cancelled" };
    const code = callback.searchParams.get("code");
    if (error || !code) return { kind: "error" };

    const flowId = callback.searchParams.get("sb_flow_id") ?? undefined;
    return { kind: "signed-in", account: await exchange(code, flowId) };
  } catch {
    return { kind: "error" };
  }
}
