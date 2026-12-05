import { GoogleGenAI, type HttpOptions } from "@google/genai";
import type { Llm } from "./llm.js";

/**
 * Per-call time budgets. The SDK defaults (5 attempts, backoff up to 60s, no timeout) can hang
 * a request for minutes when Gemini is overloaded, so each call gets an explicit limit:
 * - condense: 1 attempt, 10s. It is optional; on failure the original question is used.
 * - answer:   2 attempts, 20s each, short backoff. Worst case for a follow-up is about 50s.
 */
export const CONDENSE_HTTP: HttpOptions = { timeout: 10_000, retryOptions: { attempts: 1 } };
export const ANSWER_HTTP: HttpOptions = {
  timeout: 20_000,
  retryOptions: { attempts: 2, initialDelay: 1, maxDelay: 2 },
};

export class GeminiLlm implements Llm {
  private readonly ai: GoogleGenAI;

  constructor(apiKey: string, private readonly model: string) {
    this.ai = new GoogleGenAI({ apiKey, httpOptions: ANSWER_HTTP });
  }

  async generateText({ system, prompt, temperature = 0 }: { system: string; prompt: string; temperature?: number }) {
    const res = await this.ai.models.generateContent({
      model: this.model,
      contents: prompt,
      config: { systemInstruction: system, temperature, httpOptions: CONDENSE_HTTP },
    });
    const text = res.text?.trim();
    if (!text) throw new Error("Gemini returned an empty response");
    return text;
  }

  async generateJson({ system, prompt, schema, temperature = 0.2 }: { system: string; prompt: string; schema: object; temperature?: number }) {
    const res = await this.ai.models.generateContent({
      model: this.model,
      contents: prompt,
      config: {
        systemInstruction: system,
        temperature,
        responseMimeType: "application/json",
        responseJsonSchema: schema,
        httpOptions: ANSWER_HTTP,
      },
    });
    const text = res.text;
    if (!text) throw new Error("Gemini returned an empty response");
    return JSON.parse(text) as unknown;
  }
}
