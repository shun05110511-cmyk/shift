import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getStore } from "@/lib/db/store";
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

interface RequestWindowRecord {
  id: string;
  worksite_id: string;
  target_year: number;
  target_month: number;
}

interface StaffRecord {
  id: string;
  organization_id: string;
  full_name: string;
}

interface AvailabilityRequestRecord {
  id: string;
  request_window_id: string;
  staff_id: string;
  target_date: string;
  status: string;
  lock_version: number;
}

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
    const meta = REQUEST_TYPE_MAP[parsed.requestType];

    const store = await getStore();
    const result = await store.mutate((tx) => {
      const win = tx.byId<RequestWindowRecord>("request_windows", parsed.requestWindowId);
      const st = tx.byId<StaffRecord>("staff", parsed.staffId);
      if (!win || win.worksite_id !== user.worksiteId) {
        return { error: "win_not_found" as const };
      }
      if (!st || st.organization_id !== user.organizationId) {
        return { error: "staff_not_found" as const };
      }

      const prefix = `${win.target_year}-${String(win.target_month).padStart(2, "0")}-`;
      if (!parsed.targetDate.startsWith(prefix)) {
        return {
          error: "bad_date" as const,
          targetYear: win.target_year,
          targetMonth: win.target_month,
        };
      }

      if (
        meta.requiresTimeWindow &&
        (parsed.startMinute === null ||
          parsed.endMinute === null ||
          parsed.startMinute >= parsed.endMinute)
      ) {
        return { error: "bad_time" as const };
      }

      const existing = tx.find<AvailabilityRequestRecord>(
        "availability_requests",
        (ar) =>
          ar.request_window_id === win.id &&
          ar.staff_id === st.id &&
          String(ar.target_date) === parsed.targetDate
      );

      const nowIso = new Date().toISOString();
      let reqId: string;
      if (existing) {
        tx.update("availability_requests", existing.id, {
          request_type: parsed.requestType,
          start_minute: meta.requiresTimeWindow ? parsed.startMinute : null,
          end_minute: meta.requiresTimeWindow ? parsed.endMinute : null,
          priority_mode: parsed.priorityMode,
          status: parsed.initialStatus,
          reason: parsed.reason,
          is_proxy_input: true,
          submitted_by_user_id: user.id,
          submitted_at: nowIso,
          lock_version: Number(existing.lock_version ?? 1) + 1,
        });
        reqId = existing.id;
      } else {
        const ins = tx.insert("availability_requests", {
          request_window_id: win.id,
          staff_id: st.id,
          target_date: parsed.targetDate,
          request_type: parsed.requestType,
          start_minute: meta.requiresTimeWindow ? parsed.startMinute : null,
          end_minute: meta.requiresTimeWindow ? parsed.endMinute : null,
          priority_mode: parsed.priorityMode,
          status: parsed.initialStatus,
          reason: parsed.reason,
          is_post_deadline_change: false,
          is_proxy_input: true,
          submitted_by_user_id: user.id,
          submitted_at: nowIso,
          lock_version: 1,
        });
        reqId = ins.id;
      }

      tx.insert("request_decisions", {
        availability_request_id: reqId,
        action: "proxy_create",
        previous_status: existing?.status ?? null,
        new_status: parsed.initialStatus,
        decided_by_user_id: user.id,
        decision_note: parsed.decisionNote,
        decided_at: nowIso,
        override_payload_json: {
          requestType: parsed.requestType,
          priorityMode: parsed.priorityMode,
        },
      });

      return { error: null, reqId, staffFullName: st.full_name };
    });

    if (result.error === "win_not_found") {
      return NextResponse.json({ error: "対象の希望受付期間が見つかりません。" }, { status: 404 });
    }
    if (result.error === "staff_not_found") {
      return NextResponse.json({ error: "対象のスタッフが見つかりません。" }, { status: 404 });
    }
    if (result.error === "bad_date") {
      return NextResponse.json(
        { error: `${result.targetYear}年${result.targetMonth}月の日付を指定してください。` },
        { status: 400 }
      );
    }
    if (result.error === "bad_time") {
      return NextResponse.json(
        { error: "指定時間帯のみ勤務可能の場合は正しい開始・終了時刻を指定してください。" },
        { status: 400 }
      );
    }

    await writeAuditLog({
      organizationId: user.organizationId,
      actorUserId: user.id,
      action: "availability_request.proxy_create",
      entityType: "availability_request",
      entityId: result.reqId,
      summary: `${result.staffFullName}（${parsed.targetDate}）の希望「${meta.label}」を代理登録しました（状態:${parsed.initialStatus}）`,
      after: parsed,
    });

    return NextResponse.json({ id: result.reqId }, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}
