import request from "supertest";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createApp, type AppDeps } from "../src/app.js";
import { ChatService } from "../src/chat/chatService.js";
import { IngestionService } from "../src/ingestion/ingest.js";
import type { VectorStore } from "../src/retrieval/vectorStore.js";
import {
  FakeLlm,
  hit,
  InMemoryAuditRepository,
  InMemoryChatRepository,
  InMemoryDocumentRepository,
} from "./helpers/fakes.js";

const ADMIN_KEY = "test-admin-key-0123456789";

let documents: InMemoryDocumentRepository;
let auditRepo: InMemoryAuditRepository;
let llm: FakeLlm;
let vectors: Pick<VectorStore, "upsertChunks" | "deleteByDocId" | "hybridSearch">;

function makeApp(overrides: Partial<AppDeps> = {}) {
  documents = new InMemoryDocumentRepository();
  auditRepo = new InMemoryAuditRepository();
  llm = new FakeLlm();
  vectors = {
    upsertChunks: vi.fn(async () => {}),
    deleteByDocId: vi.fn(async () => {}),
    hybridSearch: vi.fn(async () => [hit(1, { page: 4 })]),
  };
  return createApp({
    adminKeys: [{ name: "alice", key: ADMIN_KEY }],
    corsOrigins: ["http://allowed.test"],
    chatPerMinute: 100,
    writePerMinute: 100,
    ingestion: new IngestionService({ documents, vectors }),
    documents,
    chat: new ChatService({ chats: new InMemoryChatRepository(), vectors, llm }),
    auditRepo,
    healthChecks: { mongo: async () => true, qdrant: async () => true },
    log: () => {},
    ...overrides,
  });
}

let app: ReturnType<typeof createApp>;
beforeEach(() => {
  app = makeApp();
});

const upload = (name = "notes.md", content = "# Notes\nhello", key: string | null = ADMIN_KEY) => {
  const r = request(app).post("/documents");
  if (key) r.set("X-Admin-Key", key);
  return r.attach("file", Buffer.from(content), name);
};

describe("admin auth on document writes", () => {
  it("rejects uploads without a key (401) and audits the attempt", async () => {
    const res = await upload("a.md", "x", null);
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe("unauthorized");
    expect(documents.docs.size).toBe(0);
    expect(auditRepo.entries[0]).toMatchObject({ action: "auth.failed", actor: "anonymous", outcome: "failure" });
  });

  it("rejects a wrong key (401)", async () => {
    expect((await upload("a.md", "x", "wrong-key-wrong-key")).status).toBe(401);
    expect(auditRepo.entries[0]!.detail).toMatch(/invalid key/);
  });

  it("rejects deletes without a key", async () => {
    const created = await upload();
    const res = await request(app).delete(`/documents/${created.body.id}`);
    expect(res.status).toBe(401);
    expect(documents.docs.size).toBe(1);
  });

  it("protects the audit log", async () => {
    expect((await request(app).get("/audit")).status).toBe(401);
    const res = await request(app).get("/audit").set("X-Admin-Key", ADMIN_KEY);
    expect(res.status).toBe(200);
    expect(Array.isArray(res.body.entries)).toBe(true);
  });
});

describe("documents", () => {
  it("uploads, records the actor, audits, and lists", async () => {
    const res = await upload();
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ filename: "notes.md", status: "ready", chunkCount: 1, uploadedBy: "alice" });
    expect(auditRepo.entries[0]).toMatchObject({ actor: "alice", action: "document.upload", outcome: "success", docId: res.body.id });

    const list = await request(app).get("/documents");
    expect(list.body.documents).toHaveLength(1);
    expect((await request(app).get(`/documents/${res.body.id}`)).body.id).toBe(res.body.id);
  });

  it("returns 409 for duplicates and audits the failure", async () => {
    await upload();
    const res = await upload("copy.md");
    expect(res.status).toBe(409);
    expect(auditRepo.entries[0]).toMatchObject({ action: "document.upload", outcome: "failure" });
  });

  it("returns 415 for unsupported types", async () => {
    expect((await upload("evil.exe", "MZ")).status).toBe(415);
  });

  it("returns 422 for files with no text", async () => {
    const res = await upload("empty.txt", "   ");
    expect(res.status).toBe(422);
    expect(res.body.status).toBe("failed");
  });

  it("returns 400 when no file is attached", async () => {
    const res = await request(app).post("/documents").set("X-Admin-Key", ADMIN_KEY);
    expect(res.status).toBe(400);
  });

  it("strips directory components from filenames", async () => {
    const res = await upload("../../etc/passwd.txt", "root");
    expect(res.body.filename).toBe("passwd.txt");
  });

  it("deletes with a key and audits it", async () => {
    const { body } = await upload();
    const res = await request(app).delete(`/documents/${body.id}`).set("X-Admin-Key", ADMIN_KEY);
    expect(res.status).toBe(204);
    expect(vectors.deleteByDocId).toHaveBeenCalledWith(body.id);
    expect(auditRepo.entries[0]).toMatchObject({ action: "document.delete", outcome: "success", actor: "alice" });
    expect((await request(app).get(`/documents/${body.id}`)).status).toBe(404);
  });
});

