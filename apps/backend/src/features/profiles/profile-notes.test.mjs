import assert from "node:assert/strict";
import test from "node:test";
import { createApiHandler } from "../../entrypoints/api.ts";

test("published notes are served from the authenticated owner's current revision", async () => {
  const notes = new TextEncoder().encode("# Profile notes\n\n- Example\n");
  const handle = createApiHandler({
    authenticate: async (token) => token,
    profiles: {
      currentRevision: async (owner) =>
        owner === "owner" ? { version: 2, object_key: "owner/key" } : null,
    },
    objects: {
      read: async (key) => {
        assert.equal(key, "owner/key");
        return notes;
      },
    },
  });
  const get = (token) =>
    handle({
      requestContext: { http: { method: "GET" } },
      rawPath: "/profile/notes",
      headers: token ? { authorization: `Bearer ${token}` } : {},
    });
  assert.equal((await get()).statusCode, 401);
  const response = await get("owner");
  assert.equal(response.statusCode, 200);
  assert.deepEqual(JSON.parse(response.body), {
    version: 2,
    markdown: "# Profile notes\n\n- Example\n",
  });
  assert.equal(JSON.parse((await get("other")).body), null);
});
