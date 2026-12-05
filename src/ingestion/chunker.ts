import type { Chunk, Segment } from "./types.js";

export interface ChunkOptions {
  /** Max characters per chunk. */
  maxChars: number;
  /** Target characters of trailing context repeated at the start of the next chunk. */
  overlap: number;
}

export const DEFAULT_CHUNK_OPTIONS: ChunkOptions = { maxChars: 1000, overlap: 150 };

/**
 * Split points from coarsest to finest. Each regex is a lookbehind, so the separator stays
 * attached to the end of the preceding piece and `pieces.join("")` reproduces the input.
 */
const SEPARATORS: RegExp[] = [
  /(?<=\n\n)/, // paragraphs
  /(?<=\n)/, // lines
  /(?<=[.!?]\s)/, // sentences
  /(?<=\s)/, // words
];

/** Breaks text into pieces no longer than maxChars, preferring the coarsest separator that works. */
function splitIntoPieces(text: string, maxChars: number, level = 0): string[] {
  if (text.length <= maxChars) return [text];

  const separator = SEPARATORS[level];
  if (!separator) {
    // No natural boundary left (e.g. a very long token): hard cut.
    const slices: string[] = [];
    for (let i = 0; i < text.length; i += maxChars) slices.push(text.slice(i, i + maxChars));
    return slices;
  }

  return text
    .split(separator)
    .filter((p) => p.length > 0)
    .flatMap((p) => (p.length <= maxChars ? [p] : splitIntoPieces(p, maxChars, level + 1)));
}

/** Greedily packs pieces into chunks of at most maxChars, carrying ~overlap chars of tail forward. */
function mergePieces(pieces: string[], { maxChars, overlap }: ChunkOptions): string[] {
  const chunks: string[] = [];
  let window: string[] = [];
  let windowLen = 0;

  for (const piece of pieces) {
    if (windowLen + piece.length > maxChars && window.length > 0) {
      chunks.push(window.join(""));
      // Drop pieces from the front until what's left fits the overlap budget and leaves room.
      while (window.length > 0 && (windowLen > overlap || windowLen + piece.length > maxChars)) {
        windowLen -= window.shift()!.length;
      }
    }
    window.push(piece);
    windowLen += piece.length;
  }
  if (window.length > 0) chunks.push(window.join(""));

  return chunks.map((c) => c.trim()).filter((c) => c.length > 0);
}

export function splitText(text: string, options: ChunkOptions = DEFAULT_CHUNK_OPTIONS): string[] {
  if (options.overlap >= options.maxChars) throw new Error("overlap must be smaller than maxChars");
  return mergePieces(splitIntoPieces(text, options.maxChars), options);
}

/**
 * Chunks each segment independently (chunks never span pages or sections, so citations stay
 * accurate) and numbers chunks sequentially across the whole document.
 */
export function chunkSegments(segments: Segment[], options: ChunkOptions = DEFAULT_CHUNK_OPTIONS): Chunk[] {
  const chunks: Chunk[] = [];
  for (const segment of segments) {
    for (const text of splitText(segment.text, options)) {
      const chunk: Chunk = { text, chunkIndex: chunks.length };
      if (segment.page !== undefined) chunk.page = segment.page;
      if (segment.section !== undefined) chunk.section = segment.section;
      chunks.push(chunk);
    }
  }
  return chunks;
}
