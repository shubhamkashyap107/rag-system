import { beforeEach, describe, expect, it } from "vitest";
import { condenseQuestion, generateAnswer, mapCitations } from "../src/llm/answer.js";
import { REFUSAL } from "../src/llm/prompts.js";
import { FakeLlm, hit } from "./helpers/fakes.js";

let llm: FakeLlm;
beforeEach(() => {
  llm = new FakeLlm();
});

describe("mapCitations", () => {
  it("drops out-of-range numbers, dedupes and sorts", () => {
    const hits = [hit(1, { page: 2 }), hit(2, { section: "S" })];
    expect(mapCitations([2, 0, 5, 2, 1, -1], hits)).toEqual([
      { n: 1, docId: "d1", filename: "file1.pdf", page: 2, snippet: "chunk text 1" },
      { n: 2, docId: "d2", filename: "file2.pdf", section: "S", snippet: "chunk text 2" },
    ]);
  });

  it("truncates long snippets", () => {
    const [c] = mapCitations([1], [hit(1, { text: "x".repeat(500) })]);
    expect(c!.snippet).toHaveLength(241);
    expect(c!.snippet.endsWith("…")).toBe(true);
  });
});

describe("generateAnswer", () => {
  it("refuses without calling the LLM when there are no hits", async () => {
    expect(await generateAnswer(llm, [], [], "q")).toEqual({ found: false, answer: REFUSAL, citations: [] });
    expect(llm.jsonCalls).toHaveLength(0);
  });

  it("returns a cited answer", async () => {
    llm.jsonResponses.push({ found: true, answer: " Refunds take 5 days [1]. ", citations: [1] });
    const res = await generateAnswer(llm, [hit(1)], [], "refunds?");
    expect(res).toMatchObject({ found: true, answer: "Refunds take 5 days [1]." });
    expect(res.citations.map((c) => c.docId)).toEqual(["d1"]);
  });

  it("refuses when the model says not found", async () => {
    llm.jsonResponses.push({ found: false, answer: "", citations: [] });
    expect((await generateAnswer(llm, [hit(1)], [], "q")).answer).toBe(REFUSAL);
  });

  it("refuses an answer that cites nothing valid", async () => {
    llm.jsonResponses.push({ found: true, answer: "Paris is the capital.", citations: [7] });
    expect(await generateAnswer(llm, [hit(1)], [], "q")).toMatchObject({ found: false, answer: REFUSAL });
  });

  it("throws on a malformed model response", async () => {
    llm.jsonResponses.push({ answer: 42 });
    await expect(generateAnswer(llm, [hit(1)], [], "q")).rejects.toThrow(/invalid answer shape/);
  });
});

describe("condenseQuestion", () => {
  it("skips the LLM when there is no history", async () => {
    expect(await condenseQuestion(llm, [], "q")).toBe("q");
    expect(llm.textCalls).toHaveLength(0);
  });

  it("uses the rewritten question", async () => {
    llm.textResponses.push("What is the refund policy for Pro?");
    expect(await condenseQuestion(llm, [{ role: "user", content: "Pro plan?" }], "and refunds?")).toBe(
      "What is the refund policy for Pro?",
    );
  });

  it("falls back to the original question when the LLM fails", async () => {
    llm.textResponses.push(new Error("timeout"));
    expect(await condenseQuestion(llm, [{ role: "user", content: "x" }], "orig")).toBe("orig");
  });
});
