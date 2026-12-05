import "dotenv/config";
import { z } from "zod";

/** Parses "alice:key1,bob:key2" into [{ name, key }]. */
export function parseAdminKeys(raw: string): { name: string; key: string }[] {
  return raw
    .split(",")
    .map((pair) => pair.trim())
    .filter(Boolean)
    .map((pair) => {
      const idx = pair.indexOf(":");
      if (idx <= 0 || idx === pair.length - 1) {
        throw new Error(`ADMIN_KEYS entry must be "name:key", got "${pair.slice(0, 20)}..."`);
      }
      const name = pair.slice(0, idx).trim();
      const key = pair.slice(idx + 1).trim();
      if (key.length < 16) throw new Error(`ADMIN_KEYS key for "${name}" must be at least 16 characters`);
      return { name, key };
    });
}

/**
 * Parses TRUST_PROXY into Express's "trust proxy" value. A hop count (e.g. "1") is preferred:
 * `true` trusts any X-Forwarded-For value, which lets clients spoof their IP and dodge rate limits.
 */
export function parseTrustProxy(raw: string): boolean | number {
  const v = raw.trim().toLowerCase();
  if (v === "" || v === "false" || v === "0") return false;
  if (v === "true") return true;
  if (/^\d+$/.test(v)) return Number(v);
  throw new Error(`TRUST_PROXY must be false, true or a hop count like 1, got "${raw}"`);
}

const csv = z
  .string()
  .default("")
  .transform((s) => s.split(",").map((x) => x.trim()).filter(Boolean));

const EnvSchema = z.object({
  PORT: z.coerce.number().int().positive().default(3000),
  MONGODB_URI: z.string().min(1),
  QDRANT_URL: z.string().url(),
  QDRANT_API_KEY: z.string().min(1),
  QDRANT_COLLECTION: z.string().min(1).default("chunks"),
  DENSE_MODEL: z.string().min(1).default("sentence-transformers/all-minilm-l6-v2"),
  DENSE_DIM: z.coerce.number().int().positive().default(384),
  /** Chunks per Qdrant upsert request. */
  BATCH_SIZE: z.coerce.number().int().positive().max(1000).default(64),
  GEMINI_API_KEY: z.string().min(1),
  GEMINI_MODEL: z.string().min(1).default("gemini-3.8-flash"),
  ADMIN_KEYS: z.string().min(1).transform(parseAdminKeys),
  CORS_ORIGINS: csv,
  RATE_LIMIT_CHAT_PER_MIN: z.coerce.number().int().positive().default(20),
  RATE_LIMIT_WRITE_PER_MIN: z.coerce.number().int().positive().default(10),
  /** Proxy hops in front of the app (0/false locally). Needed for correct client IPs behind a host's proxy. */
  TRUST_PROXY: z.string().default("false").transform(parseTrustProxy),
});

export type Config = z.infer<typeof EnvSchema>;

/** Validates env vars; throws a readable error listing every problem. */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const result = EnvSchema.safeParse(env);
  if (!result.success) {
    const issues = result.error.issues.map((i) => `  - ${i.path.join(".")}: ${i.message}`).join("\n");
    throw new Error(`Invalid configuration:\n${issues}`);
  }
  return result.data;
}
