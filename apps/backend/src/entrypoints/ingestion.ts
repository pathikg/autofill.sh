import { randomUUID } from "node:crypto";
import { type FixtureResult, ingestionAccepted } from "@autofill-sh/contracts";
import type { SQSEvent } from "aws-lambda";
import { createDatabase, requireEnv } from "../adapters/database.ts";
import { createObjectStorage } from "../adapters/objects.ts";
import { createPiClient } from "../adapters/pi-client.ts";
import { createJobStore } from "../features/ingestion/job-store.ts";
import { createPdfPublisher } from "../features/ingestion/pdf-publication.ts";

const fixture = {
  kind: "fixture",
  field: "Full name",
  value: "Sam Example",
} satisfies FixtureResult;

export function createIngestionHandler(
  jobs: Pick<ReturnType<typeof createJobStore>, "claim" | "finish">,
  publish?: ReturnType<typeof createPdfPublisher>,
) {
  return async (event: SQSEvent) => {
    const batchItemFailures: { itemIdentifier: string }[] = [];
    for (const record of event.Records) {
      const message = ingestionAccepted.safeParse({ jobId: record.body });
      if (!message.success) continue;
      const { jobId } = message.data;
      const lease = randomUUID();
      try {
        if (
          (await jobs.claim(jobId, lease)) &&
          !(await publish?.(jobId, lease))
        )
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
  if (!runIngestion) {
    const db = createDatabase(requireEnv("DATABASE_URL"));
    const objects = createObjectStorage({
      endpoint: requireEnv("R2_ENDPOINT"),
      bucket: requireEnv("R2_BUCKET"),
      accessKeyId: requireEnv("R2_ACCESS_KEY_ID"),
      secretAccessKey: requireEnv("R2_SECRET_ACCESS_KEY"),
    });
    runIngestion = createIngestionHandler(
      createJobStore(db),
      createPdfPublisher(
        db,
        objects,
        createPiClient(requireEnv("PI_FUNCTION_NAME")),
      ),
    );
  }
  return runIngestion(event);
}
