import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getDb } from "@/lib/db/client";
import { requirePermission } from "@/lib/auth/session";
import { REQUEST_TYPE_MAP, REQUEST_TYPES } from "@/lib/requests/constants";
import { writeAuditLog } from "@/lib/audit/logger";
import { handleApiError } from "@/lib/api/error";

export const dynamic = "force-dynamic";

const proxySchema = z.object({
  requestWindowId: z.string().uuid(),
  staffId: z.string().uuid(),
  targetDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "対象日は YYYY-MM-DD 形式で指定してください。"),
  requestType: z.enum(REQUEST_TYPES),
  startMinute: z.number().int().min(0).max(1439).nullable().optional().default(null),
  endMinute: z.number().int().min(1).max(1440).nullable().optional().default(null),
  priorityMode: z.enum(["hard_mandatory", "soft_preferred"]),
  initialStatus: z.enum(["submitted", "approved"]).default("approved"),
  reason: z.string().trim().max(300).optional().default(""),
  decisionNote: z.string().trim().max(300).optional().default("管理者による代理入力"),
});

/**
 * 管理者によるスタッフ代理希望登録
 */
export async function POST(req: NextRequest) {
  try {
    const user = await requirePermission("requests:approve");
    if (!user.worksiteId) {
      return NextResponse.json({ error: "拠点が未設定です。" }, { status: 400 });
    }
    const parsed = proxySchema.parse(await req.json());
    const db = await getDb();

    const [winRes, staffRes] = await Promise.all([
      db.query<{ id: string; target_year: number; target_month: number }>(
        `SELECT id, target_year, target_month FROM request_windows WHERE id = $1 AND worksite_id = $2 LIMIT 1`,
        [parsed.requestWindowId, user.worksiteId]
      ),
      db.query<{ id: string; full_name: string }>(
        `SELECT id, full_name FROM staff WHERE id = $1 AND organization_id = $2 LIMIT 1`,
        [parsed.staffId, user.organizationId]
      ),
    ]);
    const win = winRes.rows[0];
    const st = staffRes.rows[0];
    if (!win) {
      return NextResponse.json({ error: "対象の希望受付期間が見つかりません。" }, { status: 404 });
    }
    if (!st) {
      return NextResponse.json({ error: "対象のスタッフが見つかりません。" }, { status: 404 });
    }

    const prefix = `${win.target_year}-${String(win.target_month).padStart(2, "0")}-`;
    if (!parsed.targetDate.startsWith(prefix)) {
      return NextResponse.json(
        { error: `${win.target_year}年${win.target_month}月の日付を指定してください。` },
        { status: 400 }
      );
    }

    const meta = REQUEST_TYPE_MAP[parsed.requestType];
    if (
      meta.requiresTimeWindow &&
      (parsed.startMinute === null ||
        parsed.endMinute === null ||
        parsed.startMinute >= parsed.endMinute)
    ) {
      return NextResponse.json(
        { error: "指定時間帯のみ勤務可能の場合は正しい開始・終了時刻を指定してください。" },
        { status: 400 }
      );
    }

    const existingRes = await db.query<{ id: string; status: string }>(
      `SELECT id, status FROM availability_requests
       WHERE request_window_id = $1 AND staff_id = $2 AND target_date = $3 LIMIT 1`,
      [win.id, st.id, parsed.targetDate]
    );
    const existing = existingRes.rows[0];

    let reqId: string;
    if (existing) {
      await db.query(
        `UPDATE availability_requests
         SET request_type = $1, start_minute = $2, end_minute = $3,
             priority_mode = $4, status = $5, reason = $6,
             submitted_by_user_id = $7, submitted_at = NOW(),
             lock_version = lock_version + 1, updated_at = NOW()
         WHERE id = $8`,
        [
          parsed.requestType,
          meta.requiresTimeWindow ? parsed.startMinute : null,
          meta.requiresTimeWindow ? parsed.endMinute : null,
          parsed.priorityMode,
          parsed.initialStatus,
          parsed.reason,
          user.id,
          existing.id,
        ]
      );
      reqId = existing.id;
    } else {
      const ins = await db.query<{ id: string }>(
        `INSERT INTO availability_requests (
           request_window_id, staff_id, target_date, request_type,
           start_minute, end_minute, priority_mode, status, reason,
           submitted_by_user_id, submitted_at
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,NOW())
         RETURNING id`,
        [
          win.id,
          st.id,
          parsed.targetDate,
          parsed.requestType,
          meta.requiresTimeWindow ? parsed.startMinute : null,
          meta.requiresTimeWindow ? parsed.endMinute : null,
          parsed.priorityMode,
          parsed.initialStatus,
          parsed.reason,
          user.id,
        ]
      );
      reqId = ins.rows[0].id;
    }

    await db.query(
      `INSERT INTO request_decisions (
         availability_request_id, action, previous_status, new_status,
         decided_by_user_id, decision_note, override_payload_json
       ) VALUES ($1,'proxy_create',$2,$3,$4,$5,$6::jsonb)`,
      [
        reqId,
        existing?.status ?? null,
        parsed.initialStatus,
        user.id,
        parsed.decisionNote,
        JSON.stringify({
          requestType: parsed.requestType,
          priorityMode: parsed.priorityMode,
        }),
      ]
    );

    await writeAuditLog({
      organizationId: user.organizationId,
      actorUserId: user.id,
      action: "availability_request.proxy_create",
      entityType: "availability_request",
      entityId: reqId,
      summary: `${st.full_name}（${parsed.targetDate}）の希望「${meta.label}」を代理登録しました（状態:${parsed.initialStatus}）`,
      after: parsed,
    });

    return NextResponse.json({ id: reqId }, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}