describe("chat and sessions", () => {
  const cited = { found: true, answer: "It is on page 4 [1].", citations: [1] };

  it("answers with citations and issues a session token", async () => {
    llm.jsonResponses.push(cited);
    const res = await request(app).post("/chat").send({ question: "Where?" });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ found: true, answer: "It is on page 4 [1]." });
    expect(res.body.citations[0]).toMatchObject({ n: 1, filename: "file1.pdf", page: 4 });
    expect(res.body.sessionToken).toEqual(expect.any(String));
  });

  it("requires the token to continue, read or delete a session (404 otherwise)", async () => {
    llm.jsonResponses.push(cited, cited);
    const first = (await request(app).post("/chat").send({ question: "Q1" })).body;

    const noToken = await request(app).post("/chat").send({ question: "Q2", sessionId: first.sessionId });
    expect(noToken.status).toBe(404);
    expect((await request(app).get(`/sessions/${first.sessionId}`)).status).toBe(404);
    expect((await request(app).get(`/sessions/${first.sessionId}`).set("X-Session-Token", "nope")).status).toBe(404);

    const ok = await request(app)
      .post("/chat")
      .set("X-Session-Token", first.sessionToken)
      .send({ question: "Q2", sessionId: first.sessionId });
    expect(ok.status).toBe(200);
    expect(ok.body.sessionToken).toBeUndefined();

    const history = await request(app).get(`/sessions/${first.sessionId}`).set("X-Session-Token", first.sessionToken);
    expect(history.body.messages).toHaveLength(4);

    const del = await request(app).delete(`/sessions/${first.sessionId}`).set("X-Session-Token", first.sessionToken);
    expect(del.status).toBe(204);
  });

  it("validates input", async () => {
    expect((await request(app).post("/chat").send({})).status).toBe(400);
    expect((await request(app).post("/chat").send({ question: "   " })).status).toBe(400);
    expect((await request(app).post("/chat").send({ question: "x".repeat(2001) })).status).toBe(400);
    const bad = await request(app).post("/chat").set("Content-Type", "application/json").send("{oops");
    expect(bad.status).toBe(400);
    expect(bad.body.error.code).toBe("invalid_json");
  });

  it("maps LLM failures to 502", async () => {
    llm.jsonResponses.push(new Error("gemini down"));
    const res = await request(app).post("/chat").send({ question: "q" });
    expect(res.status).toBe(502);
    expect(res.body.error.message).not.toMatch(/gemini down/);
  });
});

describe("rate limiting", () => {
  it("returns 429 after the per-minute limit", async () => {
    app = makeApp({ chatPerMinute: 2 });
    llm.jsonResponses.push({ found: false, answer: "", citations: [] }, { found: false, answer: "", citations: [] });
    expect((await request(app).post("/chat").send({ question: "1" })).status).toBe(201);
    expect((await request(app).post("/chat").send({ question: "2" })).status).toBe(201);
    const third = await request(app).post("/chat").send({ question: "3" });
    expect(third.status).toBe(429);
    expect(third.body.error.code).toBe("rate_limited");
  });

  it("behind a trusted proxy, limits each client IP separately", async () => {
    app = makeApp({ chatPerMinute: 1, trustProxy: 1 });
    llm.jsonResponses.push(...Array.from({ length: 3 }, () => ({ found: false, answer: "", citations: [] })));
    const ask = (ip: string) => request(app).post("/chat").set("X-Forwarded-For", ip).send({ question: "q" });
    expect((await ask("203.0.113.1")).status).toBe(201);
    expect((await ask("203.0.113.2")).status).toBe(201); // different client, own budget
    expect((await ask("203.0.113.1")).status).toBe(429);
  });

  it("without trust proxy, ignores X-Forwarded-For (no spoofing around the limit)", async () => {
    app = makeApp({ chatPerMinute: 1 });
    llm.jsonResponses.push({ found: false, answer: "", citations: [] });
    expect((await request(app).post("/chat").set("X-Forwarded-For", "1.1.1.1").send({ question: "q" })).status).toBe(201);
    expect((await request(app).post("/chat").set("X-Forwarded-For", "2.2.2.2").send({ question: "q" })).status).toBe(429);
  });

  it("limits admin key guessing too", async () => {
    app = makeApp({ writePerMinute: 1 });
    expect((await upload("a.md", "x", "bad-key-bad-key-bad")).status).toBe(401);
    expect((await upload("a.md", "x", "bad-key-bad-key-bad")).status).toBe(429);
  });
});

describe("hardening", () => {
  it("sets security headers and hides x-powered-by", async () => {
    const res = await request(app).get("/health");
    expect(res.headers["x-content-type-options"]).toBe("nosniff");
    expect(res.headers["x-powered-by"]).toBeUndefined();
  });

  it("allows only listed CORS origins", async () => {
    const ok = await request(app).get("/health").set("Origin", "http://allowed.test");
    expect(ok.headers["access-control-allow-origin"]).toBe("http://allowed.test");
    const blocked = await request(app).get("/health").set("Origin", "http://evil.test");
    expect(blocked.headers["access-control-allow-origin"]).toBeUndefined();
  });

  it("reports health and degrades to 503", async () => {
    expect((await request(app).get("/health")).body).toEqual({ status: "ok", mongo: "up", qdrant: "up" });
    app = makeApp({ healthChecks: { mongo: async () => true, qdrant: async () => false } });
    const res = await request(app).get("/health");
    expect(res.status).toBe(503);
    expect(res.body.qdrant).toBe("down");
  });

  it("returns JSON 404 for unknown routes", async () => {
    const res = await request(app).get("/nope");
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe("not_found");
  });
});
