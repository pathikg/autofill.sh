import assert from "node:assert/strict";
import test from "node:test";
import * as api from "../../entrypoints/api.ts";
import * as ingestion from "../../entrypoints/ingestion.ts";

const alice = "00000000-0000-4000-8000-000000000001";
const bob = "00000000-0000-4000-8000-000000000002";
const documentId = "00000000-0000-4000-8000-000000000003";
const jobId = "00000000-0000-4000-8000-000000000004";
const metadata = {
  fileName: "synthetic.pdf",
  documentType: "pdf",
  sizeBytes: 128,
};

function event(method, rawPath, body, userId = alice) {
  return {
    requestContext: { http: { method } },
    rawPath,
    headers: { authorization: `Bearer ${userId}` },
    body: body === undefined ? undefined : JSON.stringify(body),
  };
}

test("verifies a signed create-only PDF upload against the owned object", async () => {
  let upload;
  let object;
  let storageReads = 0;
  const dependencies = {
    authenticate: async (token) => token,
    createId: () => documentId,
    documents: {
      create: async (owner, record) => {
        upload = { owner, ...record, status: "pending" };
        return true;
      },
      find: async (owner, id) =>
        upload?.owner === owner && upload.id === id ? upload : null,
      markReady: async () => {
        upload.status = "ready";
      },
    },
    objects: {
      signRead: async (key) => {
        assert.equal(key, `${alice}/${documentId}`);
        return "https://private.example.test/read";
      },
      signPut: async (record) => {
        assert.equal(record.objectKey, `${alice}/${documentId}`);
        return "https://private.example.test/signed-pdf";
      },
      head: async () => {
        storageReads++;
        return object;
      },
    },
  };
  const handle = api.createApiHandler?.(dependencies) ?? api.handler;

  const missingAuth = await handle({
    ...event("POST", "/uploads", metadata),
    headers: {},
  });
  assert.equal(missingAuth.statusCode, 401);
  const reply = await handle(event("POST", "/uploads", metadata));
  assert.equal(reply.statusCode, 201);
  assert.deepEqual(JSON.parse(reply.body), {
    documentId,
    uploadUrl: "https://private.example.test/signed-pdf",
    headers: { "content-type": "application/pdf", "if-none-match": "*" },
  });
  const statusPath = `/uploads/${documentId}/complete`;
  assert.equal(
    (await handle(event("POST", statusPath, undefined, bob))).statusCode,
    404,
  );
  assert.equal(storageReads, 0);
  assert.equal((await handle(event("POST", statusPath))).statusCode, 409);
  object = { sizeBytes: 129, contentType: "application/pdf" };
  assert.equal((await handle(event("POST", statusPath))).statusCode, 422);
  object = { sizeBytes: 128, contentType: "application/pdf" };
  assert.equal((await handle(event("POST", statusPath))).statusCode, 200);
  assert.equal(upload.status, "ready");
  assert.equal((await handle(event("POST", statusPath))).statusCode, 200);
  assert.equal(storageReads, 3);
  const preview = `/uploads/${documentId}/preview`;
  assert.equal(
    (await handle(event("GET", preview, undefined, bob))).statusCode,
    404,
  );
  const owned = await handle(event("GET", preview));
  assert.equal(owned.statusCode, 200);
  assert.equal(JSON.parse(owned.body).url, "https://private.example.test/read");
  upload.status = "pending";
  assert.equal((await handle(event("GET", preview))).statusCode, 404);
});

test("a retried dispatch uses the same job and redelivery keeps one fixture result", async () => {
  let job;
  let deliveries = 0;
  let completions = 0;
  const jobs = {
    create: async (owner, request) => {
      assert.equal(owner, alice);
      assert.deepEqual(request, { documentId, idempotencyKey: documentId });
      job ??= { id: jobId, documentId, status: "pending_dispatch" };
      return { kind: "found", job: { ...job } };
    },
    markQueued: async () => {
      if (job.status === "pending_dispatch") job.status = "queued";
    },
    find: async (owner, id) => (owner === alice && id === jobId ? job : null),
    claim: async (id) => {
      if (id !== jobId || !["queued", "pending_dispatch"].includes(job.status))
        return false;
      job.status = "processing";
      return true;
    },
    finish: async (id, _lease, result) => {
      assert.equal(id, jobId);
      completions++;
      Object.assign(job, { status: "complete", result });
    },
  };
  const handle =
    api.createApiHandler?.({
      authenticate: async (token) => token,
      ingestionUserId: alice,
      jobs,
      dispatch: async () => {
        if (++deliveries === 1) throw new Error("Queue unavailable");
      },
    }) ?? api.handler;
  const request = event("POST", "/ingestion-jobs", {
    documentId,
    idempotencyKey: documentId,
  });
  assert.equal((await handle(request)).statusCode, 503);
  const accepted = await handle(request);
  assert.equal(accepted.statusCode, 202);
  assert.equal(JSON.parse(accepted.body).jobId, jobId);

  const worker = ingestion.createIngestionHandler?.(jobs) ?? ingestion.handler;
  const queueEvent = { Records: [{ messageId: "message-1", body: jobId }] };
  assert.deepEqual(await worker(queueEvent), { batchItemFailures: [] });
  assert.deepEqual(await worker(queueEvent), { batchItemFailures: [] });
  assert.equal(completions, 1);
  const result = await handle(event("GET", `/ingestion-jobs/${jobId}`));
  assert.equal(JSON.parse(result.body).status, "complete");
  assert.equal(JSON.parse(result.body).result.kind, "fixture");
});

test("only the configured signed-in account can start ingestion", async () => {
  for (const ingestionUserId of [alice, undefined]) {
    let writes = 0;
    const handle = api.createApiHandler({
      authenticate: async () => bob,
      ingestionUserId,
      jobs: {
        create: async () => {
          writes++;
        },
      },
      dispatch: async () => {
        writes++;
      },
    });
    for (const operation of [undefined, "add_source"]) {
      const response = await handle(
        event(
          "POST",
          "/ingestion-jobs",
          {
            documentId,
            idempotencyKey: documentId,
            operation,
          },
          bob,
        ),
      );
      assert.equal(response.statusCode, 403);
      assert.equal(writes, 0);
    }
  }
});
