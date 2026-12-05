import { createHash } from "node:crypto";
import { QdrantClient } from "@qdrant/js-client-rest";
import type { Chunk } from "../ingestion/types.js";

export const DENSE_VECTOR = "dense";
export const SPARSE_VECTOR = "bm25";
export const BM25_MODEL = "qdrant/bm25";

export interface VectorStoreOptions {
  collection: string;
  denseModel: string;
  denseDim: number;
  batchSize: number;
}

/** What we store alongside each chunk's vectors. */
export interface ChunkPayload {
  docId: string;
  filename: string;
  chunkIndex: number;
  text: string;
  page?: number;
  section?: string;
}

export interface SearchHit extends ChunkPayload {
  id: string;
  /** RRF score: only meaningful for ordering, not as an absolute relevance value. */
  score: number;
}

export interface SearchOptions {
  limit?: number;
  /** Candidates taken from each of dense and BM25 before fusion. */
  prefetchLimit?: number;
  /** Restrict search to these documents. */
  docIds?: string[];
}

/**
 * Deterministic point id (UUID-shaped) from docId + chunkIndex, so retrying an upload
 * overwrites the same points instead of creating duplicates.
 */
export function pointId(docId: string, chunkIndex: number): string {
  const h = createHash("sha256").update(`${docId}:${chunkIndex}`).digest("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20, 32)}`;
}

/** Text is sent as `{text, model}` documents; Qdrant Cloud Inference turns them into vectors. */
const doc = (text: string, model: string) => ({ text, model });

export class VectorStore {
  constructor(
    private readonly client: Pick<
      QdrantClient,
      "collectionExists" | "getCollection" | "createCollection" | "createPayloadIndex" | "upsert" | "delete" | "query" | "versionInfo"
    >,
    private readonly opts: VectorStoreOptions,
  ) {}

  static fromConfig(url: string, apiKey: string, opts: VectorStoreOptions): VectorStore {
    // Qdrant Cloud serves REST on 6333; the client adds it when the URL has no port.
    return new VectorStore(new QdrantClient({ url, apiKey, checkCompatibility: false }), opts);
  }

  /**
   * Creates the collection if missing. If it exists, verifies the dense vector size matches
   * DENSE_DIM and fails loudly instead of changing anything (changing it requires re-indexing).
   */
  async ensureCollection(): Promise<"created" | "exists"> {
    const { collection, denseDim } = this.opts;
    const { exists } = await this.client.collectionExists(collection);

    if (exists) {
      const info = await this.client.getCollection(collection);
      const vectors = info.config.params.vectors as Record<string, { size?: number }> | undefined;
      const size = vectors?.[DENSE_VECTOR]?.size;
      if (size !== denseDim) {
        throw new Error(
          `Qdrant collection "${collection}" has dense vector size ${size ?? "none"}, but DENSE_DIM is ${denseDim}. ` +
            `Use a different QDRANT_COLLECTION or re-create the collection.`,
        );
      }
      if (!info.config.params.sparse_vectors?.[SPARSE_VECTOR]) {
        throw new Error(`Qdrant collection "${collection}" has no "${SPARSE_VECTOR}" sparse vector.`);
      }
      return "exists";
    }

    await this.client.createCollection(collection, {
      vectors: { [DENSE_VECTOR]: { size: denseDim, distance: "Cosine" } },
      // BM25 needs IDF computed across the collection at query time.
      sparse_vectors: { [SPARSE_VECTOR]: { modifier: "idf" } },
    });
    await this.client.createPayloadIndex(collection, { field_name: "docId", field_schema: "keyword", wait: true });
    return "created";
  }

  /** Embeds (server-side) and stores chunks in batches. */
  async upsertChunks(docId: string, filename: string, chunks: Chunk[]): Promise<void> {
    const { collection, denseModel, batchSize } = this.opts;
    for (let i = 0; i < chunks.length; i += batchSize) {
      const points = chunks.slice(i, i + batchSize).map((chunk) => {
        const payload: ChunkPayload = { docId, filename, chunkIndex: chunk.chunkIndex, text: chunk.text };
        if (chunk.page !== undefined) payload.page = chunk.page;
        if (chunk.section !== undefined) payload.section = chunk.section;
        // Embedding the section heading with the text helps retrieval of short chunks.
        const embedText = chunk.section ? `${chunk.section}\n\n${chunk.text}` : chunk.text;
        return {
          id: pointId(docId, chunk.chunkIndex),
          vector: {
            [DENSE_VECTOR]: doc(embedText, denseModel),
            [SPARSE_VECTOR]: doc(embedText, BM25_MODEL),
          },
          payload: { ...payload },
        };
      });
      await this.client.upsert(collection, { wait: true, points });
    }
  }

  async deleteByDocId(docId: string): Promise<void> {
    await this.client.delete(this.opts.collection, {
      wait: true,
      filter: { must: [{ key: "docId", match: { value: docId } }] },
    });
  }

  /** Hybrid search: dense + BM25 candidates, fused server-side with Reciprocal Rank Fusion. */
  async hybridSearch(query: string, { limit = 6, prefetchLimit = 20, docIds }: SearchOptions = {}): Promise<SearchHit[]> {
    const filter = docIds?.length ? { must: [{ key: "docId", match: { any: docIds } }] } : undefined;
    const { points } = await this.client.query(this.opts.collection, {
      prefetch: [
        { query: doc(query, this.opts.denseModel), using: DENSE_VECTOR, limit: prefetchLimit, filter },
        { query: doc(query, BM25_MODEL), using: SPARSE_VECTOR, limit: prefetchLimit, filter },
      ],
      query: { fusion: "rrf" },
      limit,
      with_payload: true,
    });

    return points.map((p) => {
      const payload = p.payload as unknown as ChunkPayload;
      return { ...payload, id: String(p.id), score: p.score };
    });
  }

  async ping(): Promise<boolean> {
    try {
      await this.client.versionInfo();
      return true;
    } catch {
      return false;
    }
  }
}
