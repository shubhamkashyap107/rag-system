import { describe, expect, it } from "vitest";
import { chunkSegments, splitText } from "../src/ingestion/chunker.js";

const opts = { maxChars: 100, overlap: 30 };

describe("splitText", () => {
  it("returns short text as a single chunk", () => {
    expect(splitText("hello world", opts)).toEqual(["hello world"]);
  });

  it("never exceeds maxChars and never emits empty chunks", () => {
    const text = Array.from({ length: 50 }, (_, i) => `Sentence number ${i} is here.`).join(" ");
    const chunks = splitText(text, opts);
    expect(chunks.length).toBeGreaterThan(1);
    for (const c of chunks) {
      expect(c.length).toBeLessThanOrEqual(100);
      expect(c.trim().length).toBeGreaterThan(0);
    }
  });

  it("prefers paragraph boundaries", () => {
    const p1 = "a".repeat(60);
    const p2 = "b".repeat(60);
    expect(splitText(`${p1}\n\n${p2}`, opts)).toEqual([p1, p2]);
  });

  it("overlaps consecutive chunks", () => {
    const words = Array.from({ length: 80 }, (_, i) => `w${i}`).join(" ");
    const chunks = splitText(words, opts);
    for (let i = 1; i < chunks.length; i++) {
      const prevTail = chunks[i - 1]!.split(" ").slice(-2).join(" ");
      expect(chunks[i]!.startsWith(prevTail) || chunks[i]!.includes(prevTail)).toBe(true);
    }
  });

  it("covers all the content", () => {
    const words = Array.from({ length: 200 }, (_, i) => `w${i}`);
    const joined = splitText(words.join(" "), opts).join(" ");
    for (const w of words) expect(joined).toContain(w);
  });

  it("hard-cuts tokens longer than maxChars", () => {
    const chunks = splitText("x".repeat(250), opts);
    expect(chunks.every((c) => c.length <= 100)).toBe(true);
    expect(chunks.join("").replace(/\s/g, "").length).toBeGreaterThanOrEqual(250);
  });

  it("rejects overlap >= maxChars", () => {
    expect(() => splitText("x", { maxChars: 10, overlap: 10 })).toThrow();
  });
});

describe("chunkSegments", () => {
  it("keeps metadata per segment and numbers chunks across the document", () => {
    const chunks = chunkSegments(
      [
        { text: "page one text", page: 1 },
        { text: "Intro\n\nsection text", section: "Guide > Intro" },
      ],
      opts,
    );
    expect(chunks).toEqual([
      { text: "page one text", chunkIndex: 0, page: 1 },
      { text: "Intro\n\nsection text", chunkIndex: 1, section: "Guide > Intro" },
    ]);
  });

  it("never merges text across segments", () => {
    const chunks = chunkSegments([{ text: "A", page: 1 }, { text: "B", page: 2 }], opts);
    expect(chunks.map((c) => c.text)).toEqual(["A", "B"]);
  });
});
