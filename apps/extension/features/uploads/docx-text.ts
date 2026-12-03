import { BlobReader, ZipReader } from "@zip.js/zip.js";

// Limit inflated XML independently of the uploaded ZIP size.
const maxXmlBytes = 4 * 1024 * 1024;
export async function docxText(blob: Blob) {
  const archive = new ZipReader(new BlobReader(blob), { useWebWorkers: false });
  try {
    for await (const entry of archive.getEntriesGenerator()) {
      if (entry.directory || entry.filename !== "word/document.xml") continue;
      const chunks: string[] = [];
      const decoder = new TextDecoder();
      let bytes = 0;
      if (entry.uncompressedSize > maxXmlBytes) break;
      await entry.getData(
        new WritableStream<Uint8Array>({
          write(chunk) {
            bytes += chunk.length;
            if (bytes > maxXmlBytes)
              throw new Error("Document text exceeds the preview limit.");
            chunks.push(decoder.decode(chunk, { stream: true }));
          },
        }),
      );
      const xml = chunks.join("") + decoder.decode();
      if (/<!DOCTYPE/i.test(xml)) break;
      const doc = new DOMParser().parseFromString(xml, "application/xml");
      if (doc.querySelector("parsererror")) break;
      return Array.from(doc.getElementsByTagNameNS("*", "p"), (paragraph) =>
        Array.from(
          paragraph.getElementsByTagNameNS("*", "t"),
          (run) => run.textContent,
        ).join(""),
      ).join("\n");
    }
    throw new Error("A text preview is unavailable for this document.");
  } finally {
    await archive.close();
  }
}
