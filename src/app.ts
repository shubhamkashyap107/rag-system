import cors from "cors";
import express from "express";
import helmet from "helmet";
import { createAuditor, type AuditRepository } from "./audit/audit.js";
import type { ChatService } from "./chat/chatService.js";
import type { DocumentRepository } from "./db/documentRepository.js";
import type { IngestionService } from "./ingestion/ingest.js";
import { createAdminAuth } from "./middleware/adminAuth.js";
import { createErrorHandler, notFoundHandler } from "./middleware/error.js";
import { createRateLimiter } from "./middleware/rateLimit.js";
import { auditRoutes, healthRoutes } from "./routes/admin.js";
import { chatRoutes, sessionRoutes } from "./routes/chat.js";
import { documentRoutes } from "./routes/documents.js";

export interface AppDeps {
  adminKeys: { name: string; key: string }[];
  corsOrigins: string[];
  chatPerMinute: number;
  writePerMinute: number;
  ingestion: IngestionService;
  documents: DocumentRepository;
  chat: ChatService;
  auditRepo: AuditRepository;
  healthChecks: Record<string, () => Promise<boolean>>;
  log: (msg: string, err?: unknown) => void;
}

/** Builds the Express app from injected dependencies (real ones in server.ts, fakes in tests). */
export function createApp(deps: AppDeps) {
  const app = express();
  app.disable("x-powered-by");

  app.use(helmet());
  // Only listed browser origins may call the API; non-browser clients (curl) are unaffected.
  app.use(cors({ origin: deps.corsOrigins, allowedHeaders: ["Content-Type", "X-Admin-Key", "X-Session-Token"] }));
  app.use(express.json({ limit: "1mb" }));

  const audit = createAuditor(deps.auditRepo, deps.log);
  const adminAuth = createAdminAuth(deps.adminKeys, audit);
  const chatLimiter = createRateLimiter(deps.chatPerMinute);
  const writeLimiter = createRateLimiter(deps.writePerMinute);

  app.use("/health", healthRoutes(deps.healthChecks));
  app.use("/documents", documentRoutes({ ingestion: deps.ingestion, documents: deps.documents, audit, adminAuth, writeLimiter }));
  app.use("/chat", chatRoutes({ chat: deps.chat, chatLimiter }));
  app.use("/sessions", sessionRoutes({ chat: deps.chat, chatLimiter }));
  app.use("/audit", auditRoutes({ auditRepo: deps.auditRepo, adminAuth, writeLimiter }));

  app.use(notFoundHandler);
  app.use(createErrorHandler(deps.log));
  return app;
}
