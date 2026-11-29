import type { Workspace } from "@autofill-sh/contracts";
import type { Pool } from "pg";
import { type JobRow, toJob } from "../ingestion/job-store.ts";

export interface UploadRecord {
  id: string;
  objectKey: string;
  fileName: string;
  sizeBytes: number;
  contentType: string;
}

export function createDocumentStore(database: Pool) {
  return {
    async create(userId: string, upload: UploadRecord): Promise<boolean> {
      const connection = await database.connect();
      try {
        await connection.query("begin");
        await connection.query(
          "select pg_advisory_xact_lock(hashtextextended($1, 0))",
          [userId],
        );
        const result = await connection.query(
          `insert into autofill.documents
             (id, user_id, object_key, file_name, size_bytes, content_type)
           select $1, $2, $3, $4, $5, $6
           where (select count(*) from autofill.documents
                  where user_id = $2 and status = 'pending'
                    and created_at > now() - interval '10 minutes') < 5`,
          [
            upload.id,
            userId,
            upload.objectKey,
            upload.fileName,
            upload.sizeBytes,
            upload.contentType,
          ],
        );
        await connection.query("commit");
        return result.rowCount === 1;
      } catch (error) {
        await connection.query("rollback").catch(() => undefined);
        throw error;
      } finally {
        connection.release();
      }
    },
    async find(userId: string, documentId: string) {
      const { rows } = await database.query<
        UploadRecord & { status: "pending" | "ready" }
      >(
        `select id, object_key as "objectKey", file_name as "fileName",
                size_bytes as "sizeBytes", content_type as "contentType", status
         from autofill.documents where user_id = $1 and id = $2`,
        [userId, documentId],
      );
      return rows[0] ?? null;
    },
    async markReady(userId: string, documentId: string): Promise<void> {
      await database.query(
        "update autofill.documents set status = 'ready' where user_id = $1 and id = $2 and status = 'pending'",
        [userId, documentId],
      );
    },
    async list(userId: string): Promise<Workspace["uploads"]> {
      const { rows } = await database.query<{
        id: string;
        fileName: string;
        createdAt: Date;
        status: Workspace["uploads"][number]["status"];
        job: JobRow | null;
      }>(
        `select d.id, d.file_name as "fileName", d.created_at as "createdAt",
                case when d.status = 'pending' and d.created_at <= now() - interval '10 minutes'
                  then 'expired' else d.status end as status,
                row_to_json(job) as job
         from autofill.documents d
         left join lateral (
           select id, document_id as "documentId", created_at as "createdAt", status, result, failure, case when status='processing' then progress end as progress
           from autofill.ingestion_jobs
           where user_id = d.user_id and document_id = d.id
           order by created_at desc, id desc limit 1
         ) job on true
         where d.user_id = $1 order by d.created_at desc, d.id desc limit 30`,
        [userId],
      );
      return rows.map(({ createdAt, job, ...upload }) => ({
        ...upload,
        createdAt: createdAt.toISOString(),
        job: job ? toJob(job) : null,
      }));
    },
  };
}
