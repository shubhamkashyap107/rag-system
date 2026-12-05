import mammoth from "mammoth";
import type { Segment } from "../types.js";
import { normalizeText } from "./text.js";

export async function parseDocx(buffer: Buffer): Promise<Segment[]> {
  const { value } = await mammoth.extractRawText({ buffer });
  const text = normalizeText(value);
  return text ? [{ text }] : [];
}
