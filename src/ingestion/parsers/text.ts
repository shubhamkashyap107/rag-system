import type { Segment } from "../types.js";

/** Normalises line endings, strips trailing spaces and collapses 3+ blank lines. */
export function normalizeText(text: string): string {
  return text
    .replace(/\r\n?/g, "\n")
    .replace(/\u0000/g, "")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export function parsePlainText(buffer: Buffer): Segment[] {
  const text = normalizeText(buffer.toString("utf8"));
  return text ? [{ text }] : [];
}

const HEADING = /^(#{1,6})\s+(.+?)\s*#*\s*$/;
const FENCE = /^\s*(```|~~~)/;

/**
 * Splits Markdown at ATX headings (`#`..`######`), ignoring `#` lines inside fenced code.
 * Each segment carries its heading path ("H1 > H2") as `section`; headings stay in the text
 * so the chunk is self-describing for retrieval.
 */
export function parseMarkdown(buffer: Buffer): Segment[] {
  const lines = normalizeText(buffer.toString("utf8")).split("\n");
  const segments: Segment[] = [];
  const path: string[] = [];
  let current: string[] = [];
  let inFence = false;

  const flush = () => {
    const text = current.join("\n").trim();
    if (text) {
      const section = path.filter(Boolean).join(" > ");
      segments.push(section ? { text, section } : { text });
    }
    current = [];
  };

  for (const line of lines) {
    if (FENCE.test(line)) inFence = !inFence;
    const match = inFence ? null : HEADING.exec(line);
    if (match) {
      flush();
      const level = match[1]!.length;
      path.length = level - 1; // drop deeper/equal levels
      path[level - 1] = match[2]!;
    }
    current.push(line);
  }
  flush();
  return segments;
}
