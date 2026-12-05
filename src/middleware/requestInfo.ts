import type { Request } from "express";

/** Request context recorded in audit entries. */
export function requestInfo(req: Request): { ip?: string; userAgent?: string } {
  const info: { ip?: string; userAgent?: string } = {};
  if (req.ip) info.ip = req.ip;
  const ua = req.get("user-agent");
  if (ua) info.userAgent = ua.slice(0, 200);
  return info;
}
