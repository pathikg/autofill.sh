import { randomUUID } from "node:crypto";
import { type FixtureResult, ingestionAccepted } from "@autofill-sh/contracts";
import type { SQSEvent } from "aws-lambda";
import { createDatabase, requireEnv } from "../adapters/database.ts";
import { createJobStore } from "../features/ingestion/job-store.ts";

const fixture = {
  kind: "fixture",
  field: "Full name",
  value: "Sam Example",
} satisfies FixtureResult;

export function createIngestionHandler(
  jobs: Pick<ReturnType<typeof createJobStore>, "claim" | "finish">,
) {
  return async (event: SQSEvent) => {
    const batchItemFailures: { itemIdentifier: string }[] = [];
    for (const record of event.Records) {
      const message = ingestionAccepted.safeParse({ jobId: record.body });
      if (!message.success) continue;
      const { jobId } = message.data;
      const lease = randomUUID();
      try {
        if (await jobs.claim(jobId, lease))
          await jobs.finish(jobId, lease, fixture);
      } catch {
        batchItemFailures.push({ itemIdentifier: record.messageId });
      }
    }
    return { batchItemFailures };
  };
}
let runIngestion: ReturnType<typeof createIngestionHandler> | undefined;

export async function handler(event: SQSEvent) {
  runIngestion ??= createIngestionHandler(
    createJobStore(createDatabase(requireEnv("DATABASE_URL"))),
  );
  return runIngestion(event);
}
