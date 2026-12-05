import { isValidObjectId } from "mongoose";
import { MessageModel, SessionModel, type Citation, type MessageRecord, type SessionRecord } from "./models.js";

export interface StoredMessage {
  role: "user" | "assistant";
  content: string;
  citations: Citation[];
  createdAt: Date;
}

/** Storage seam for sessions and messages. */
export interface ChatRepository {
  createSession(tokenHash: string): Promise<string>;
  /** Returns the session's token hash, or null if the id is unknown/invalid. */
  getSessionTokenHash(sessionId: string): Promise<string | null>;
  touchSession(sessionId: string): Promise<void>;
  deleteSession(sessionId: string): Promise<void>;
  /** Messages in chronological order; `limit` keeps only the most recent ones. */
  listMessages(sessionId: string, limit?: number): Promise<StoredMessage[]>;
  appendMessages(sessionId: string, messages: Omit<StoredMessage, "createdAt">[]): Promise<void>;
}

const toStored = (m: MessageRecord): StoredMessage => ({
  role: m.role,
  content: m.content,
  citations: m.citations ?? [],
  createdAt: m.createdAt,
});

export class MongoChatRepository implements ChatRepository {
  async createSession(tokenHash: string): Promise<string> {
    const s = await SessionModel.create({ tokenHash });
    return s._id.toString();
  }

  async getSessionTokenHash(sessionId: string): Promise<string | null> {
    if (!isValidObjectId(sessionId)) return null;
    const s = await SessionModel.findById(sessionId).select("tokenHash").lean<SessionRecord>();
    return s?.tokenHash ?? null;
  }

  async touchSession(sessionId: string): Promise<void> {
    await SessionModel.updateOne({ _id: sessionId }, { $set: { updatedAt: new Date() } });
  }

  async deleteSession(sessionId: string): Promise<void> {
    if (!isValidObjectId(sessionId)) return;
    await MessageModel.deleteMany({ sessionId });
    await SessionModel.deleteOne({ _id: sessionId });
  }

  async listMessages(sessionId: string, limit?: number): Promise<StoredMessage[]> {
    // _id breaks ties between messages saved in the same millisecond.
    let q = MessageModel.find({ sessionId }).sort({ createdAt: -1, _id: -1 });
    if (limit !== undefined) q = q.limit(limit);
    const docs = await q.lean<MessageRecord[]>();
    return docs.reverse().map(toStored);
  }

  async appendMessages(sessionId: string, messages: Omit<StoredMessage, "createdAt">[]): Promise<void> {
    // insertMany keeps array order in _id, so user precedes assistant.
    await MessageModel.insertMany(messages.map((m) => ({ ...m, sessionId })), { ordered: true });
  }
}
