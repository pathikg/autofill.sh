import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import test from "node:test";
import { Pool } from "pg";
import { createObjectStorage } from "../../adapters/objects.ts";
import { createApiHandler } from "../../entrypoints/api.ts";
import { createOnboardingPublisher } from "./onboarding-publication.ts";
import { createProfileStore } from "./profile-store.ts";

const socket = process.env.AUTOFILL_TEST_PG_SOCKET;
if (!socket?.startsWith("/tmp/autofill-schema.")) {
  throw new Error(
    "Start the integration test using the disposable Postgres runner.",
  );
}

const maya = "00000000-0000-4000-8000-000000000051";
const skipped = "00000000-0000-4000-8000-000000000052";
const key = "00000000-0000-4000-8000-000000000053";
const nextKey = "00000000-0000-4000-8000-000000000054";
const empty = { fullName: "", email: "", phone: "", addresses: [] };
const profile = {
  ...empty,
  fullName: "Maya Rao",
  email: "maya@example.test",
  addresses: [{ label: "Work", value: "22 Lake Road" }],
};

test("onboarding saves one private Markdown revision per profile and safely replays", async (t) => {
  const writtenObjects = new Map();
  let putCount = 0;
  let rejectNextPut = false;
  let pausePut;
  const r2 = createServer(async (request, response) => {
    putCount++;
    let body = "";
    for await (const chunk of request) body += chunk.toString();
    if (rejectNextPut) {
      rejectNextPut = false;
      response.writeHead(403, { "content-type": "application/xml" });
      response.end("<Error><Code>AccessDenied</Code></Error>");
      return;
    }
    if (pausePut) await pausePut();
    if (
      !request.url ||
      request.method !== "PUT" ||
      request.headers["if-none-match"] !== "*" ||
      !request.headers.authorization?.startsWith("AWS4-HMAC-SHA256 ")
    ) {
      response.writeHead(400).end();
      return;
    }
    const objectPath = new URL(request.url, "http://localhost").pathname;
    if (writtenObjects.has(objectPath)) {
      response.writeHead(412).end();
      return;
    }
    writtenObjects.set(objectPath, {
      body,
      type: request.headers["content-type"],
    });
    response.writeHead(200).end();
  });
  r2.listen(0, "127.0.0.1");
  await once(r2, "listening");
  t.after(() => new Promise((resolve) => r2.close(resolve)));
  const pg = {
    host: socket,
    port: 5432,
    user: "postgres",
    database: "postgres",
  };
  const admin = new Pool(pg);
  const database = new Pool({ ...pg, options: "-c role=autofill_api" });
  t.after(() => Promise.all([database.end(), admin.end()]));
  await admin.query("insert into auth.users(id) values ($1), ($2)", [
    maya,
    skipped,
  ]);
  const objects = createObjectStorage({
    endpoint: `http://127.0.0.1:${r2.address().port}`,
    bucket: "fixture",
    accessKeyId: "fixture",
    secretAccessKey: "fixture",
  });
  const handle = createApiHandler({
    authenticate: async (token) => token,
    profiles: createProfileStore(database),
    publishOnboarding: createOnboardingPublisher(
      database,
      objects.putProfileNotes,
    ),
  });
  const save = (owner, basics, idempotencyKey = key) =>
    handle({
      requestContext: { http: { method: "PUT" } },
      rawPath: "/profile/onboarding",
      headers: { authorization: `Bearer ${owner}` },
      body: JSON.stringify({ basics, idempotencyKey }),
    });
  const revisionRows = async () =>
    (
      await admin.query(
        `select r.user_id, r.version, r.object_key, r.id = p.current_revision_id as current,
          j.status, j.result->>'revisionId' = r.id::text as result_matches
     from autofill.profile_revisions r
     join autofill.profiles p on p.user_id=r.user_id
     join autofill.ingestion_jobs j on j.id=r.producing_job_id
     where r.user_id in ($1, $2)
     order by r.user_id`,
        [maya, skipped],
      )
    ).rows;

  const enteredPut = Promise.withResolvers();
  const finishPut = Promise.withResolvers();
  pausePut = () => {
    enteredPut.resolve();
    return finishPut.promise;
  };
  const first = save(maya, profile);
  try {
    await Promise.race([
      enteredPut.promise,
      first.then(({ statusCode }) => {
        throw new Error(
          `Onboarding returned ${statusCode} before writing Markdown.`,
        );
      }),
    ]);
    assert.equal((await save(maya, profile)).statusCode, 503);
    assert.deepEqual(await revisionRows(), []);
  } finally {
    pausePut = undefined;
    finishPut.resolve();
  }
  const saved = await first;
  assert.equal(saved.statusCode, 200);
  const savedBody = JSON.parse(saved.body);
  assert.deepEqual(savedBody.profile, profile);
  assert.equal(savedBody.version, 1);
  assert.match(savedBody.revisionId, /^[0-9a-f-]{36}$/);
  for (const retry of [
    await save(maya, profile),
    await save(maya, profile, nextKey),
  ]) {
    assert.equal(retry.statusCode, 200);
    assert.deepEqual(JSON.parse(retry.body), savedBody);
  }
  assert.equal(
    (await save(maya, { ...profile, phone: "555-0199" })).statusCode,
    409,
  );
  const [firstRevision] = await revisionRows();
  assert.equal((await revisionRows()).length, 1);
  assert.deepEqual(
    { ...firstRevision, object_key: undefined },
    {
      user_id: maya,
      version: 1,
      object_key: undefined,
      current: true,
      status: "complete",
      result_matches: true,
    },
  );
  assert.match(
    firstRevision.object_key,
    new RegExp(`^${maya}/profile-revisions/${savedBody.revisionId}/user\\.md$`),
  );
  assert.deepEqual(writtenObjects.get(`/fixture/${firstRevision.object_key}`), {
    body: "# Profile notes\n\n- Full name: Maya Rao\n- Preferred email: maya@example.test\n- Work address: 22 Lake Road\n",
    type: "text/markdown; charset=utf-8",
  });
  assert.equal(putCount, 1);

  rejectNextPut = true;
  assert.equal((await save(skipped, empty)).statusCode, 503);
  assert.equal(await createProfileStore(database).find(skipped), null);
  assert.equal((await revisionRows()).length, 1);
  assert.equal((await save(skipped, empty)).statusCode, 200);
  assert.equal((await save(skipped, empty)).statusCode, 200);
  const revisions = await revisionRows();
  assert.equal(revisions.length, 2);
  assert.equal(revisions[1].version, 1);
  assert.equal(revisions[1].current, true);
  assert.equal(
    writtenObjects.get(`/fixture/${revisions[1].object_key}`).body,
    "# Profile notes\n\n",
  );
  assert.equal(writtenObjects.size, 2);
  assert.equal(putCount, 3);
  assert.equal(
    (
      await admin.query(
        "select count(*)::int as count from autofill.documents where user_id in ($1, $2)",
        [maya, skipped],
      )
    ).rows[0].count,
    0,
  );
});
