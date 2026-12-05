import type { Citation } from "../db/models.js";
import type { ChatRepository, StoredMessage } from "../db/chatRepository.js";
import { notFound, upstreamUnavailable } from "../errors.js";
import { condenseQuestion, generateAnswer } from "../llm/answer.js";
import type { Llm } from "../llm/llm.js";
import type { VectorStore } from "../retrieval/vectorStore.js";
import { hashToken, newSessionToken, tokenMatches } from "./sessionTokens.js";

export interface AskInput {
  question: string;
  sessionId?: string;
  sessionToken?: string;
  docIds?: string[];
}

export interface AskResult {
  sessionId: string;
  /** Only present when a new session was created; the client must keep it. */
  sessionToken?: string;
  answer: string;
  found: boolean;
  citations: Citation[];
  /** The standalone question actually used for retrieval (useful for debugging). */
  searchQuery: string;
}

export interface ChatDeps {
  chats: ChatRepository;
  vectors: Pick<VectorStore, "hybridSearch">;
  llm: Llm;
  historyTurns?: number;
  topK?: number;
  log?: (msg: string, err?: unknown) => void;
}

export class ChatService {
  private readonly historyTurns: number;
  private readonly topK: number;

  constructor(private readonly deps: ChatDeps) {
    this.historyTurns = deps.historyTurns ?? 6;
    this.topK = deps.topK ?? 6;
  }

  /**
   * Verifies session ownership. Unknown session and wrong/missing token both give 404,
   * so callers can't probe which session ids exist.
   */
  async authorize(sessionId: string, token: string | undefined): Promise<void> {
    const storedHash = await this.deps.chats.getSessionTokenHash(sessionId);
    if (!storedHash || !token || !tokenMatches(token, storedHash)) throw notFound("Session not found");
  }

  async ask({ question, sessionId, sessionToken, docIds }: AskInput): Promise<AskResult> {
    const { chats, vectors, llm, log } = this.deps;

    // 1. Session: verify an existing one. New sessions are created only after a successful
    //    answer, so failed requests don't leave orphaned sessions whose token nobody has.
    let history: StoredMessage[] = [];
    if (sessionId) {
      await this.authorize(sessionId, sessionToken);
      history = await chats.listMessages(sessionId, this.historyTurns);
    }
    const turns = history.map(({ role, content }) => ({ role, content }));

    // 2. Condense follow-ups into a standalone query (falls back to the original question).
    const searchQuery = await condenseQuestion(llm, turns, question, log);

    // 3. Hybrid retrieval.
    let hits;
    try {
      hits = await vectors.hybridSearch(searchQuery, { limit: this.topK, docIds });
    } catch (err) {
      log?.("Search failed", err);
      throw upstreamUnavailable("Search is temporarily unavailable");
    }

    // 4. Grounded answer.
    let result;
    try {
      result = await generateAnswer(llm, hits, turns, question);
    } catch (err) {
      log?.("Answer generation failed", err);
      throw upstreamUnavailable("The language model is temporarily unavailable");
    }

    // 5. Persist the turn only once it succeeded (creating the session if new).
    let newToken: string | undefined;
    if (!sessionId) {
      newToken = newSessionToken();
      sessionId = await chats.createSession(hashToken(newToken));
    }
    await chats.appendMessages(sessionId, [
      { role: "user", content: question, citations: [] },
      { role: "assistant", content: result.answer, citations: result.citations },
    ]);
    await chats.touchSession(sessionId);

    const out: AskResult = { sessionId, answer: result.answer, found: result.found, citations: result.citations, searchQuery };
    if (newToken) out.sessionToken = newToken;
    return out;
  }

  async history(sessionId: string, token: string | undefined): Promise<StoredMessage[]> {
    await this.authorize(sessionId, token);
    return this.deps.chats.listMessages(sessionId);
  }

  async deleteSession(sessionId: string, token: string | undefined): Promise<void> {
    await this.authorize(sessionId, token);
    await this.deps.chats.deleteSession(sessionId);
  }
}
