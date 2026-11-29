export interface PiInput {
  baseRevisionId: string;
  currentMarkdown: string;
  change: {
    kind: "add_source";
    source: {
      kind: "pdf";
      sourceId: string;
      fileName: string;
      pages: { number: number; text: string }[];
    };
  };
}

export type PiEvent =
  | { kind: "label"; label: string }
  | { kind: "proposal"; baseRevisionId: string; markdown: string };
