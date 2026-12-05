import path from "node:path";
import { unsupported } from "../../errors.js";
import type { Segment } from "../types.js";
import { parseDocx } from "./docx.js";
import { parsePdf } from "./pdf.js";
import { parseMarkdown, parsePlainText } from "./text.js";

type Parser = (buffer: Buffer) => Segment[] | Promise<Segment[]>;

const PARSERS: Record<string, { parser: Parser; mimeType: string }> = {
  ".pdf": { parser: parsePdf, mimeType: "application/pdf" },
  ".docx": {
    parser: parseDocx,
    mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  },
  ".md": { parser: parseMarkdown, mimeType: "text/markdown" },
  ".markdown": { parser: parseMarkdown, mimeType: "text/markdown" },
  ".txt": { parser: parsePlainText, mimeType: "text/plain" },
};

export const SUPPORTED_EXTENSIONS = Object.keys(PARSERS);

export function fileExtension(filename: string): string {
  return path.extname(filename).toLowerCase();
}

/** MIME type we record for a file, derived from its extension (client-sent types are not trusted). */
export function mimeTypeFor(filename: string): string {
  const entry = PARSERS[fileExtension(filename)];
  if (!entry) throw unsupported(`Unsupported file type. Allowed: ${SUPPORTED_EXTENSIONS.join(", ")}`);
  return entry.mimeType;
}

export async function parseFile(buffer: Buffer, filename: string): Promise<Segment[]> {
  const entry = PARSERS[fileExtension(filename)];
  if (!entry) throw unsupported(`Unsupported file type. Allowed: ${SUPPORTED_EXTENSIONS.join(", ")}`);
  return entry.parser(buffer);
}
