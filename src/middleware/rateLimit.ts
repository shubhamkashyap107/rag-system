import { rateLimit } from "express-rate-limit";

/** Per-IP fixed-window limiter with JSON errors and standard RateLimit headers. */
export function createRateLimiter(perMinute: number) {
  return rateLimit({
    windowMs: 60_000,
    limit: perMinute,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    handler: (_req, res) => {
      res.status(429).json({ error: { code: "rate_limited", message: "Too many requests, please slow down" } });
    },
  });
}
