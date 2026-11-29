import { randomUUID } from "node:crypto";
import {
  type FixtureResult,
  type IngestionJob,
  type IngestionRequest,
  ingestionJob,
} from "@autofill-sh/contracts";
import type { Pool } from "pg";

export interface JobRow {
  id: string;
  documentId: string;
  createdAt: string | Date;
  status: string;
  result: unknown;
  failure: string | null;
  progress?: unknown;
}

export function toJob(row: JobRow): IngestionJob {
  return ingestionJob.parse({
    ...row,
    createdAt: new Date(row.createdAt).toISOString(),
    progress: row.status === "processing" ? row.progress : undefined,
    message: row.failure,
  });
}

type JobCreation =
  | { kind: "found"; job: IngestionJob }
  | { kind: "not-ready" }
  | { kind: "conflict" };

const expired = `set status = 'failed', failure = 'The job reached its deadline.',
                     lease_id = null, lease_until = null
                 where status in ('pending_dispatch', 'queued', 'processing') and deadline_at <= now()`;
const jobColumns =
  'id, document_id as "documentId", created_at as "createdAt", status, result, failure, progress';

export function createJobStore(database: Pool) {
  return {
    async create(
      userId: string,
      request: IngestionRequest,
    ): Promise<JobCreation> {
      // A separate read sees a competing committed insert after ON CONFLICT waits.
      await database.query(
        `insert into autofill.ingestion_jobs (id, user_id, document_id, idempotency_key, operation)
         select $1, user_id, id, $4, $5 from autofill.documents
         where user_id = $2 and id = $3 and status = 'ready' and ($5 <> 'add_source' or content_type='application/pdf')
         on conflict (user_id, idempotency_key) do nothing`,
        [
          randomUUID(),
          userId,
          request.documentId,
          request.idempotencyKey,
          request.operation ?? "legacy_sample",
        ],
      );
      await database.query(
        `update autofill.ingestion_jobs ${expired} and user_id = $1 and idempotency_key = $2`,
        [userId, request.idempotencyKey],
      );
      const { rows } = await database.query<JobRow & { operation: string }>(
        `select ${jobColumns}, operation from autofill.ingestion_jobs where user_id = $1 and idempotency_key = $2`,
        [userId, request.idempotencyKey],
      );
      const target = rows[0];
      if (!target) return { kind: "not-ready" };
      if (
        target.documentId !== request.documentId ||
        target.operation !== (request.operation ?? "legacy_sample")
      )
        return { kind: "conflict" };
      return { kind: "found", job: toJob(target) };
    },
    async find(userId: string, id: string): Promise<IngestionJob | null> {
      await database.query(
        `update autofill.ingestion_jobs ${expired} and user_id = $1 and id = $2 and document_id is not null`,
        [userId, id],
      );
      const { rows } = await database.query<JobRow>(
        `select ${jobColumns} from autofill.ingestion_jobs where user_id = $1 and id = $2 and document_id is not null`,
        [userId, id],
      );
      return rows[0] ? toJob(rows[0]) : null;
    },
    async expireOwned(userId: string): Promise<void> {
      await database.query(
        `update autofill.ingestion_jobs ${expired} and user_id = $1`,
        [userId],
      );
    },
    async markQueued(id: string): Promise<void> {
      await database.query(
        "update autofill.ingestion_jobs set status = 'queued' where id = $1 and status = 'pending_dispatch'",
        [id],
      );
    },
    async claim(id: string, lease: string): Promise<boolean> {
      await database.query(
        `update autofill.ingestion_jobs ${expired} and id = $1`,
        [id],
      );
      const result = await database.query(
        `update autofill.ingestion_jobs
         set progress=null,status = 'processing', lease_id = $2, lease_until = now() + interval '85 seconds'
         where id = $1 and operation in ('add_source','legacy_sample') and deadline_at > now()
           and (status in ('pending_dispatch', 'queued') or (status = 'processing' and lease_until <= now()))`,
        [id, lease],
      );
      return result.rowCount === 1;
    },
    async finish(
      id: string,
      lease: string,
      result: FixtureResult,
    ): Promise<void> {
      const updated = await database.query(
        `update autofill.ingestion_jobs
           set status = 'complete', result = $3, lease_id = null, lease_until = null
         where id = $1 and status = 'processing' and lease_id = $2
           and lease_until > now() and deadline_at > now()`,
        [id, lease, result],
      );
      if (updated.rowCount === 0) {
        const expiredJob = await database.query(
          `update autofill.ingestion_jobs ${expired} and id = $1`,
          [id],
        );
        if (!expiredJob.rowCount)
          throw new Error("The worker lease ended before completion.");
      }
    },
  };
}
