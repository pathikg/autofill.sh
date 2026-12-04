import {
  ingestionAccepted,
  ingestionRequest,
  type OnboardingProfile,
  type OnboardingSaveRequest,
  onboardingProfile,
  onboardingPublished,
  onboardingSaveRequest,
  publishedNotes,
  sourcePreview,
  type UploadRequest,
  uploadRequest,
  uploadTicket,
  uploadVerified,
  workspace,
} from "@autofill-sh/contracts";
import { v5 as uuidV5 } from "uuid";
import { browser } from "wxt/browser";

export function getWorkspaceRoute(message: unknown) {
  if (message === "workspace:notes")
    return { method: "GET", path: "/profile/notes" };
  if (message === "workspace:list")
    return { method: "GET", path: "/workspace" };
  if (
    typeof message !== "object" ||
    !message ||
    !("kind" in message) ||
    !("body" in message)
  )
    return null;
  switch (message.kind) {
    case "workspace:save-onboarding": {
      const result = onboardingSaveRequest.safeParse(message.body);
      return result.success
        ? { method: "PUT", path: "/profile/onboarding", body: result.data }
        : null;
    }
    case "workspace:save-profile": {
      const result = onboardingProfile.safeParse(message.body);
      return result.success
        ? { method: "PUT", path: "/profile", body: result.data }
        : null;
    }
    case "workspace:open-upload": {
      const result = uploadRequest.safeParse(message.body);
      return result.success
        ? { method: "POST", path: "/uploads", body: result.data }
        : null;
    }
    case "workspace:preview": {
      const result = ingestionRequest.shape.documentId.safeParse(message.body);
      return result.success
        ? { method: "GET", path: `/uploads/${result.data}/preview` }
        : null;
    }
    case "workspace:verify-upload": {
      const result = ingestionRequest.shape.documentId.safeParse(message.body);
      return result.success
        ? { method: "POST", path: `/uploads/${result.data}/complete` }
        : null;
    }
    case "workspace:queue-upload": {
      const result = ingestionRequest.safeParse(message.body);
      return result.success
        ? { method: "POST", path: "/ingestion-jobs", body: result.data }
        : null;
    }
    default:
      return null;
  }
}

export type WorkspaceRoute = NonNullable<ReturnType<typeof getWorkspaceRoute>>;

export async function requestWorkspaceApi(
  apiOrigin: URL,
  route: WorkspaceRoute,
  token: string,
) {
  const response = await fetch(new URL(route.path, apiOrigin), {
    method: route.method,
    headers: {
      authorization: `Bearer ${token}`,
      "content-type": "application/json",
    },
    body: "body" in route ? JSON.stringify(route.body) : undefined,
    redirect: "error",
    credentials: "omit",
    signal: AbortSignal.timeout(15_000),
  });
  const data: unknown = await response.json();
  return response.ok
    ? { ok: true, data }
    : {
        ok: false,
        message:
          readMessage(data) ??
          "The upload service couldn’t complete the request.",
      };
}

function readMessage(value: unknown): string | undefined {
  if (
    typeof value === "object" &&
    value &&
    "message" in value &&
    typeof value.message === "string"
  ) {
    return value.message;
  }
}

async function send(message: unknown): Promise<unknown> {
  const response: unknown = await browser.runtime.sendMessage(message);
  if (
    typeof response === "object" &&
    response &&
    "ok" in response &&
    response.ok === true &&
    "data" in response
  ) {
    return response.data;
  }
  throw new Error(
    readMessage(response) ?? "Couldn’t reach autofill.sh. Try again.",
  );
}

export const workspaceApi = {
  async notes() {
    return publishedNotes.parse(await send("workspace:notes"));
  },
  async list() {
    return workspace.parse(await send("workspace:list"));
  },
  async saveProfile(body: OnboardingProfile) {
    return onboardingProfile.parse(
      await send({ kind: "workspace:save-profile", body }),
    );
  },
  async saveOnboarding(body: OnboardingSaveRequest) {
    return onboardingPublished.parse(
      await send({ kind: "workspace:save-onboarding", body }),
    );
  },
  async openUpload(body: UploadRequest) {
    return uploadTicket.parse(
      await send({ kind: "workspace:open-upload", body }),
    );
  },
  async preview(id: string) {
    return sourcePreview.parse(
      await send({ kind: "workspace:preview", body: id }),
    );
  },
  async verifyUpload(documentId: string) {
    return uploadVerified.parse(
      await send({ kind: "workspace:verify-upload", body: documentId }),
    );
  },
  async queueUpload(documentId: string, pdf: boolean) {
    return ingestionAccepted.parse(
      await send({
        kind: "workspace:queue-upload",
        body: {
          documentId,
          idempotencyKey: pdf
            ? uuidV5("autofill.sh/add_source", documentId)
            : documentId,
          ...(pdf ? { operation: "add_source" } : {}),
        },
      }),
    );
  },
};
