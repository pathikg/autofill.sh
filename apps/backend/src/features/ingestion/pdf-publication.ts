import { randomUUID } from "node:crypto";
import type { IngestionProgress } from "@autofill-sh/contracts";
import type { Pool } from "pg";
import { getDocumentProxy } from "unpdf";
import type { PiInput } from "../../adapters/pi-contract.ts";

class InvalidSource extends Error {}
export async function pdfPages(bytes: Uint8Array) {
  const doc = await getDocumentProxy(Uint8Array.from(bytes));
  try {
    if (doc.numPages > 100)
      throw new InvalidSource("This PDF exceeds the 100-page limit.");
    const pages = [];
    let characters = 0;
    for (let number = 1; number <= doc.numPages; number++) {
      const page = await doc.getPage(number);
      const content = await page.getTextContent();
      const text = content.items
        .map((item) => ("str" in item ? item.str : ""))
        .join(" ")
        .trim();
      characters += text.length;
      if (characters > 80000)
        throw new InvalidSource("This PDF exceeds the text limit.");
      if (text) pages.push({ number, text });
    }
    if (!pages.length)
      throw new InvalidSource("This PDF has no selectable text.");
    return pages;
  } finally {
    await doc.loadingTask.destroy();
  }
}

export function createPdfPublisher(
  db: Pool,
  objects: {
    read(key: string): Promise<Uint8Array>;
    putProfileNotes(key: string, markdown: string): Promise<void>;
  },
  propose: (
    input: PiInput,
    onLabel: (label: string) => Promise<void>,
  ) => Promise<string>,
) {
  return async (jobId: string, lease: string): Promise<boolean> => {
    const { rows } = await db.query<{
      operation: string;
      user_id: string;
      document_id: string;
      file_name: string;
      object_key: string;
      parent: string | null;
      notes: string;
      version: number;
    }>(
      `select j.operation,j.user_id,j.document_id,d.file_name,d.object_key,r.id as parent,r.object_key as notes,r.version
 from autofill.ingestion_jobs j join autofill.documents d on (d.user_id,d.id)=(j.user_id,j.document_id)
 left join autofill.profiles p on p.user_id=j.user_id
 left join autofill.profile_revisions r on (r.user_id,r.id)=(p.user_id,p.current_revision_id)
 where j.id=$1 and j.lease_id=$2 and j.status='processing'`,
      [jobId, lease],
    );
    const source = rows[0];
    if (!source) throw new Error("Lost ingestion lease");
    if (source.operation === "legacy_sample") return false;
    async function report(stage: IngestionProgress["stage"], label: string) {
      const updated = await db.query(
        "update autofill.ingestion_jobs set progress=$3 where id=$1 and status='processing' and lease_id=$2 and least(lease_until,deadline_at)>clock_timestamp()",
        [jobId, lease, { stage, label }],
      );
      if (!updated.rowCount) throw new Error("Lost ingestion lease");
    }
    try {
      if (!source.parent)
        throw new InvalidSource(
          "Publish the initial profile before ingesting a PDF.",
        );
      await report("loading", "Opening the PDF and profile notes");
      const [prior, pdf] = await Promise.all([
        objects.read(source.notes),
        objects.read(source.object_key),
      ]);
      const currentMarkdown = new TextDecoder().decode(prior);
      if (currentMarkdown.length > 80000)
        throw new InvalidSource(
          "The profile exceeds the ingestion text limit.",
        );
      await report("extracting", "Reading PDF pages");
      const pages = await pdfPages(pdf);
      await report("analyzing", "Finding cited details");
      const bundledExample =
        pages.length === 1 &&
        pages[0]?.text.replace(/\s+/g, " ").trim() ===
          "autofill.sh synthetic upload Sample name: Sam Example";
      const additions = bundledExample
        ? "NO_USEFUL_FACTS"
        : (
            await propose(
              {
                baseRevisionId: source.parent,
                currentMarkdown,
                change: {
                  kind: "add_source",
                  source: {
                    kind: "pdf",
                    sourceId: source.document_id,
                    fileName: source.file_name,
                    pages,
                  },
                },
              },
              (label) => report("analyzing", label),
            )
          ).trim();
      if (additions === "NO_USEFUL_FACTS") {
        const finished = await db.query(
          `update autofill.ingestion_jobs set status='complete',lease_id=null,lease_until=null,result=$3
           where id=$1 and lease_id=$2 and status='processing' and least(deadline_at,lease_until)>clock_timestamp()
           and exists(select 1 from autofill.profiles where user_id=$4 and current_revision_id=$5)`,
          [jobId, lease, { kind: "no_change" }, source.user_id, source.parent],
        );
        if (!finished.rowCount)
          throw new Error("Profile or ingestion lease changed");
        return true;
      }
      const citations = new Set(
        pages.map((page) => `[${source.document_id}, p. ${page.number}]`),
      );
      const bullets = additions
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean);
      if (
        !additions ||
        additions.length > 24000 ||
        !bullets.every(
          (line, index) =>
            (/^## [A-Za-z][A-Za-z &-]{0,59}$/.test(line) &&
              bullets[index + 1]?.startsWith("- ")) ||
            (line.startsWith("- ") &&
              citations.has(line.slice(line.lastIndexOf("[")))),
        )
      )
        throw new Error("Missing page evidence in Pi response");
      const id = randomUUID(),
        version = source.version + 1,
        key = `${source.user_id}/profile-revisions/${id}/user.md`;
      await report("publishing", "Saving cited notes");
      await objects.putProfileNotes(
        key,
        `${currentMarkdown.trimEnd()}\n\n${additions}\n`,
      );
      const tx = await db.connect();
      try {
        await tx.query("begin");
        const owned = await tx.query(
          "select id from autofill.ingestion_jobs where id=$1 and lease_id=$2 for update",
          [jobId, lease],
        );
        if (!owned.rowCount) throw new Error("Lost ingestion lease");
        await tx.query(
          "insert into autofill.profile_revisions(id,user_id,version,parent_revision_id,object_key,producing_job_id) values($1,$2,$3,$4,$5,$6)",
          [id, source.user_id, version, source.parent, key, jobId],
        );
        const advanced = await tx.query(
          "update autofill.profiles set current_revision_id=$1 where user_id=$2 and current_revision_id=$3",
          [id, source.user_id, source.parent],
        );
        if (!advanced.rowCount)
          throw new Error("Profile changed during ingestion");
        const finished = await tx.query(
          "update autofill.ingestion_jobs set status='complete',lease_id=null,lease_until=null,result=$3 where id=$1 and lease_id=$2 and least(deadline_at,lease_until)>clock_timestamp()",
          [jobId, lease, { kind: "profile_revision", revisionId: id, version }],
        );
        if (!finished.rowCount) throw new Error("Expired ingestion lease");
        await tx.query("commit");
      } catch (error) {
        await tx.query("rollback");
        throw error;
      } finally {
        tx.release();
      }
    } catch (error) {
      const failure = error instanceof InvalidSource ? error.message : null;
      await db.query(
        "update autofill.ingestion_jobs set status=case when $3::text is null then 'queued' else 'failed' end,failure=$3,lease_id=null,lease_until=null where id=$1 and lease_id=$2",
        [jobId, lease, failure],
      );
      if (!failure) throw error;
    }
    return true;
  };
}
