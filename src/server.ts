import { createApp } from "./app.js";
import { MongoAuditRepository } from "./audit/audit.js";
import { ChatService } from "./chat/chatService.js";
import { loadConfig } from "./config.js";
import { MongoChatRepository } from "./db/chatRepository.js";
import { MongoDocumentRepository } from "./db/documentRepository.js";
import { AuditLogModel, DocumentModel, MessageModel, SessionModel } from "./db/models.js";
import { connectMongo, disconnectMongo, pingMongo } from "./db/mongo.js";
import { IngestionService } from "./ingestion/ingest.js";
import { GeminiLlm } from "./llm/gemini.js";
import { VectorStore } from "./retrieval/vectorStore.js";

const log = (msg: string, err?: unknown) => {
  if (err) console.error(`[rag] ${msg}:`, err);
  else console.log(`[rag] ${msg}`);
};

async function main() {
  const config = loadConfig();

  await connectMongo(config.MONGODB_URI);
  // Build indexes (incl. the unique sha256 index) before accepting uploads.
  await Promise.all([DocumentModel, SessionModel, MessageModel, AuditLogModel].map((m) => m.init()));
  log("Connected to MongoDB");

  const documents = new MongoDocumentRepository();
  const stale = await documents.failStaleProcessing();
  if (stale > 0) log(`Marked ${stale} interrupted upload(s) as failed`);

  const vectors = VectorStore.fromConfig(config.QDRANT_URL, config.QDRANT_API_KEY, {
    collection: config.QDRANT_COLLECTION,
    denseModel: config.DENSE_MODEL,
    denseDim: config.DENSE_DIM,
    batchSize: config.BATCH_SIZE,
  });
  log(`Qdrant collection "${config.QDRANT_COLLECTION}": ${await vectors.ensureCollection()}`);

  const app = createApp({
    adminKeys: config.ADMIN_KEYS,
    corsOrigins: config.CORS_ORIGINS,
    chatPerMinute: config.RATE_LIMIT_CHAT_PER_MIN,
    writePerMinute: config.RATE_LIMIT_WRITE_PER_MIN,
    trustProxy: config.TRUST_PROXY,
    ingestion: new IngestionService({ documents, vectors, log }),
    documents,
    chat: new ChatService({
      chats: new MongoChatRepository(),
      vectors,
      llm: new GeminiLlm(config.GEMINI_API_KEY, config.GEMINI_MODEL),
      log,
    }),
    auditRepo: new MongoAuditRepository(),
    healthChecks: { mongo: pingMongo, qdrant: () => vectors.ping() },
    log,
  });

  const server = app.listen(config.PORT, () => log(`Listening on http://localhost:${config.PORT}`));

  const shutdown = (signal: string) => {
    log(`${signal} received, shutting down`);
    server.close(async () => {
      await disconnectMongo();
      process.exit(0);
    });
    setTimeout(() => process.exit(1), 10_000).unref();
  };
  process.on("SIGINT", () => shutdown("SIGINT"));
  process.on("SIGTERM", () => shutdown("SIGTERM"));
}

main().catch((err) => {
  log("Startup failed", err instanceof Error ? err.message : err);
  process.exit(1);
});
