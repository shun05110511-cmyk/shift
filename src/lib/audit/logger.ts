import { getStore } from "../db/store";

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
  const store = await getStore();
  await store.mutate((tx) => {
    tx.insert("audit_logs", {
      organization_id: input.organizationId,
      actor_user_id: input.actorUserId,
      action: input.action,
      entity_type: input.entityType,
      entity_id: input.entityId ?? null,
      summary: input.summary,
      before_json: input.before !== undefined ? input.before : null,
      after_json: input.after !== undefined ? input.after : null,
      ip_address: input.ipAddress ?? null,
    });
  });
}
