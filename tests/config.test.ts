import { describe, expect, it } from "vitest";
import { loadConfig, parseAdminKeys, parseTrustProxy } from "../src/config.js";

const base = {
  MONGODB_URI: "mongodb+srv://u:p@cluster.mongodb.net/rag",
  QDRANT_URL: "https://x.cloud.qdrant.io:6333",
  QDRANT_API_KEY: "q",
  GEMINI_API_KEY: "g",
  ADMIN_KEYS: "alice:0123456789abcdef",
};

describe("parseAdminKeys", () => {
  it("parses named keys and allows ':' inside the key", () => {
    expect(parseAdminKeys("alice:0123456789abcdef, bob:abc:def:ghi:jklmnop")).toEqual([
      { name: "alice", key: "0123456789abcdef" },
      { name: "bob", key: "abc:def:ghi:jklmnop" },
    ]);
  });

  it("rejects malformed entries and short keys", () => {
    expect(() => parseAdminKeys("nokey")).toThrow(/name:key/);
    expect(() => parseAdminKeys(":0123456789abcdef")).toThrow(/name:key/);
    expect(() => parseAdminKeys("alice:short")).toThrow(/at least 16/);
  });
});

describe("loadConfig", () => {
  it("applies defaults", () => {
    const c = loadConfig(base);
    expect(c.PORT).toBe(3000);
    expect(c.QDRANT_COLLECTION).toBe("chunks");
    expect(c.DENSE_DIM).toBe(384);
    expect(c.BATCH_SIZE).toBe(64);
    expect(c.CORS_ORIGINS).toEqual([]);
    expect(c.ADMIN_KEYS).toEqual([{ name: "alice", key: "0123456789abcdef" }]);
  });

  it("lists every missing variable", () => {
    expect(() => loadConfig({})).toThrow(/MONGODB_URI[\s\S]*QDRANT_URL[\s\S]*GEMINI_API_KEY/);
  });

  it("parses CORS origins", () => {
    expect(loadConfig({ ...base, CORS_ORIGINS: "http://a.com, http://b.com" }).CORS_ORIGINS).toEqual([
      "http://a.com",
      "http://b.com",
    ]);
  });
});

describe("parseTrustProxy", () => {
  it("defaults to false and accepts hop counts", () => {
    expect(loadConfig(base).TRUST_PROXY).toBe(false);
    expect(parseTrustProxy("1")).toBe(1);
    expect(parseTrustProxy("0")).toBe(false);
    expect(parseTrustProxy("TRUE")).toBe(true);
  });

  it("rejects anything else", () => {
    expect(() => parseTrustProxy("yes")).toThrow(/TRUST_PROXY/);
  });
});
