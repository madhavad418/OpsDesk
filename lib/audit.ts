import { Types } from "mongoose";
import { dbConnect } from "./db";
import { AuditLog } from "./models";

export interface AuditInput {
  projectId?: Types.ObjectId | string;
  actorId?: Types.ObjectId | string;
  actorName: string;
  actorRole?: string;
  action: string;
  entity: string;
  entityId?: string;
  summary: string;
  meta?: Record<string, unknown>;
  ip?: string;
}

/** Fire-and-forget audit write. Never throws — auditing must not break the app,
 *  but failures are logged loudly for operators. */
export async function logAudit(input: AuditInput): Promise<void> {
  try {
    await dbConnect();
    await AuditLog.create(input);
  } catch (err) {
    console.error("[audit] failed to write audit log:", err, input.action);
  }
}
