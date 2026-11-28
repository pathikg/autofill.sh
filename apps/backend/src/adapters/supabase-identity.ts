import { createRemoteJWKSet, errors, jwtVerify } from "jose";

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function createAuthenticator(projectUrl: string) {
  const issuer = new URL("/auth/v1", projectUrl);
  const keys = createRemoteJWKSet(
    new URL("/auth/v1/.well-known/jwks.json", projectUrl),
    {
      timeoutDuration: 5_000,
    },
  );
  return async (token: string): Promise<string | null> => {
    try {
      const { payload } = await jwtVerify(token, keys, {
        issuer: issuer.href,
        audience: "authenticated",
        requiredClaims: ["exp", "sub"],
      });
      return payload.role === "authenticated" &&
        payload.sub &&
        uuid.test(payload.sub)
        ? payload.sub
        : null;
    } catch (error) {
      if (
        error instanceof errors.JOSEError &&
        !(error instanceof errors.JWKSTimeout)
      )
        return null;
      throw error;
    }
  };
}
