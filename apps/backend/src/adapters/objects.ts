import {
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
  S3ServiceException,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import type { UploadRecord } from "../features/documents/document-store.ts";

export function createObjectStorage(config: {
  endpoint: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
}) {
  const client = new S3Client({
    endpoint: config.endpoint,
    region: "auto",
    forcePathStyle: true,
    requestChecksumCalculation: "WHEN_REQUIRED",
    credentials: {
      accessKeyId: config.accessKeyId,
      secretAccessKey: config.secretAccessKey,
    },
  });
  return {
    async read(objectKey: string): Promise<Uint8Array> {
      const result = await client.send(
        new GetObjectCommand({ Bucket: config.bucket, Key: objectKey }),
        { abortSignal: AbortSignal.timeout(8000) },
      );
      if (!result.Body) throw new Error("Missing object body");
      return result.Body.transformToByteArray();
    },
    async putProfileNotes(objectKey: string, markdown: string): Promise<void> {
      await client.send(
        new PutObjectCommand({
          Bucket: config.bucket,
          Key: objectKey,
          Body: markdown,
          ContentType: "text/markdown; charset=utf-8",
          CacheControl: "no-store",
          IfNoneMatch: "*",
        }),
        { abortSignal: AbortSignal.timeout(5_000) },
      );
    },
    signRead(objectKey: string) {
      return getSignedUrl(
        client,
        new GetObjectCommand({ Bucket: config.bucket, Key: objectKey }),
        { expiresIn: 120 },
      );
    },
    signPut(upload: UploadRecord): Promise<string> {
      return getSignedUrl(
        client,
        new PutObjectCommand({
          Bucket: config.bucket,
          Key: upload.objectKey,
          ContentType: upload.contentType,
          ContentLength: upload.sizeBytes,
          IfNoneMatch: "*",
        }),
        {
          expiresIn: 300,
          signableHeaders: new Set([
            "content-type",
            "content-length",
            "if-none-match",
          ]),
        },
      );
    },
    async head(
      objectKey: string,
    ): Promise<{ sizeBytes: number; contentType: string } | undefined> {
      try {
        const object = await client.send(
          new HeadObjectCommand({ Bucket: config.bucket, Key: objectKey }),
          { abortSignal: AbortSignal.timeout(5_000) },
        );
        return {
          contentType: object.ContentType ?? "",
          sizeBytes: object.ContentLength ?? -1,
        };
      } catch (error) {
        if (
          error instanceof S3ServiceException &&
          error.$metadata.httpStatusCode === 404
        ) {
          return undefined;
        }
        throw error;
      }
    },
  };
}
