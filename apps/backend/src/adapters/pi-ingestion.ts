import { readFileSync } from "node:fs";
import { Agent } from "@earendil-works/pi-agent-core";
import { getModel } from "@earendil-works/pi-ai";
import type { PiInput } from "../features/ingestion/pdf-publication.ts";
import { requireEnv } from "./database.ts";

const ingestionSkill = readFileSync(
  new URL("./add-pdf-source/SKILL.md", import.meta.url),
  "utf8",
);

export async function proposePdfNotes(input: PiInput) {
  const agent = new Agent({
    initialState: {
      model: getModel("openai", "gpt-4.1-mini"),
      systemPrompt: ingestionSkill,
      tools: [],
      thinkingLevel: "off",
    },
    getApiKey: () => requireEnv("PI_MODEL_API_KEY"),
  });
  const timer = setTimeout(() => agent.abort(), 45000);
  try {
    await agent.prompt(JSON.stringify(input));
    const message = agent.state.messages.at(-1);
    if (message?.role !== "assistant" || message.stopReason !== "stop")
      throw new Error("Pi did not complete the profile update");
    return message.content
      .flatMap((part) => (part.type === "text" ? [part.text] : []))
      .join("\n");
  } finally {
    clearTimeout(timer);
  }
}
