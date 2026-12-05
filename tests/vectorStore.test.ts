import { describe, expect, it, vi } from "vitest";
import { pointId, VectorStore } from "../src/retrieval/vectorStore.js";

const opts = { collection: "chunks", denseModel: "dense-model", denseDim: 384, batchSize: 2 };

function mockClient(overrides: Record<string, unknown> = {}) {
  return {
    collectionExists: vi.fn(async () => ({ exists: false })),
    getCollection: vi.fn(),
    createCollection: vi.fn(async () => true),
    createPayloadIndex: vi.fn(async () => ({})),
    upsert: vi.fn(async () => ({})),
    delete: vi.fn(async () => ({})),
    query: vi.fn(async () => ({ points: [] })),
    versionInfo: vi.fn(async () => ({})),
    ...overrides,
  };
}
const store = (client: ReturnType<typeof mockClient>) => new VectorStore(client as never, opts);

describe("pointId", () => {
  it("is a deterministic UUID-shaped id", () => {
    expect(pointId("d1", 0)).toBe(pointId("d1", 0));
    expect(pointId("d1", 0)).not.toBe(pointId("d1", 1));
    expect(pointId("d1", 0)).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
  });
});

describe("ensureCollection", () => {
  it("creates dense + bm25(idf) vectors and a docId index when missing", async () => {
    const client = mockClient();
    expect(await store(client).ensureCollection()).toBe("created");
    expect(client.createCollection).toHaveBeenCalledWith("chunks", {
      vectors: { dense: { size: 384, distance: "Cosine" } },
      sparse_vectors: { bm25: { modifier: "idf" } },
    });
    expect(client.createPayloadIndex).toHaveBeenCalledWith("chunks", expect.objectContaining({ field_name: "docId", field_schema: "keyword" }));
  });

  it("accepts an existing compatible collection without changing it", async () => {
    const client = mockClient({
      collectionExists: vi.fn(async () => ({ exists: true })),
      getCollection: vi.fn(async () => ({
        config: { params: { vectors: { dense: { size: 384 } }, sparse_vectors: { bm25: {} } } },
      })),
    });
    expect(await store(client).ensureCollection()).toBe("exists");
    expect(client.createCollection).not.toHaveBeenCalled();
  });

  it("refuses an existing collection with the wrong dimension", async () => {
    const client = mockClient({
      collectionExists: vi.fn(async () => ({ exists: true })),
      getCollection: vi.fn(async () => ({
        config: { params: { vectors: { dense: { size: 768 } }, sparse_vectors: { bm25: {} } } },
      })),
    });
    await expect(store(client).ensureCollection()).rejects.toThrow(/size 768.*DENSE_DIM is 384/);
  });
});

describe("upsertChunks", () => {
  it("batches points and sends inference documents with payload", async () => {
    const client = mockClient();
    const chunks = [
      { text: "a", chunkIndex: 0, page: 1 },
      { text: "b", chunkIndex: 1, section: "Intro" },
      { text: "c", chunkIndex: 2 },
    ];
    await store(client).upsertChunks("d1", "f.pdf", chunks);

    expect(client.upsert).toHaveBeenCalledTimes(2); // batchSize 2
    const first = (client.upsert.mock.calls[0] as unknown as [string, { points: any[] }])[1].points;
    expect(first[0]).toEqual({
      id: pointId("d1", 0),
      vector: { dense: { text: "a", model: "dense-model" }, bm25: { text: "a", model: "qdrant/bm25" } },
      payload: { docId: "d1", filename: "f.pdf", chunkIndex: 0, text: "a", page: 1 },
    });
    // section heading is embedded with the text, but payload text stays clean
    expect(first[1].vector.dense.text).toBe("Intro\n\nb");
    expect(first[1].payload).toMatchObject({ text: "b", section: "Intro" });
  });
});

describe("hybridSearch", () => {
  it("prefetches dense and bm25 and fuses with RRF", async () => {
    const client = mockClient({
      query: vi.fn(async () => ({
        points: [{ id: "p1", score: 0.5, payload: { docId: "d1", filename: "f.pdf", chunkIndex: 0, text: "hit" } }],
      })),
    });
    const hits = await store(client).hybridSearch("refund policy", { docIds: ["d1"] });

    const filter = { must: [{ key: "docId", match: { any: ["d1"] } }] };
    expect(client.query).toHaveBeenCalledWith("chunks", {
      prefetch: [
        { query: { text: "refund policy", model: "dense-model" }, using: "dense", limit: 20, filter },
        { query: { text: "refund policy", model: "qdrant/bm25" }, using: "bm25", limit: 20, filter },
      ],
      query: { fusion: "rrf" },
      limit: 6,
      with_payload: true,
    });
    expect(hits).toEqual([{ id: "p1", score: 0.5, docId: "d1", filename: "f.pdf", chunkIndex: 0, text: "hit" }]);
  });

  it("omits the filter when no docIds are given", async () => {
    const client = mockClient();
    await store(client).hybridSearch("q");
    const args = (client.query.mock.calls[0] as unknown as [string, { prefetch: any[] }])[1];
    expect(args.prefetch[0].filter).toBeUndefined();
  });
});

describe("deleteByDocId", () => {
  it("deletes by docId filter", async () => {
    const client = mockClient();
    await store(client).deleteByDocId("d1");
    expect(client.delete).toHaveBeenCalledWith("chunks", {
      wait: true,
      filter: { must: [{ key: "docId", match: { value: "d1" } }] },
    });
  });
});
