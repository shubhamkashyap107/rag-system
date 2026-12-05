import { createHash } from "node:crypto";
import { conflict, notFound } from "../errors.js";
import {
  DuplicateDocumentError,
  type DocumentInfo,
  type DocumentRepository,
} from "../db/documentRepository.js";
import type { VectorStore } from "../retrieval/vectorStore.js";
import { chunkSegments, DEFAULT_CHUNK_OPTIONS, type ChunkOptions } from "./chunker.js";
import { mimeTypeFor, parseFile } from "./parsers/index.js";

export interface UploadedFile {
  buffer: Buffer;
  filename: string;
}

export interface IngestionDeps {
  documents: DocumentRepository;
  vectors: Pick<VectorStore, "upsertChunks" | "deleteByDocId">;
  chunkOptions?: ChunkOptions;
  log?: (msg: string, err?: unknown) => void;
}

export class IngestionService {
  constructor(private readonly deps: IngestionDeps) {}

  /**
   * Parses, chunks and indexes a file. Returns the document record, whose status is "ready"
   * or "failed" (with `error`). Throws 409 if identical content was already uploaded, and 415
   * for unsupported file types.
   */
  async ingest(file: UploadedFile, uploadedBy: string): Promise<DocumentInfo> {
    const { documents } = this.deps;
    const mimeType = mimeTypeFor(file.filename);
    const sha256 = createHash("sha256").update(file.buffer).digest("hex");

    const existing = await documents.findBySha256(sha256);
    if (existing) {
      if (existing.status !== "failed") {
        throw conflict(`This file was already uploaded as document ${existing.id} (${existing.filename})`);
      }
      // A previous attempt failed: clear it so the same content can be retried.
      await this.removeEverywhere(existing.id);
    }

    let doc: DocumentInfo;
    try {
      doc = await documents.create({ filename: file.filename, mimeType, size: file.buffer.length, sha256, uploadedBy });
    } catch (err) {
      if (err instanceof DuplicateDocumentError) throw conflict("This file is already being uploaded");
      throw err;
    }

    // Parse errors (corrupt PDF, bad DOCX) are the uploader's problem and safe to show.
    let chunks;
    try {
      const segments = await parseFile(file.buffer, file.filename);
      chunks = chunkSegments(segments, this.deps.chunkOptions ?? DEFAULT_CHUNK_OPTIONS);
    } catch (err) {
      this.deps.log?.(`Parsing failed for ${doc.id}`, err);
      const reason = err instanceof Error ? err.message.slice(0, 200) : "unknown error";
      return this.fail(doc, `Could not read file: ${reason}`);
    }
    if (chunks.length === 0) {
      return this.fail(doc, "No extractable text found (is this a scanned PDF?)");
    }

    // Indexing errors are internal (network, Qdrant): log details, show a generic message.
    try {
      await this.deps.vectors.upsertChunks(doc.id, file.filename, chunks);
    } catch (err) {
      this.deps.log?.(`Indexing failed for ${doc.id}`, err);
      // Remove points from batches that did succeed, so search never sees half a document.
      await this.deps.vectors.deleteByDocId(doc.id).catch((e) => this.deps.log?.("Cleanup failed", e));
      return this.fail(doc, "Indexing failed; please retry the upload");
    }

    await documents.markReady(doc.id, chunks.length);
    return { ...doc, status: "ready", chunkCount: chunks.length };
  }

  /** Deletes a document's chunks from Qdrant first, then its record (so a failure can be retried). */
  async delete(id: string): Promise<DocumentInfo> {
    const doc = await this.deps.documents.findById(id);
    if (!doc) throw notFound("Document not found");
    await this.removeEverywhere(doc.id);
    return doc;
  }

  private async removeEverywhere(id: string): Promise<void> {
    await this.deps.vectors.deleteByDocId(id);
    await this.deps.documents.delete(id);
  }

  private async fail(doc: DocumentInfo, error: string): Promise<DocumentInfo> {
    await this.deps.documents.markFailed(doc.id, error);
    return { ...doc, status: "failed", chunkCount: 0, error };
  }
}
