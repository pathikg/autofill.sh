import {
  InvokeWithResponseStreamCommand,
  LambdaClient,
} from "@aws-sdk/client-lambda";
import type { PiEvent, PiInput } from "./pi-contract.ts";

export function createPiClient(functionName: string) {
  const lambda = new LambdaClient({ maxAttempts: 1 });
  return async (input: PiInput, onLabel: (label: string) => Promise<void>) => {
    const response = await lambda.send(
      new InvokeWithResponseStreamCommand({
        FunctionName: functionName,
        Payload: Buffer.from(JSON.stringify(input)),
      }),
      { abortSignal: AbortSignal.timeout(60000) },
    );
    if (!response.EventStream) throw new Error("No Pi response");
    const decoder = new TextDecoder();
    let buffer = "",
      markdown: string | undefined,
      complete = false;
    for await (const event of response.EventStream) {
      if (event.InvokeComplete) {
        if (event.InvokeComplete.ErrorCode)
          throw new Error("Pi invocation failed");
        complete = true;
      }
      if (!event.PayloadChunk?.Payload) continue;
      buffer += decoder.decode(event.PayloadChunk.Payload, { stream: true });
      if (buffer.length > 200000) throw new Error("Oversized Pi response");
      let boundary = buffer.indexOf("\n");
      while (boundary >= 0) {
        const frame: PiEvent = JSON.parse(buffer.slice(0, boundary));
        buffer = buffer.slice(boundary + 1);
        if (
          frame.kind === "label" &&
          typeof frame.label === "string" &&
          frame.label.length > 0 &&
          frame.label.length <= 80 &&
          markdown === undefined
        )
          await onLabel(frame.label);
        else if (
          frame.kind === "proposal" &&
          frame.baseRevisionId === input.baseRevisionId &&
          typeof frame.markdown === "string" &&
          markdown === undefined
        )
          markdown = frame.markdown;
        else throw new Error("Invalid Pi response");
        boundary = buffer.indexOf("\n");
      }
    }
    if (!complete || buffer || decoder.decode() || !markdown)
      throw new Error("Incomplete Pi proposal");
    return markdown;
  };
}
