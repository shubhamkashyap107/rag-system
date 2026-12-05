import { beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import type { VectorStore } from "../src/retrieval/vectorStore.js";
import { IngestionService } from "../src/ingestion/ingest.js";
import { makePdf } from "./helpers/makePdf.js";
import { InMemoryDocumentRepository } from "./helpers/fakes.js";

let documents: InMemoryDocumentRepository;
let vectors: { upsertChunks: Mock<VectorStore["upsertChunks"]>; deleteByDocId: Mock<VectorStore["deleteByDocId"]> };
let service: IngestionService;

beforeEach(() => {
  documents = new InMemoryDocumentRepository();
  vectors = {
    upsertChunks: vi.fn<VectorStore["upsertChunks"]>(async () => {}),
    deleteByDocId: vi.fn<VectorStore["deleteByDocId"]>(async () => {}),
  };
  service = new IngestionService({ documents, vectors, chunkOptions: { maxChars: 100, overlap: 20 } });
});

const md = (s: string) => ({ buffer: Buffer.from(s), filename: "guide.md" });

describe("ingest", () => {
  it("parses, chunks, indexes and marks the document ready", async () => {
    const doc = await service.ingest(md("# Title\nhello world"), "alice");
    expect(doc).toMatchObject({ status: "ready", chunkCount: 1, uploadedBy: "alice", mimeType: "text/markdown" });
    expect(vectors.upsertChunks).toHaveBeenCalledWith(doc.id, "guide.md", [
      { text: "# Title\nhello world", chunkIndex: 0, section: "Title" },
    ]);
    expect((await documents.findById(doc.id))!.status).toBe("ready");
  });

  it("keeps PDF page numbers on chunks", async () => {
    await service.ingest({ buffer: makePdf(["one", "two"]), filename: "a.pdf" }, "alice");
    const chunks = vectors.upsertChunks.mock.calls[0]![2];
    expect(chunks.map((c) => c.page)).toEqual([1, 2]);
  });

  it("rejects duplicate content with 409", async () => {
    await service.ingest(md("same"), "alice");
    await expect(service.ingest({ buffer: Buffer.from("same"), filename: "copy.txt" }, "bob")).rejects.toMatchObject({
      status: 409,
    });
  });

  it("rejects unsupported types with 415 before storing anything", async () => {
    await expect(service.ingest({ buffer: Buffer.from("x"), filename: "a.exe" }, "alice")).rejects.toMatchObject({
      status: 415,
    });
    expect(documents.docs.size).toBe(0);
  });

  it("marks empty documents as failed without indexing", async () => {
    const doc = await service.ingest(md("   "), "alice");
    expect(doc).toMatchObject({ status: "failed", error: expect.stringMatching(/No extractable text/) });
    expect(vectors.upsertChunks).not.toHaveBeenCalled();
  });

  it("marks unreadable files as failed with the parse reason", async () => {
    const doc = await service.ingest({ buffer: Buffer.from("not a pdf"), filename: "bad.pdf" }, "alice");
    expect(doc.status).toBe("failed");
    expect(doc.error).toMatch(/^Could not read file/);
  });

  it("cleans up partial points and hides internals when indexing fails", async () => {
    vectors.upsertChunks.mockRejectedValueOnce(new Error("ECONNRESET 10.0.0.1:6333"));
    const doc = await service.ingest(md("text"), "alice");
    expect(doc).toMatchObject({ status: "failed", error: "Indexing failed; please retry the upload" });
    expect(vectors.deleteByDocId).toHaveBeenCalledWith(doc.id);
  });

  it("allows re-uploading content whose previous attempt failed", async () => {
    vectors.upsertChunks.mockRejectedValueOnce(new Error("boom"));
    const failed = await service.ingest(md("retry me"), "alice");
    const retried = await service.ingest(md("retry me"), "alice");
    expect(retried.status).toBe("ready");
    expect(retried.id).not.toBe(failed.id);
    expect(await documents.findById(failed.id)).toBeNull();
  });
});

describe("delete", () => {
  it("removes chunks from Qdrant, then the record", async () => {
    const doc = await service.ingest(md("bye"), "alice");
    await service.delete(doc.id);
    expect(vectors.deleteByDocId).toHaveBeenCalledWith(doc.id);
    expect(await documents.findById(doc.id)).toBeNull();
  });

  it("keeps the record if Qdrant deletion fails, so it can be retried", async () => {
    const doc = await service.ingest(md("stay"), "alice");
    vectors.deleteByDocId.mockRejectedValueOnce(new Error("down"));
    await expect(service.delete(doc.id)).rejects.toThrow("down");
    expect(await documents.findById(doc.id)).not.toBeNull();
  });

  it("returns 404 for unknown ids", async () => {
    await expect(service.delete("nope")).rejects.toMatchObject({ status: 404 });
  });
});
