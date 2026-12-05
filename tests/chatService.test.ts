import { beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import { ChatService } from "../src/chat/chatService.js";
import { hashToken, newSessionToken, tokenMatches } from "../src/chat/sessionTokens.js";
import { REFUSAL } from "../src/llm/prompts.js";
import type { VectorStore } from "../src/retrieval/vectorStore.js";
import { FakeLlm, hit, InMemoryChatRepository } from "./helpers/fakes.js";

let chats: InMemoryChatRepository;
let llm: FakeLlm;
let search: Mock<VectorStore["hybridSearch"]>;
let service: ChatService;

beforeEach(() => {
  chats = new InMemoryChatRepository();
  llm = new FakeLlm();
  search = vi.fn<VectorStore["hybridSearch"]>(async () => [hit(1)]);
  service = new ChatService({ chats, llm, vectors: { hybridSearch: search } });
});

const cited = (answer = "Yes [1].") => ({ found: true, answer, citations: [1] });

describe("session tokens", () => {
  it("are random, and only the matching token verifies against the hash", () => {
    const t = newSessionToken();
    expect(t).not.toBe(newSessionToken());
    expect(t).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(tokenMatches(t, hashToken(t))).toBe(true);
    expect(tokenMatches(newSessionToken(), hashToken(t))).toBe(false);
  });
});

describe("ask", () => {
  it("creates a session on the first question and returns its token once", async () => {
    llm.jsonResponses.push(cited());
    const res = await service.ask({ question: "Q1" });
    expect(res.sessionToken).toBeDefined();
    expect(res).toMatchObject({ found: true, answer: "Yes [1].", searchQuery: "Q1" });
    // only the hash is stored
    expect(chats.sessions.get(res.sessionId)!.tokenHash).toBe(hashToken(res.sessionToken!));
    expect(llm.textCalls).toHaveLength(0); // no history -> no condense call
  });

  it("condenses follow-ups, searches with the rewrite, and stores both turns", async () => {
    llm.jsonResponses.push(cited(), cited("Also yes [1]."));
    const first = await service.ask({ question: "Pro plan price?" });
    llm.textResponses.push("Does the Pro plan include refunds?");

    const second = await service.ask({ question: "refunds?", sessionId: first.sessionId, sessionToken: first.sessionToken! });
    expect(second.sessionToken).toBeUndefined();
    expect(second.searchQuery).toBe("Does the Pro plan include refunds?");
    expect(search).toHaveBeenLastCalledWith("Does the Pro plan include refunds?", { limit: 6, docIds: undefined });
    // the answer prompt gets the original question plus history
    expect(llm.jsonCalls[1]!.prompt).toContain("User: Pro plan price?");
    expect(llm.jsonCalls[1]!.prompt).toContain("<question>\nrefunds?\n</question>");
    expect((await chats.listMessages(first.sessionId)).map((m) => m.role)).toEqual(["user", "assistant", "user", "assistant"]);
  });

  it("passes docIds through to search", async () => {
    llm.jsonResponses.push(cited());
    await service.ask({ question: "q", docIds: ["d1"] });
    expect(search).toHaveBeenCalledWith("q", { limit: 6, docIds: ["d1"] });
  });

  it("returns the refusal when nothing relevant is found", async () => {
    search.mockResolvedValueOnce([]);
    const res = await service.ask({ question: "weather on Mars?" });
    expect(res).toMatchObject({ found: false, answer: REFUSAL, citations: [] });
  });

  it("returns 404 for a wrong or missing token, and for unknown sessions", async () => {
    llm.jsonResponses.push(cited());
    const { sessionId } = await service.ask({ question: "q" });
    await expect(service.ask({ question: "q", sessionId, sessionToken: "wrong" })).rejects.toMatchObject({ status: 404 });
    await expect(service.ask({ question: "q", sessionId })).rejects.toMatchObject({ status: 404 });
    await expect(service.history("nope", "t")).rejects.toMatchObject({ status: 404 });
  });

  it("returns 502 and creates no session when search fails", async () => {
    search.mockRejectedValueOnce(new Error("qdrant down"));
    await expect(service.ask({ question: "q" })).rejects.toMatchObject({ status: 502 });
    expect(chats.sessions.size).toBe(0);
  });

  it("returns 502 and stores nothing when the LLM fails", async () => {
    llm.jsonResponses.push(cited());
    const first = await service.ask({ question: "q" });
    llm.jsonResponses.push(new Error("gemini 500"));
    await expect(
      service.ask({ question: "q2", sessionId: first.sessionId, sessionToken: first.sessionToken! }),
    ).rejects.toMatchObject({ status: 502 });
    expect(await chats.listMessages(first.sessionId)).toHaveLength(2);
  });
});

describe("history / deleteSession", () => {
  it("require the session token", async () => {
    llm.jsonResponses.push(cited());
    const { sessionId, sessionToken } = await service.ask({ question: "q" });
    expect(await service.history(sessionId, sessionToken)).toHaveLength(2);
    await expect(service.deleteSession(sessionId, "bad")).rejects.toMatchObject({ status: 404 });
    await service.deleteSession(sessionId, sessionToken);
    expect(chats.sessions.has(sessionId)).toBe(false);
  });
});
