/** Minimal LLM seam: the chat pipeline depends on this, tests substitute a fake. */
export interface Llm {
  generateText(req: { system: string; prompt: string; temperature?: number }): Promise<string>;
  /** Returns the model's JSON output parsed (not yet validated; callers validate with zod). */
  generateJson(req: { system: string; prompt: string; schema: object; temperature?: number }): Promise<unknown>;
}
