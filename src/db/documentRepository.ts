import { isValidObjectId } from "mongoose";
import { DocumentModel, type DocumentRecord } from "./models.js";

/** Plain view of a document record as returned by the API. */
export interface DocumentInfo {
  id: string;
  filename: string;
  mimeType: string;
  size: number;
  sha256: string;
  status: DocumentRecord["status"];
  chunkCount: number;
  error?: string;
  uploadedBy: string;
  createdAt: Date;
  updatedAt: Date;
}

export type NewDocument = Pick<DocumentInfo, "filename" | "mimeType" | "size" | "sha256" | "uploadedBy">;

/** Storage seam for document metadata, so ingestion can be unit-tested with an in-memory fake. */
export interface DocumentRepository {
  create(doc: NewDocument): Promise<DocumentInfo>;
  findById(id: string): Promise<DocumentInfo | null>;
  findBySha256(sha256: string): Promise<DocumentInfo | null>;
  list(): Promise<DocumentInfo[]>;
  markReady(id: string, chunkCount: number): Promise<void>;
  markFailed(id: string, error: string): Promise<void>;
  delete(id: string): Promise<void>;
  /** Marks uploads left "processing" by a crash/restart as failed; returns how many. */
  failStaleProcessing(): Promise<number>;
}

/** Thrown by create() when another document already has the same content hash. */
export class DuplicateDocumentError extends Error {
  constructor() {
    super("Duplicate document");
  }
}

function toInfo(d: DocumentRecord): DocumentInfo {
  const info: DocumentInfo = {
    id: d._id.toString(),
    filename: d.filename,
    mimeType: d.mimeType,
    size: d.size,
    sha256: d.sha256,
    status: d.status,
    chunkCount: d.chunkCount,
    uploadedBy: d.uploadedBy,
    createdAt: d.createdAt,
    updatedAt: d.updatedAt,
  };
  if (d.error) info.error = d.error;
  return info;
}

export class MongoDocumentRepository implements DocumentRepository {
  async create(doc: NewDocument): Promise<DocumentInfo> {
    try {
      const created = await DocumentModel.create({ ...doc, status: "processing", chunkCount: 0 });
      return toInfo(created.toObject());
    } catch (err) {
      if ((err as { code?: number }).code === 11000) throw new DuplicateDocumentError();
      throw err;
    }
  }

  async findById(id: string): Promise<DocumentInfo | null> {
    if (!isValidObjectId(id)) return null;
    const d = await DocumentModel.findById(id).lean<DocumentRecord>();
    return d ? toInfo(d) : null;
  }

  async findBySha256(sha256: string): Promise<DocumentInfo | null> {
    const d = await DocumentModel.findOne({ sha256 }).lean<DocumentRecord>();
    return d ? toInfo(d) : null;
  }

  async list(): Promise<DocumentInfo[]> {
    const docs = await DocumentModel.find().sort({ createdAt: -1 }).lean<DocumentRecord[]>();
    return docs.map(toInfo);
  }

  async markReady(id: string, chunkCount: number): Promise<void> {
    await DocumentModel.updateOne({ _id: id }, { $set: { status: "ready", chunkCount }, $unset: { error: 1 } });
  }

  async markFailed(id: string, error: string): Promise<void> {
    await DocumentModel.updateOne({ _id: id }, { $set: { status: "failed", error, chunkCount: 0 } });
  }

  async delete(id: string): Promise<void> {
    if (!isValidObjectId(id)) return;
    await DocumentModel.deleteOne({ _id: id });
  }

  async failStaleProcessing(): Promise<number> {
    const res = await DocumentModel.updateMany(
      { status: "processing" },
      { $set: { status: "failed", error: "Upload was interrupted (server restarted); please re-upload" } },
    );
    return res.modifiedCount;
  }
}
