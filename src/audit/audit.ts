import { AuditLogModel, type AuditAction, type AuditRecord } from "../db/models.js";

export interface AuditEntry {
  actor: string;
  action: AuditAction;
  outcome: "success" | "failure";
  docId?: string;
  filename?: string;
  ip?: string;
  userAgent?: string;
  detail?: string;
}

export interface AuditView extends AuditEntry {
  createdAt: Date;
}

export interface AuditRepository {
  write(entry: AuditEntry): Promise<void>;
  recent(limit: number): Promise<AuditView[]>;
}

export class MongoAuditRepository implements AuditRepository {
  async write(entry: AuditEntry): Promise<void> {
    await AuditLogModel.create(entry);
  }

  async recent(limit: number): Promise<AuditView[]> {
    const rows = await AuditLogModel.find().sort({ createdAt: -1 }).limit(limit).lean<AuditRecord[]>();
    return rows.map(({ _id, ...rest }) => rest);
  }
}

/** Audit writes must never break the request they describe: failures are logged, not thrown. */
export function createAuditor(repo: AuditRepository, log: (msg: string, err?: unknown) => void) {
  return async (entry: AuditEntry): Promise<void> => {
    try {
      await repo.write(entry);
    } catch (err) {
      log(`Audit write failed for ${entry.action}`, err);
    }
  };
}

export type Auditor = ReturnType<typeof createAuditor>;
