import { randomUUID } from "node:crypto";
import {
  documentContentTypes,
  ingestionRequest,
  onboardingProfile,
  onboardingSaveRequest,
  uploadRequest,
} from "@autofill-sh/contracts";
import { SendMessageCommand, SQSClient } from "@aws-sdk/client-sqs";
import type { APIGatewayProxyEventV2 } from "aws-lambda";
import { createDatabase, requireEnv } from "../adapters/database.ts";
import { createObjectStorage } from "../adapters/objects.ts";
import { createAuthenticator } from "../adapters/supabase-identity.ts";
import {
  createDocumentStore,
  type UploadRecord,
} from "../features/documents/document-store.ts";
import { createJobStore } from "../features/ingestion/job-store.ts";
import { createOnboardingPublisher } from "../features/profiles/onboarding-publication.ts";
import { createProfileStore } from "../features/profiles/profile-store.ts";

type ApiEvent = Pick<
  APIGatewayProxyEventV2,
  "rawPath" | "headers" | "body" | "isBase64Encoded"
> & {
  requestContext: { http: { method: string } };
};
const uuidPath = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const completePath = new RegExp(`^/uploads/(${uuidPath})/complete$`, "i");
const previewPath = new RegExp(`^/uploads/(${uuidPath})/preview$`, "i");
const jobPath = new RegExp(`^/ingestion-jobs/(${uuidPath})$`, "i");

interface ApiDependencies {
  ingestionUserId: string | undefined;
  authenticate: (token: string) => Promise<string | null>;
  createId: () => string;
  documents: ReturnType<typeof createDocumentStore>;
  objects: ReturnType<typeof createObjectStorage>;
  jobs: ReturnType<typeof createJobStore>;
  profiles: ReturnType<typeof createProfileStore>;
  publishOnboarding: ReturnType<typeof createOnboardingPublisher>;
  dispatch: (jobId: string) => Promise<void>;
}

const reply = (statusCode: number, body: object | null) => ({
  statusCode,
  headers: { "content-type": "application/json", "cache-control": "no-store" },
  body: JSON.stringify(body),
});
const problem = (statusCode: number, message: string) =>
  reply(statusCode, { message });

function readBody(event: ApiEvent): unknown {
  if (!event.body || event.body.length > 16_384) return undefined;
  try {
    return JSON.parse(
      event.isBase64Encoded
        ? Buffer.from(event.body, "base64").toString()
        : event.body,
    );
  } catch {
    return undefined;
  }
}

