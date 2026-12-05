import {
  DuplicateDocumentError,
  type DocumentInfo,
  type DocumentRepository,
  type NewDocument,
} from "../../src/db/documentRepository.js";
import type { ChatRepository, StoredMessage } from "../../src/db/chatRepository.js";
import type { Llm } from "../../src/llm/llm.js";
import type { AuditEntry, AuditRepository, AuditView } from "../../src/audit/audit.js";
import type { SearchHit } from "../../src/retrieval/vectorStore.js";

export class InMemoryDocumentRepository implements DocumentRepository {
  readonly docs = new Map<string, DocumentInfo>();
  private nextId = 1;

  async create(doc: NewDocument): Promise<DocumentInfo> {
    if ([...this.docs.values()].some((d) => d.sha256 === doc.sha256)) throw new DuplicateDocumentError();
    const now = new Date();
    const info: DocumentInfo = {
      ...doc,
      id: `doc${this.nextId++}`,
      status: "processing",
      chunkCount: 0,
      createdAt: now,
      updatedAt: now,
    };
    this.docs.set(info.id, info);
    return { ...info };
  }
  async findById(id: string) {
    const d = this.docs.get(id);
    return d ? { ...d } : null;
  }
  async findBySha256(sha256: string) {
    const d = [...this.docs.values()].find((x) => x.sha256 === sha256);
    return d ? { ...d } : null;
  }
  async list() {
    return [...this.docs.values()].map((d) => ({ ...d }));
  }
  async markReady(id: string, chunkCount: number) {
    const d = this.docs.get(id)!;
    d.status = "ready";
    d.chunkCount = chunkCount;
    delete d.error;
  }
  async markFailed(id: string, error: string) {
    const d = this.docs.get(id)!;
    d.status = "failed";
    d.chunkCount = 0;
    d.error = error;
  }
  async delete(id: string) {
    this.docs.delete(id);
  }
  async failStaleProcessing() {
    let n = 0;
    for (const d of this.docs.values()) {
      if (d.status === "processing") {
        d.status = "failed";
        n++;
      }
    }
    return n;
  }
}


export class InMemoryChatRepository implements ChatRepository {
  readonly sessions = new Map<string, { tokenHash: string; messages: StoredMessage[] }>();
  private nextId = 1;

  async createSession(tokenHash: string) {
    const id = `s${this.nextId++}`;
    this.sessions.set(id, { tokenHash, messages: [] });
    return id;
  }
  async getSessionTokenHash(id: string) {
    return this.sessions.get(id)?.tokenHash ?? null;
  }
  async touchSession() {}
  async deleteSession(id: string) {
    this.sessions.delete(id);
  }
  async listMessages(id: string, limit?: number) {
    const msgs = this.sessions.get(id)?.messages ?? [];
    return limit === undefined ? [...msgs] : msgs.slice(-limit);
  }
  async appendMessages(id: string, messages: Omit<StoredMessage, "createdAt">[]) {
    this.sessions.get(id)!.messages.push(...messages.map((m) => ({ ...m, createdAt: new Date() })));
  }
}

/** Scripted LLM: returns queued responses and records every call. */
export class FakeLlm implements Llm {
  textCalls: { system: string; prompt: string }[] = [];
  jsonCalls: { system: string; prompt: string }[] = [];
  textResponses: (string | Error)[] = [];
  jsonResponses: (unknown | Error)[] = [];

  async generateText(req: { system: string; prompt: string }) {
    this.textCalls.push(req);
    const r = this.textResponses.shift() ?? "rewritten question";
    if (r instanceof Error) throw r;
    return r;
  }
  async generateJson(req: { system: string; prompt: string }) {
    this.jsonCalls.push(req);
    const r = this.jsonResponses.shift();
    if (r instanceof Error) throw r;
    return r;
  }
}

export const hit = (n: number, extra: Partial<SearchHit> = {}): SearchHit => ({
  id: `p${n}`,
  score: 1 / n,
  docId: `d${n}`,
  filename: `file${n}.pdf`,
  chunkIndex: 0,
  text: `chunk text ${n}`,
  ...extra,
});

export class InMemoryAuditRepository implements AuditRepository {
  readonly entries: AuditView[] = [];
  async write(entry: AuditEntry) {
    this.entries.unshift({ ...entry, createdAt: new Date() });
  }
  async recent(limit: number) {
    return this.entries.slice(0, limit);
  }
}
