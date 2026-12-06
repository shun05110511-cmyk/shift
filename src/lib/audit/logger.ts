import { getDb } from "../db/client";

export interface AuditLogInput {
  organizationId: string;
  actorUserId: string | null;
  action: string;
  entityType: string;
  entityId?: string | null;
  summary: string;
  before?: unknown;
  after?: unknown;
  ipAddress?: string | null;
}

export async function writeAuditLog(input: AuditLogInput): Promise<void> {
  const db = await getDb();
  await db.query(
    `INSERT INTO audit_logs (
       organization_id, actor_user_id, action, entity_type, entity_id,
       summary, before_json, after_json, ip_address
     ) VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,$8::jsonb,$9)`,
    [
      input.organizationId,
      input.actorUserId,
      input.action,
      input.entityType,
      input.entityId ?? null,
      input.summary,
      input.before !== undefined ? JSON.stringify(input.before) : null,
      input.after !== undefined ? JSON.stringify(input.after) : null,
      input.ipAddress ?? null,
    ]
  );
}
