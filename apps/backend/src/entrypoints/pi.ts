import type { PiEvent, PiInput } from "../adapters/pi-contract.ts";
import { proposePdfNotes, spinnerLabel } from "../adapters/pi-ingestion.ts";

export const handler = awslambda.streamifyResponse<PiInput>(
  async (input, stream) => {
    const send = (event: PiEvent) => stream.write(`${JSON.stringify(event)}\n`);
    const controller = new AbortController();
    let finished = false;
    const label = spinnerLabel(input, controller.signal).then((value) => {
      if (!finished && value) send({ kind: "label", label: value });
    });
    try {
      const markdown = await proposePdfNotes(input);
      finished = true;
      send({
        kind: "proposal",
        baseRevisionId: input.baseRevisionId,
        markdown,
      });
    } finally {
      finished = true;
      controller.abort();
      await label;
      stream.end();
    }
  },
);
