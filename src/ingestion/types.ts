/** A contiguous piece of a source document, before chunking. */
export interface Segment {
  text: string;
  /** 1-based PDF page number. */
  page?: number;
  /** Heading path for Markdown, e.g. "Billing > Refunds". */
  section?: string;
}

/** A retrievable unit stored in Qdrant. */
export interface Chunk {
  text: string;
  chunkIndex: number;
  page?: number;
  section?: string;
}
