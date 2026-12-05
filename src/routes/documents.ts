import { Router, type RequestHandler } from "express";
import type { Auditor } from "../audit/audit.js";
import type { DocumentRepository } from "../db/documentRepository.js";
import { AppError, badRequest, notFound } from "../errors.js";
import type { IngestionService } from "../ingestion/ingest.js";
import { requestInfo } from "../middleware/requestInfo.js";
import { sanitizeFilename, uploadSingleFile } from "../middleware/upload.js";

export interface DocumentRouteDeps {
  ingestion: IngestionService;
  documents: DocumentRepository;
  audit: Auditor;
  adminAuth: RequestHandler;
  writeLimiter: RequestHandler;
}

export function documentRoutes({ ingestion, documents, audit, adminAuth, writeLimiter }: DocumentRouteDeps): Router {
  const router = Router();

  router.get("/", async (_req, res) => {
    res.json({ documents: await documents.list() });
  });

  router.get("/:id", async (req, res) => {
    const doc = await documents.findById(req.params.id);
    if (!doc) throw notFound("Document not found");
    res.json(doc);
  });

  // Order matters: rate limit, then auth, and only then accept (buffer) the upload.
  router.post("/", writeLimiter, adminAuth, uploadSingleFile, async (req, res) => {
    if (!req.file) throw badRequest('Send the file as multipart/form-data in the "file" field');
    const actor = res.locals.actor as string;
    const filename = sanitizeFilename(req.file.originalname);
    try {
      const doc = await ingestion.ingest({ buffer: req.file.buffer, filename }, actor);
      await audit({
        actor,
        action: "document.upload",
        outcome: doc.status === "ready" ? "success" : "failure",
        docId: doc.id,
        filename,
        ...(doc.error ? { detail: doc.error } : {}),
        ...requestInfo(req),
      });
      res.status(doc.status === "ready" ? 201 : 422).json(doc);
    } catch (err) {
      await audit({
        actor,
        action: "document.upload",
        outcome: "failure",
        filename,
        detail: err instanceof AppError ? err.message : "internal error",
        ...requestInfo(req),
      });
      throw err;
    }
  });

  router.delete("/:id", writeLimiter, adminAuth, async (req, res) => {
    const actor = res.locals.actor as string;
    const id = req.params.id as string;
    try {
      const doc = await ingestion.delete(id);
      await audit({ actor, action: "document.delete", outcome: "success", docId: doc.id, filename: doc.filename, ...requestInfo(req) });
      res.status(204).end();
    } catch (err) {
      await audit({
        actor,
        action: "document.delete",
        outcome: "failure",
        docId: id.slice(0, 64),
        detail: err instanceof AppError ? err.message : "internal error",
        ...requestInfo(req),
      });
      throw err;
    }
  });

  return router;
}