export function createApiHandler(dependencies: ApiDependencies) {
  const {
    authenticate,
    createId,
    documents,
    objects,
    jobs,
    profiles,
    publishOnboarding,
    dispatch,
  } = dependencies;

  return async (event: ApiEvent) => {
    const method = event.requestContext.http.method;
    const path = event.rawPath;
    if (method === "GET" && path === "/health")
      return reply(200, { status: "ok" });
    const token = /^Bearer ([^\s]+)$/i.exec(
      event.headers.authorization ?? "",
    )?.[1];
    if (!token) return problem(401, "Sign in to continue.");

    try {
      const userId = await authenticate(token);
      if (!userId) return problem(401, "Sign in to continue.");

      if (method === "POST" && path === "/uploads") {
        const input = uploadRequest.safeParse(readBody(event));
        if (!input.success)
          return problem(400, "Choose a PDF, DOCX, or text file up to 10 MB.");
        const id = createId();
        const upload: UploadRecord = {
          id,
          objectKey: `${userId}/${id}`,
          fileName: input.data.fileName,
          sizeBytes: input.data.sizeBytes,
          contentType: documentContentTypes[input.data.documentType],
        };
        const uploadUrl = await objects.signPut(upload);
        if (!(await documents.create(userId, upload))) {
          return problem(
            429,
            "You have five uploads waiting. Finish one and try again.",
          );
        }
        return reply(201, {
          documentId: id,
          uploadUrl,
          headers: { "content-type": upload.contentType, "if-none-match": "*" },
        });
      }

      const previewId = previewPath.exec(path)?.[1];
      if (method === "GET" && previewId) {
        const upload = await documents.find(userId, previewId);
        if (upload?.status !== "ready")
          return problem(404, "Verified source not found.");
        return reply(200, {
          url: await objects.signRead(upload.objectKey),
          contentType: upload.contentType,
          fileName: upload.fileName,
        });
      }

      const uploadId = completePath.exec(path)?.[1];
      if (method === "POST" && uploadId) {
        const upload = await documents.find(userId, uploadId);
        if (!upload) return problem(404, "Upload not found.");
        if (upload.status === "pending") {
          const object = await objects.head(upload.objectKey);
          if (!object)
            return problem(409, "The file hasn’t reached storage yet.");
          if (
            object.sizeBytes !== upload.sizeBytes ||
            object.contentType !== upload.contentType
          ) {
            return problem(
              422,
              "The uploaded file does not match its expected size or type.",
            );
          }
          await documents.markReady(userId, uploadId);
        }
        return reply(200, { documentId: uploadId, status: "ready" });
      }

      if (method === "POST" && path === "/ingestion-jobs") {
        if (userId !== dependencies.ingestionUserId)
          return problem(
            403,
            "Document processing is restricted during development.",
          );
        const input = ingestionRequest.safeParse(readBody(event));
        if (!input.success)
          return problem(400, "Provide a document and request ID.");
        const created = await jobs.create(userId, input.data);
        if (created.kind === "not-ready")
          return problem(404, "Verified upload not found.");
        if (created.kind === "conflict")
          return problem(
            409,
            "That request ID already belongs to another upload.",
          );
        if (created.job.status === "pending_dispatch") {
          try {
            await dispatch(created.job.id);
          } catch {
            return problem(
              503,
              "The queue is temporarily unavailable. Try again.",
            );
          }
          await jobs.markQueued(created.job.id);
        }
        return reply(202, { jobId: created.job.id });
      }

      const jobId = jobPath.exec(path)?.[1];
      if (method === "GET" && jobId) {
        const job = await jobs.find(userId, jobId);
        return job ? reply(200, job) : problem(404, "Job not found.");
      }

      if (method === "GET" && path === "/profile/notes") {
        const revision = await profiles.currentRevision(userId);
        if (!revision) return reply(200, null);
        const bytes = await objects.read(revision.object_key);
        return reply(200, {
          version: revision.version,
          markdown: new TextDecoder().decode(bytes),
        });
      }
      if (method === "GET" && path === "/workspace") {
        await jobs.expireOwned(userId);
        const [profile, uploads] = await Promise.all([
          profiles.find(userId),
          documents.list(userId),
        ]);
        return reply(200, { profile, uploads });
      }
      if (method === "PUT" && path === "/profile") {
        const profile = onboardingProfile.safeParse(readBody(event));
        if (!profile.success)
          return problem(400, "Check your profile details and try again.");
        await profiles.save(userId, profile.data);
        return reply(200, profile.data);
      }
      if (method === "PUT" && path === "/profile/onboarding") {
        const input = onboardingSaveRequest.safeParse(readBody(event));
        if (!input.success)
          return problem(400, "Check your profile details and try again.");
        const outcome = await publishOnboarding(userId, input.data);
        switch (outcome.kind) {
          case "published":
            return reply(200, {
              profile: outcome.basics,
              revisionId: outcome.revisionId,
              version: 1,
            });
          case "conflict":
            return problem(
              409,
              "This onboarding request conflicts with a saved profile. Reopen the workspace to see your saved details.",
            );
          case "expired":
            return problem(
              410,
              "This save expired. Reopen the workspace to start a new save.",
            );
          case "retry":
            return problem(
              503,
              "The profile could not be published yet. Try saving again.",
            );
        }
      }
      return problem(404, "This API route doesn’t exist.");
    } catch {
      return problem(500, "We couldn’t complete the request. Try again.");
    }
  };
}

let configuredHandler: ReturnType<typeof createApiHandler> | undefined;

export async function handler(event: ApiEvent) {
  if (
    event.rawPath === "/health" &&
    event.requestContext.http.method === "GET"
  ) {
    return reply(200, { status: "ok" });
  }
  configuredHandler ??= configureApi();
  return configuredHandler(event);
}

function configureApi() {
  const database = createDatabase(requireEnv("DATABASE_URL"));
  const queueUrl = requireEnv("INGESTION_QUEUE_URL");
  const sqs = new SQSClient({});
  const objects = createObjectStorage({
    endpoint: requireEnv("R2_ENDPOINT"),
    bucket: requireEnv("R2_BUCKET"),
    accessKeyId: requireEnv("R2_ACCESS_KEY_ID"),
    secretAccessKey: requireEnv("R2_SECRET_ACCESS_KEY"),
  });
  return createApiHandler({
    ingestionUserId: process.env.INGESTION_USER_ID,
    authenticate: createAuthenticator(requireEnv("SUPABASE_URL")),
    createId: randomUUID,
    documents: createDocumentStore(database),
    objects,
    jobs: createJobStore(database),
    profiles: createProfileStore(database),
    publishOnboarding: createOnboardingPublisher(
      database,
      objects.putProfileNotes,
    ),
    async dispatch(jobId) {
      await sqs.send(
        new SendMessageCommand({ QueueUrl: queueUrl, MessageBody: jobId }),
        {
          abortSignal: AbortSignal.timeout(5_000),
        },
      );
    },
  });
}
