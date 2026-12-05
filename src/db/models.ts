import { Schema, model, type Types } from "mongoose";

export type DocumentStatus = "processing" | "ready" | "failed";

export interface DocumentRecord {
  _id: Types.ObjectId;
  filename: string;
  mimeType: string;
  size: number;
  sha256: string;
  status: DocumentStatus;
  chunkCount: number;
  error?: string;
  uploadedBy: string;
  createdAt: Date;
  updatedAt: Date;
}

const documentSchema = new Schema<DocumentRecord>(
  {
    filename: { type: String, required: true },
    mimeType: { type: String, required: true },
    size: { type: Number, required: true },
    sha256: { type: String, required: true, unique: true },
    status: { type: String, enum: ["processing", "ready", "failed"], required: true },
    chunkCount: { type: Number, default: 0 },
    error: { type: String },
    uploadedBy: { type: String, required: true },
  },
  { timestamps: true },
);

export const DocumentModel = model<DocumentRecord>("Document", documentSchema, "documents");

export interface Citation {
  n: number;
  docId: string;
  filename: string;
  page?: number;
  section?: string;
  snippet: string;
}

export interface SessionRecord {
  _id: Types.ObjectId;
  tokenHash: string;
  createdAt: Date;
  updatedAt: Date;
}

export const SessionModel = model<SessionRecord>(
  "Session",
  new Schema<SessionRecord>({ tokenHash: { type: String, required: true } }, { timestamps: true }),
  "sessions",
);

export interface MessageRecord {
  _id: Types.ObjectId;
  sessionId: Types.ObjectId;
  role: "user" | "assistant";
  content: string;
  citations: Citation[];
  createdAt: Date;
}

const citationSchema = new Schema<Citation>(
  {
    n: Number,
    docId: String,
    filename: String,
    page: Number,
    section: String,
    snippet: String,
  },
  { _id: false },
);

export const MessageModel = model<MessageRecord>(
  "Message",
  new Schema<MessageRecord>(
    {
      sessionId: { type: Schema.Types.ObjectId, required: true, index: true },
      role: { type: String, enum: ["user", "assistant"], required: true },
      content: { type: String, required: true },
      citations: { type: [citationSchema], default: [] },
    },
    { timestamps: { createdAt: true, updatedAt: false } },
  ),
  "messages",
);

export type AuditAction = "document.upload" | "document.delete" | "auth.failed";

export interface AuditRecord {
  _id: Types.ObjectId;
  actor: string;
  action: AuditAction;
  docId?: string;
  filename?: string;
  ip?: string;
  userAgent?: string;
  outcome: "success" | "failure";
  detail?: string;
  createdAt: Date;
}

export const AuditLogModel = model<AuditRecord>(
  "AuditLog",
  new Schema<AuditRecord>(
    {
      actor: { type: String, required: true },
      action: { type: String, required: true },
      docId: String,
      filename: String,
      ip: String,
      userAgent: String,
      outcome: { type: String, enum: ["success", "failure"], required: true },
      detail: String,
    },
    { timestamps: { createdAt: true, updatedAt: false } },
  ).index({ createdAt: -1 }),
  "audit_logs",
);
