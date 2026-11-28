import assert from "node:assert/strict";
import test from "node:test";
import { createApiHandler } from "../../entrypoints/api.ts";

const owner = "00000000-0000-4000-8000-000000000001";
const key = "00000000-0000-4000-8000-000000000002";
const revisionId = "00000000-0000-4000-8000-000000000003";
const profile = {
  fullName: "Maya Rao",
  email: "maya@example.test",
  phone: "",
  addresses: [{ label: "Work", value: "22 Lake Road" }],
};

function request(basics = profile, idempotencyKey = key) {
  return {
    requestContext: { http: { method: "PUT" } },
    rawPath: "/profile/onboarding",
    headers: { authorization: `Bearer ${owner}` },
    body: JSON.stringify({ basics, idempotencyKey }),
  };
}

test("saving onboarding calls the publisher and returns the saved profile", async () => {
  const saved = [];
  const handle = createApiHandler({
    authenticate: async () => owner,
    publishOnboarding: async (userId, input) => {
      saved.push({ userId, input });
      return { kind: "published", basics: input.basics, revisionId };
    },
  });

  const response = await handle(request());
  assert.equal(response.statusCode, 200);
  assert.deepEqual(JSON.parse(response.body), {
    profile,
    revisionId,
    version: 1,
  });
  assert.deepEqual(saved, [
    { userId: owner, input: { basics: profile, idempotencyKey: key } },
  ]);
});

test("onboarding validates authentication and the request key before publishing", async () => {
  let publishCalls = 0;
  const handle = createApiHandler({
    authenticate: async () => owner,
    publishOnboarding: async () => {
      publishCalls++;
      return { kind: "retry" };
    },
  });

  assert.equal((await handle({ ...request(), headers: {} })).statusCode, 401);
  assert.equal((await handle(request(profile, "invalid-key"))).statusCode, 400);
  assert.equal(publishCalls, 0);
});

test("onboarding distinguishes a reusable request from a conflict", async () => {
  let kind = "retry";
  const handle = createApiHandler({
    authenticate: async () => owner,
    publishOnboarding: async () => ({ kind }),
  });

  assert.equal((await handle(request())).statusCode, 503);
  kind = "conflict";
  assert.equal((await handle(request())).statusCode, 409);
  kind = "expired";
  assert.equal((await handle(request())).statusCode, 410);
});
