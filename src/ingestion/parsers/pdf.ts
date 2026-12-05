import { createRequire } from "node:module";
import path from "node:path";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import type { Segment } from "../types.js";
import { normalizeText } from "./text.js";

// pdf.js needs its bundled font and CMap data for non-embedded fonts and CJK text.
const pdfjsRoot = path.dirname(createRequire(import.meta.url).resolve("pdfjs-dist/package.json"));
const standardFontDataUrl = path.join(pdfjsRoot, "standard_fonts") + path.sep;
const cMapUrl = path.join(pdfjsRoot, "cmaps") + path.sep;

/** Extracts text page by page so citations can point to a page number. */
export async function parsePdf(buffer: Buffer): Promise<Segment[]> {
  const loadingTask = getDocument({
    data: new Uint8Array(buffer),
    standardFontDataUrl,
    cMapUrl,
    cMapPacked: true,
    disableFontFace: true,
  });

  try {
    const pdf = await loadingTask.promise;
    const segments: Segment[] = [];
    for (let pageNum = 1; pageNum <= pdf.numPages; pageNum++) {
      const page = await pdf.getPage(pageNum);
      const content = await page.getTextContent();
      let raw = "";
      for (const item of content.items) {
        if ("str" in item) raw += item.str + (item.hasEOL ? "\n" : "");
      }
      const text = normalizeText(raw);
      if (text) segments.push({ text, page: pageNum });
      page.cleanup();
    }
    return segments;
  } finally {
    await loadingTask.destroy();
  }
}
