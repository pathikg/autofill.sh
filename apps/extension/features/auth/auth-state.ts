import type { SignInResult } from "./google-sign-in";

export type AuthRequest = "auth:status" | "auth:sign-in" | "auth:sign-out";

export type AuthState =
  | SignInResult
  | { kind: "signed-out" }
  | { kind: "signing-in" }
  | { kind: "unconfigured" };

export function isAuthRequest(message: unknown): message is AuthRequest {
  return (
    message === "auth:status" ||
    message === "auth:sign-in" ||
    message === "auth:sign-out"
  );
}
