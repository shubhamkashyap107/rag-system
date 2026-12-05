import { describe, expect, it, vi } from "vitest";

vi.mock("mammoth", () => ({
  default: { extractRawText: vi.fn(async () => ({ value: "Title\r\n\r\n\r\n\r\nBody text   \r\n", messages: [] })) },
}));

import { mimeTypeFor, parseFile } from "../src/ingestion/parsers/index.js";
import { normalizeText, parseMarkdown } from "../src/ingestion/parsers/text.js";
import { makePdf } from "./helpers/makePdf.js";

describe("normalizeText", () => {
  it("normalises line endings, trailing spaces and blank runs", () => {
    expect(normalizeText("a  \r\nb\r\n\r\n\r\n\r\nc\u0000")).toBe("a\nb\n\nc");
  });
});

describe("parseMarkdown", () => {
  it("splits by headings and tracks the heading path", () => {
    const md = "Preamble\n\n# Guide\nintro\n## Install\nsteps\n## Usage\nrun it\n# FAQ\nq&a";
    expect(parseMarkdown(Buffer.from(md))).toEqual([
      { text: "Preamble" },
      { text: "# Guide\nintro", section: "Guide" },
      { text: "## Install\nsteps", section: "Guide > Install" },
      { text: "## Usage\nrun it", section: "Guide > Usage" },
      { text: "# FAQ\nq&a", section: "FAQ" },
    ]);
  });

  it("ignores # lines inside fenced code blocks", () => {
    const md = "# Script\n```bash\n# not a heading\necho hi\n```";
    const segments = parseMarkdown(Buffer.from(md));
    expect(segments).toHaveLength(1);
    expect(segments[0]!.section).toBe("Script");
  });
});

describe("parseFile", () => {
  it("parses plain text", async () => {
    expect(await parseFile(Buffer.from("hello\n"), "notes.TXT")).toEqual([{ text: "hello" }]);
  });

  it("returns no segments for empty files", async () => {
    expect(await parseFile(Buffer.from("  \n "), "empty.txt")).toEqual([]);
  });

  it("parses PDFs page by page", async () => {
    const pdf = makePdf(["First page text", "Second page (with parens)"]);
    expect(await parseFile(pdf, "doc.pdf")).toEqual([
      { text: "First page text", page: 1 },
      { text: "Second page (with parens)", page: 2 },
    ]);
  });

  it("parses DOCX via mammoth and normalises the result", async () => {
    expect(await parseFile(Buffer.from("fake"), "report.docx")).toEqual([{ text: "Title\n\nBody text" }]);
  });

  it("rejects unsupported extensions with a 415", async () => {
    await expect(parseFile(Buffer.from("x"), "image.png")).rejects.toMatchObject({ status: 415 });
    expect(() => mimeTypeFor("archive.zip")).toThrow(/Unsupported/);
  });

  it("derives MIME type from the extension", () => {
    expect(mimeTypeFor("a.md")).toBe("text/markdown");
    expect(mimeTypeFor("a.PDF")).toBe("application/pdf");
  });
});
