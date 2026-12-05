import { z } from "zod";
import type { Citation } from "../db/models.js";
import type { SearchHit } from "../retrieval/vectorStore.js";
import type { Llm } from "./llm.js";
import { ANSWER_SCHEMA, ANSWER_SYSTEM, buildAnswerPrompt, buildCondensePrompt, CONDENSE_SYSTEM, REFUSAL, type HistoryTurn } from "./prompts.js";

export interface GroundedAnswer {
  found: boolean;
  answer: string;
  citations: Citation[];
}

const ModelAnswer = z.object({
  found: z.boolean(),
  answer: z.string(),
  citations: z.array(z.number().int()),
});

const SNIPPET_CHARS = 240;

/** Rewrites a follow-up into a standalone question. Falls back to the original on any failure. */
export async function condenseQuestion(
  llm: Llm,
  history: HistoryTurn[],
  question: string,
  log?: (msg: string, err?: unknown) => void,
): Promise<string> {
  if (history.length === 0) return question;
  try {
    const rewritten = await llm.generateText({ system: CONDENSE_SYSTEM, prompt: buildCondensePrompt(history, question) });
    return rewritten.length > 0 && rewritten.length <= 1000 ? rewritten : question;
  } catch (err) {
    log?.("Question condensing failed; using original question", err);
    return question;
  }
}

/** Maps cited source numbers to citation records: drops out-of-range numbers, dedupes, keeps order. */
export function mapCitations(numbers: number[], hits: SearchHit[]): Citation[] {
  const seen = new Set<number>();
  const citations: Citation[] = [];
  for (const n of numbers) {
    const hit = hits[n - 1];
    if (!hit || seen.has(n)) continue;
    seen.add(n);
    const c: Citation = {
      n,
      docId: hit.docId,
      filename: hit.filename,
      snippet: hit.text.length > SNIPPET_CHARS ? `${hit.text.slice(0, SNIPPET_CHARS)}…` : hit.text,
    };
    if (hit.page !== undefined) c.page = hit.page;
    if (hit.section) c.section = hit.section;
    citations.push(c);
  }
  return citations.sort((a, b) => a.n - b.n);
}

const refusal = (): GroundedAnswer => ({ found: false, answer: REFUSAL, citations: [] });

/**
 * Answers from retrieved chunks only. The refusal decision is made here in code:
 * no hits, found=false, or an answer with no valid citations all produce the fixed refusal.
 */
export async function generateAnswer(
  llm: Llm,
  hits: SearchHit[],
  history: HistoryTurn[],
  question: string,
): Promise<GroundedAnswer> {
  if (hits.length === 0) return refusal();

  const raw = await llm.generateJson({
    system: ANSWER_SYSTEM,
    prompt: buildAnswerPrompt(hits, history, question),
    schema: ANSWER_SCHEMA,
  });
  const parsed = ModelAnswer.safeParse(raw);
  if (!parsed.success) throw new Error("Model returned an invalid answer shape");

  const { found, answer, citations } = parsed.data;
  if (!found || !answer.trim()) return refusal();

  const mapped = mapCitations(citations, hits);
  if (mapped.length === 0) return refusal(); // uncited answers are not grounded

  return { found: true, answer: answer.trim(), citations: mapped };
}
