import { createHash, timingSafeEqual } from "node:crypto";
import type { NextFunction, Request, Response } from "express";
import type { Auditor } from "../audit/audit.js";
import { unauthorized } from "../errors.js";
import { requestInfo } from "./requestInfo.js";

const digest = (s: string) => createHash("sha256").update(s).digest();

/**
 * Requires a valid `X-Admin-Key`. Keys are compared as SHA-256 digests with timingSafeEqual
 * (equal-length buffers, constant time). Every key is checked so timing doesn't reveal which matched.
 * On success sets `res.locals.actor` to the key's name; failures are audited.
 */
export function createAdminAuth(keys: { name: string; key: string }[], audit: Auditor) {
  const hashed = keys.map(({ name, key }) => ({ name, digest: digest(key) }));

  return async (req: Request, res: Response, next: NextFunction) => {
    const presented = req.get("x-admin-key");
    let actor: string | undefined;
    if (presented) {
      const d = digest(presented);
      for (const k of hashed) {
        if (timingSafeEqual(d, k.digest) && !actor) actor = k.name;
      }
    }

    if (!actor) {
      await audit({
        actor: "anonymous",
        action: "auth.failed",
        outcome: "failure",
        detail: `${req.method} ${req.originalUrl.slice(0, 200)}${presented ? " (invalid key)" : " (no key)"}`,
        ...requestInfo(req),
      });
      return next(unauthorized("A valid X-Admin-Key header is required"));
    }

    res.locals.actor = actor;
    next();
  };
}
