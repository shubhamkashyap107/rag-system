import { Router, type RequestHandler } from "express";
import { z } from "zod";
import type { AuditRepository } from "../audit/audit.js";
import { parseOrThrow } from "./validate.js";

const Query = z.object({ limit: z.coerce.number().int().min(1).max(500).default(100) });

export function auditRoutes({ auditRepo, adminAuth, writeLimiter }: { auditRepo: AuditRepository; adminAuth: RequestHandler; writeLimiter: RequestHandler }): Router {
  const router = Router();
  router.get("/", writeLimiter, adminAuth, async (req, res) => {
    const { limit } = parseOrThrow(Query, req.query);
    res.json({ entries: await auditRepo.recent(limit) });
  });
  return router;
}

export function healthRoutes(checks: Record<string, () => Promise<boolean>>): Router {
  const router = Router();
  router.get("/", async (_req, res) => {
    const names = Object.keys(checks);
    const results = await Promise.all(names.map((n) => checks[n]!().catch(() => false)));
    const status = Object.fromEntries(names.map((n, i) => [n, results[i] ? "up" : "down"]));
    const ok = results.every(Boolean);
    res.status(ok ? 200 : 503).json({ status: ok ? "ok" : "degraded", ...status });
  });
  return router;
}
