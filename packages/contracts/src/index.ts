import { z } from "zod";

export type HealthResponse = { status: "ok" };

export const maxUploadBytes = 10 * 1024 * 1024;
export const documentContentTypes = {
  pdf: "application/pdf",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  text: "text/plain",
};

export const uploadRequest = z
  .object({
    fileName: z.string().trim().min(1).max(240),
    documentType: z.enum(["pdf", "docx", "text"]),
    sizeBytes: z.number().int().min(1).max(maxUploadBytes),
  })
  .strict();
export type UploadRequest = z.infer<typeof uploadRequest>;

export const sourcePreview = z.object({
  url: z.url(),
  fileName: z.string(),
  contentType: z.string(),
});

export const uploadTicket = z.object({
  documentId: z.uuid(),
  uploadUrl: z.url(),
  headers: z.object({
    "content-type": z.string(),
    "if-none-match": z.literal("*"),
  }),
});

export const ingestionRequest = z
  .object({
    documentId: z.uuid(),
    operation: z.literal("add_source").optional(),
    idempotencyKey: z.uuid(),
  })
  .strict();
export type IngestionRequest = z.infer<typeof ingestionRequest>;

export const ingestionAccepted = z.object({ jobId: z.uuid() });
export const uploadVerified = z.object({
  documentId: z.uuid(),
  status: z.literal("ready"),
});
export const fixtureResult = z.object({
  kind: z.literal("fixture"),
  field: z.literal("Full name"),
  value: z.string(),
});
export type FixtureResult = z.infer<typeof fixtureResult>;

const ingestionProgress = z.object({
  stage: z.enum(["loading", "extracting", "analyzing", "publishing"]),
  label: z.string().min(1).max(80),
});
export type IngestionProgress = z.infer<typeof ingestionProgress>;
const jobIds = {
  id: z.uuid(),
  documentId: z.uuid(),
  createdAt: z.iso.datetime(),
};
export const ingestionJob = z.discriminatedUnion("status", [
  z.object({
    ...jobIds,
    status: z.enum(["pending_dispatch", "queued", "processing"]),
    progress: ingestionProgress.nullish(),
  }),
  z.object({
    ...jobIds,
    status: z.literal("complete"),
    result: z.discriminatedUnion("kind", [
      fixtureResult,
      z.object({ kind: z.literal("no_change") }),
      z.object({
        kind: z.literal("profile_revision"),
        revisionId: z.uuid(),
        version: z.number().int().positive(),
      }),
    ]),
  }),
  z.object({ ...jobIds, status: z.literal("failed"), message: z.string() }),
]);
export type IngestionJob = z.infer<typeof ingestionJob>;

export const onboardingProfile = z
  .object({
    fullName: z.string().trim().max(180),
    email: z.union([z.literal(""), z.email()]),
    phone: z.string().trim().max(48),
    addresses: z
      .array(
        z
          .object({
            label: z.enum(["Home", "Work"]),
            value: z.string().trim().min(1).max(512),
          })
          .strict(),
      )
      .max(2)
      .refine(
        (items) =>
          new Set(items.map((item) => item.label)).size === items.length,
      ),
  })
  .strict();
export type OnboardingProfile = z.infer<typeof onboardingProfile>;

export const onboardingSaveRequest = z
  .object({
    basics: onboardingProfile,
    idempotencyKey: z.uuid().transform((key) => key.toLowerCase()),
  })
  .strict();
export type OnboardingSaveRequest = z.infer<typeof onboardingSaveRequest>;
export const onboardingPublished = z.object({
  profile: onboardingProfile,
  revisionId: z.uuid(),
  version: z.literal(1),
});

export const publishedNotes = z
  .object({ version: z.number().int().positive(), markdown: z.string() })
  .nullable();

export const workspace = z.object({
  profile: onboardingProfile.nullable(),
  uploads: z.array(
    z.object({
      id: z.uuid(),
      fileName: z.string(),
      createdAt: z.iso.datetime(),
      status: z.enum(["pending", "ready", "expired"]),
      job: ingestionJob.nullable(),
    }),
  ),
});
export type Workspace = z.infer<typeof workspace>;
