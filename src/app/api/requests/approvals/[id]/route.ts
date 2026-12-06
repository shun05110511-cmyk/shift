import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getDb } from "@/lib/db/client";
import { requirePermission } from "@/lib/auth/session";
import { REQUEST_TYPES, type RequestStatus } from "@/lib/requests/constants";
import { writeAuditLog } from "@/lib/audit/logger";
import { handleApiError } from "@/lib/api/error";

export const dynamic = "force-dynamic";

const decisionSchema = z.object({
  action: z.enum(["approve", "partial_approve", "return", "reject", "modify"]),
  priorityMode: z.enum(["hard_mandatory", "soft_preferred"]).optional(),
  requestType: z.enum(REQUEST_TYPES).optional(),
  startMinute: z.number().int().min(0).max(1439).nullable().optional(),
  endMinute: z.number().int().min(1).max(1440).nullable().optional(),
  decisionNote: z.string().trim().max(400).optional().default(""),
  lockVersion: z.number().int().min(1),
});

const ACTION_TO_STATUS: Record<
  Exclude<z.infer<typeof decisionSchema>["action"], "modify">,
  RequestStatus
> = {
  approve: "approved",
  partial_approve: "partially_approved",
  return: "returned",
  reject: "rejected",
};

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const user = await requirePermission("requests:approve");
    const { id } = await context.params;
    const parsed = decisionSchema.parse(await req.json());
    const db = await getDb();

    const existingRes = await db.query<{
      id: string;
      staff_name: string;
      target_date: string;
      request_type: string;
      start_minute: number | null;
      end_minute: number | null;
      priority_mode: string;
      status: RequestStatus;
      lock_version: number;
    }>(
      `SELECT ar.id, s.full_name AS staff_name, ar.target_date::text AS target_date,
              ar.request_type, ar.start_minute, ar.end_minute, ar.priority_mode,
              ar.status, ar.lock_version
       FROM availability_requests ar
       JOIN staff s ON s.id = ar.staff_id
       WHERE ar.id = $1 AND s.organization_id = $2
       LIMIT 1`,
      [id, user.organizationId]
    );
    const existing = existingRes.rows[0];
    if (!existing) {
      return NextResponse.json({ error: "対象の希望申請が見つかりません。" }, { status: 404 });
    }
    if (existing.lock_version !== parsed.lockVersion) {
      return NextResponse.json(
        {
          error: "他の管理者がこの希望申請を更新しました。画面を再読み込みしてください。",
          code: "OPTIMISTIC_LOCK_CONFLICT",
        },
        { status: 409 }
      );
    }

    const nextStatus: RequestStatus =
      parsed.action === "modify" ? existing.status : ACTION_TO_STATUS[parsed.action];
    const nextRequestType = parsed.requestType ?? existing.request_type;
    const nextPriority = parsed.priorityMode ?? existing.priority_mode;
    const nextStart =
      parsed.startMinute !== undefined ? parsed.startMinute : existing.start_minute;
    const nextEnd =
      parsed.endMinute !== undefined ? parsed.endMinute : existing.end_minute;

    const upd = await db.query<{ lock_version: number }>(
      `UPDATE availability_requests
       SET status = $1,
           request_type = $2,
           priority_mode = $3,
           start_minute = $4,
           end_minute = $5,
           lock_version = lock_version + 1,
           updated_at = NOW()
       WHERE id = $6 AND lock_version = $7
       RETURNING lock_version`,
      [
        nextStatus,
        nextRequestType,
        nextPriority,
        nextStart,
        nextEnd,
        id,
        parsed.lockVersion,
      ]
    );
    if (upd.rows.length === 0) {
      return NextResponse.json({ error: "同時編集が競合しました。" }, { status: 409 });
    }

    await db.query(
      `INSERT INTO request_decisions (
         availability_request_id, action, previous_status, new_status,
         decided_by_user_id, decision_note, override_payload_json
       ) VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb)`,
      [
        id,
        parsed.action,
        existing.status,
        nextStatus,
        user.id,
        parsed.decisionNote,
        JSON.stringify({
          requestType: nextRequestType,
          priorityMode: nextPriority,
          startMinute: nextStart,
          endMinute: nextEnd,
        }),
      ]
    );

    await writeAuditLog({
      organizationId: user.organizationId,
      actorUserId: user.id,
      action: `availability_request.${parsed.action}`,
      entityType: "availability_request",
      entityId: id,
      summary: `${existing.staff_name}（${existing.target_date}）の希望を「${parsed.action}（状態:${nextStatus} / 強制力:${nextPriority}）」処理しました`,
      before: { status: existing.status, priorityMode: existing.priority_mode },
      after: { status: nextStatus, priorityMode: nextPriority, note: parsed.decisionNote },
    });

    return NextResponse.json({
      ok: true,
      status: nextStatus,
      priorityMode: nextPriority,
      lockVersion: upd.rows[0].lock_version,
    });
  } catch (err) {
    return handleApiError(err);
  }
}
