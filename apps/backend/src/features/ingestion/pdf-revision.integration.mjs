import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import test from "node:test";
import { Pool } from "pg";
import { createObjectStorage } from "../../adapters/objects.ts";
import { createOnboardingPublisher } from "../profiles/onboarding-publication.ts";
import { createJobStore } from "./job-store.ts";

test("an R2 PDF advances the current notes to version two exactly once on SQS redelivery", async (t) => {
  const host = process.env.AUTOFILL_TEST_PG_SOCKET;
  assert.ok(host?.startsWith("/tmp/autofill-schema."));
  const pool = (role) =>
    new Pool({
      host,
      user: "postgres",
      database: "postgres",
      port: 5432,
      options: `-c role=${role}`,
    });
  const admin = pool("postgres"),
    api = pool("autofill_api");
  t.after(() => Promise.all([admin.end(), api.end()]));
  const owner = randomUUID(),
    documentId = randomUUID(),
    objects = new Map();
  let denyRead = false;
  const server = createServer(async (req, res) => {
    const key = decodeURIComponent(
      new URL(req.url, "http://localhost").pathname.slice("/fixture/".length),
    );
    if (!req.headers.authorization?.startsWith("AWS4-HMAC-SHA256 "))
      return res.writeHead(403).end();
    if (req.method === "GET" && denyRead) return res.writeHead(403).end();
    if (req.method === "GET" && objects.has(key))
      return res.writeHead(200).end(objects.get(key));
    if (
      req.method !== "PUT" ||
      req.headers["if-none-match"] !== "*" ||
      objects.has(key)
    )
      return res.writeHead(412).end();
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    objects.set(key, Buffer.concat(chunks));
    res.writeHead(200).end();
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const store = createObjectStorage({
    endpoint: `http://127.0.0.1:${server.address().port}`,
    bucket: "fixture",
    accessKeyId: "fixture",
    secretAccessKey: "fixture",
  });
  await admin.query("insert into auth.users(id) values($1)", [owner]);
  const published = await createOnboardingPublisher(api, store.putProfileNotes)(
    owner,
    {
      basics: { fullName: "Test Person", email: "", phone: "", addresses: [] },
      idempotencyKey: randomUUID(),
    },
  );
  assert.equal(published.kind, "published");
  const pdf = await readFile(
    new URL(
      "../../../../extension/public/synthetic-upload.pdf",
      import.meta.url,
    ),
  );
  const key = `${owner}/${documentId}`;
  objects.set(key, pdf);
  await api.query(
    "insert into autofill.documents(id,user_id,object_key,file_name,size_bytes,content_type,status) values($1,$2,$3,'sample.pdf',$4,'application/pdf','ready')",
    [documentId, owner, key, pdf.length],
  );
  const request = {
    operation: "add_source",
    documentId,
    idempotencyKey: randomUUID(),
  };
  const jobs = createJobStore(api);
  const { job } = await jobs.create(owner, request);
  assert.equal(
    (
      await admin.query(
        "select operation from autofill.ingestion_jobs where id=$1",
        [job.id],
      )
    ).rows[0].operation,
    "add_source",
  );
  let calls = 0;
  process.env.PI_MODEL_API_KEY = "test-provider-key";
  t.mock.method(globalThis, "fetch", async (url, init) => {
    assert.equal(String(url), "https://api.openai.com/v1/responses");
    const payload = JSON.parse(init.body);
    assert.match(JSON.stringify(payload.input), /Test Person/);
    assert.match(JSON.stringify(payload.input), /Sam Example/);
    assert.equal(payload.tools?.length ?? 0, 0);
    calls++;
    const item = {
      type: "message",
      id: "msg_fixture",
      role: "assistant",
      content: [],
    };
    const text = `- Sample name: Sam Example [${documentId}, p. 1]`;
    const events = [
      { type: "response.output_item.added", item },
      {
        type: "response.output_item.done",
        item: { ...item, content: [{ type: "output_text", text }] },
      },
      { type: "response.completed", response: { status: "completed" } },
    ];
    return new Response(
      events
        .map((e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`)
        .join(""),
      { headers: { "content-type": "text/event-stream" } },
    );
  });
  const connection = new URL("postgres://postgres@localhost/postgres");
  connection.searchParams.set("host", host);
  connection.searchParams.set("options", "-c role=autofill_worker");
  Object.assign(process.env, {
    DATABASE_URL: connection.href,
    R2_BUCKET: "fixture",
    R2_ENDPOINT: `http://127.0.0.1:${server.address().port}`,
    R2_ACCESS_KEY_ID: "fixture",
    R2_SECRET_ACCESS_KEY: "fixture",
  });
  const { handler: handle } = await import(
    "../../../dist/lambda/ingestion/index.mjs"
  );
  const event = { Records: [{ body: job.id, messageId: randomUUID() }] };
  denyRead = true;
  assert.deepEqual(await handle(event), {
    batchItemFailures: [{ itemIdentifier: event.Records[0].messageId }],
  });
  assert.equal((await jobs.find(owner, job.id)).status, "queued");
  assert.equal(objects.size, 2);
  denyRead = false;
  for (let i = 0; i < 2; i++)
    assert.deepEqual(await handle(event), { batchItemFailures: [] });
  assert.equal((await jobs.create(owner, request)).job.id, job.id);
  const result = (await jobs.find(owner, job.id)).result;
  assert.equal(result.kind, "profile_revision");
  const revisions = (
    await admin.query(
      "select r.*,p.current_revision_id from autofill.profile_revisions r join autofill.profiles p using(user_id) where user_id=$1 order by version",
      [owner],
    )
  ).rows;
  assert.deepEqual(
    revisions.map((r) => r.version),
    [1, 2],
  );
  assert.equal(revisions[1].parent_revision_id, published.revisionId);
  assert.equal(revisions[1].current_revision_id, result.revisionId);
  assert.equal(revisions[1].producing_job_id, job.id);
  assert.match(
    objects.get(revisions[1].object_key).toString(),
    /Test Person[\s\S]*Sam Example/,
  );
  assert.equal(calls, 1);
  assert.equal(objects.size, 3);
});
