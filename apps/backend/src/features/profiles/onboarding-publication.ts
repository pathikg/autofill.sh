import { randomUUID } from "node:crypto";
import type {
  OnboardingProfile,
  OnboardingSaveRequest,
} from "@autofill-sh/contracts";
import type { Pool, PoolClient } from "pg";

type PublishOutcome =
  | { kind: "published"; basics: OnboardingProfile; revisionId: string }
  | { kind: "conflict" }
  | { kind: "retry" }
  | { kind: "expired" };

const publicationConflict =
  "Onboarding was already published with different details.";

function renderNotes(basics: OnboardingProfile): string {
  const fields = [
    { label: "Full name", value: basics.fullName },
    { label: "Preferred email", value: basics.email },
    { label: "Phone", value: basics.phone },
    ...basics.addresses.map(({ label, value }) => ({
      label: `${label} address`,
      value,
    })),
  ];
  const lines = fields
    .filter(({ value }) => value)
    .map(({ label, value }) => {
      const literal = value
        .replace(/[\r\n]+/g, " ")
        .replace(/[\\`*_[\]<>]/g, "\\$&");
      return `- ${label}: ${literal}`;
    });
  return ["# Profile notes", "", ...lines, ""].join("\n");
}

async function matchInitialRevision(
  database: Pool | PoolClient,
  userId: string,
  basics: OnboardingProfile,
) {
  const { rows } = await database.query<{ id: string; matches: boolean }>(
    `select r.id, (j.onboarding_input = $2::jsonb) is true as matches
     from autofill.profile_revisions r
     join autofill.ingestion_jobs j on j.user_id = r.user_id and j.id = r.producing_job_id
     where r.user_id = $1 and r.version = 1`,
    [userId, basics],
  );
  return rows[0];
}

export function createOnboardingPublisher(
  database: Pool,
  putProfileNotes: (objectKey: string, markdown: string) => Promise<void>,
) {
  return async (
    userId: string,
    input: OnboardingSaveRequest,
  ): Promise<PublishOutcome> => {
    const { idempotencyKey } = input;
    const basics = {
      ...input.basics,
      addresses: [...input.basics.addresses].sort((left, right) =>
        left.label.localeCompare(right.label),
      ),
    };
    const published = (revisionId: string): PublishOutcome => ({
      kind: "published",
      basics,
      revisionId,
    });
    await database.query(
      `insert into autofill.ingestion_jobs (id, user_id, idempotency_key, operation, onboarding_input)
       select $1, $2, $3, 'publish_onboarding', $4
       where not exists (
         select 1 from autofill.profiles where user_id = $2 and current_revision_id is not null
       )
       on conflict (user_id, idempotency_key) do nothing`,
      [randomUUID(), userId, idempotencyKey, basics],
    );
    const { rows } = await database.query<{
      id: string;
      status: string;
      matches: boolean;
      expired: boolean;
      failure: string | null;
      revision_id: string | null;
    }>(
      `select id, status, failure, result->>'revisionId' as revision_id,
              (operation = 'publish_onboarding' and onboarding_input = $3::jsonb) is true as matches,
              deadline_at <= clock_timestamp() as expired
       from autofill.ingestion_jobs where user_id = $1 and idempotency_key = $2`,
      [userId, idempotencyKey, basics],
    );
    const job = rows[0];
    if (!job) {
      const existing = await matchInitialRevision(database, userId, basics);
      return existing?.matches ? published(existing.id) : { kind: "conflict" };
    }
    if (!job.matches) return { kind: "conflict" };
    if (job.status === "complete" && job.revision_id)
      return published(job.revision_id);
    if (job.failure === publicationConflict) return { kind: "conflict" };
    if (job.status === "failed" || job.expired) return { kind: "expired" };

    const lease = randomUUID();
    const claim = await database.query(
      `update autofill.ingestion_jobs
       set status = 'processing', lease_id = $2, lease_until = clock_timestamp() + interval '30 seconds'
       where id = $1 and deadline_at > clock_timestamp()
         and (status = 'pending_dispatch' or (status = 'processing' and lease_until <= clock_timestamp()))`,
      [job.id, lease],
    );
    if (claim.rowCount !== 1) return { kind: "retry" };

    const release = () =>
      database.query(
        `update autofill.ingestion_jobs set status = 'pending_dispatch', lease_id = null, lease_until = null
         where id = $1 and status = 'processing' and lease_id = $2`,
        [job.id, lease],
      );

    const revisionId = randomUUID();
    const objectKey = `${userId}/profile-revisions/${revisionId}/user.md`;
    try {
      await putProfileNotes(objectKey, renderNotes(basics));
      const client = await database.connect();
      try {
        await client.query("begin");
        await client.query(
          "select id from autofill.ingestion_jobs where id = $1 for update",
          [job.id],
        );
        await client.query(
          `insert into autofill.profiles (user_id, basics) values ($1, $2)
           on conflict (user_id) do nothing`,
          [userId, basics],
        );
        const profile = await client.query<{
          current_revision_id: string | null;
        }>(
          "select current_revision_id from autofill.profiles where user_id = $1 for update",
          [userId],
        );
        const currentRevision = profile.rows[0]?.current_revision_id;
        const existing = currentRevision
          ? await matchInitialRevision(client, userId, basics)
          : undefined;
        const conflict = Boolean(currentRevision && !existing?.matches);
        const completion = await client.query(
          `update autofill.ingestion_jobs
           set status = $3, result = $4, failure = $5, lease_id = null, lease_until = null
           where id = $1 and status = 'processing' and lease_id = $2
             and lease_until > clock_timestamp() and deadline_at > clock_timestamp()`,
          [
            job.id,
            lease,
            conflict ? "failed" : "complete",
            conflict
              ? null
              : {
                  kind: "profile_revision",
                  revisionId: existing?.id ?? revisionId,
                },
            conflict ? publicationConflict : null,
          ],
        );
        if (completion.rowCount !== 1) {
          await client.query("rollback");
          return { kind: "retry" };
        }
        if (!currentRevision) {
          await client.query(
            `insert into autofill.profile_revisions (id, user_id, version, object_key, producing_job_id)
             values ($1, $2, 1, $3, $4)`,
            [revisionId, userId, objectKey, job.id],
          );
          await client.query(
            "update autofill.profiles set basics = $2, current_revision_id = $3 where user_id = $1",
            [userId, basics, revisionId],
          );
        }
        await client.query("commit");
        return conflict
          ? { kind: "conflict" }
          : published(existing?.id ?? revisionId);
      } catch (error) {
        await client.query("rollback");
        throw error;
      } finally {
        client.release();
      }
    } catch {
      await release();
      return { kind: "retry" };
    }
  };
}
