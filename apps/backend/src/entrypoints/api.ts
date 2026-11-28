import type { HealthResponse } from "@autofill-sh/contracts";

export function handler() {
  const body: HealthResponse = { status: "ok" };

  return {
    statusCode: 200,
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  };
}
