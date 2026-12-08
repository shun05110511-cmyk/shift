import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getStore } from "@/lib/db/store";
import { requirePermission } from "@/lib/auth/session";
import { writeAuditLog } from "@/lib/audit/logger";
import { handleApiError } from "@/lib/api/error";

export const dynamic = "force-dynamic";

const updateAttendanceTypeSchema = z.object({
  name: z.string().trim().min(1, "勤務区分名を入力してください。").max(50),
  excelSymbol: z.string().trim().min(1, "Excel表示記号を入力してください。").max(10),
  bgColor: z.string().regex(/^#[0-9A-Fa-f]{6}$/),
  textColor: z.string().regex(/^#[0-9A-Fa-f]{6}$/),
  defaultStartMinute: z.number().int().min(0).max(1440).nullable(),
  defaultEndMinute: z.number().int().min(0).max(1440).nullable(),
  defaultBreakMinutes: z.number().int().min(0).max(480).default(0),
  workDayCountMode: z.enum(["full", "half", "none", "custom"]),
  workDayCountValue: z.number().min(0).max(2),
  workTimeCountMode: z.enum(["actual", "standard", "none"]),
  countsOnsite: z.boolean(),
  countsAm: z.boolean(),
  countsPm: z.boolean(),
  countsMid: z.boolean(),
  isLeaveType: z.boolean(),
  displayPriority: z.number().int().min(1).max(9999),
  isActive: z.boolean(),
});

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const user = await requirePermission("rules:write");
    if (!user.worksiteId) {
      return NextResponse.json({ error: "拠点が未設定です。" }, { status: 400 });
    }
    const { id } = await context.params;
    const parsed = updateAttendanceTypeSchema.parse(await req.json());
    if (
      parsed.defaultStartMinute !== null &&
      parsed.defaultEndMinute !== null &&
      parsed.defaultStartMinute >= parsed.defaultEndMinute
    ) {
      return NextResponse.json(
        { error: "標準終了時刻は標準開始時刻より後にしてください。" },
        { status: 400 }
      );
    }

    const store = await getStore();
    const before = await store.mutate((tx) => {
      const existing = tx.byId("attendance_types", id);
      if (!existing || existing.worksite_id !== user.worksiteId) {
        return null;
      }
      const prev = {
        id: existing.id,
        code: existing.code,
        name: existing.name,
        excel_symbol: existing.excel_symbol,
        is_active: existing.is_active,
      };
      tx.update("attendance_types", id, {
        name: parsed.name,
        excel_symbol: parsed.excelSymbol,
        bg_color: parsed.bgColor,
        text_color: parsed.textColor,
        default_start_minute: parsed.defaultStartMinute,
        default_end_minute: parsed.defaultEndMinute,
        default_break_minutes: parsed.defaultBreakMinutes,
        work_day_count_mode: parsed.workDayCountMode,
        work_day_count_value: parsed.workDayCountValue,
        work_time_count_mode: parsed.workTimeCountMode,
        counts_onsite: parsed.countsOnsite,
        counts_am: parsed.countsAm,
        counts_pm: parsed.countsPm,
        counts_mid: parsed.countsMid,
        is_leave_type: parsed.isLeaveType,
        display_priority: parsed.displayPriority,
        is_active: parsed.isActive,
      });
      return prev;
    });

    if (!before) {
      return NextResponse.json({ error: "対象の勤務区分が見つかりません。" }, { status: 404 });
    }

    await writeAuditLog({
      organizationId: user.organizationId,
      actorUserId: user.id,
      action: "attendance_type.update",
      entityType: "attendance_type",
      entityId: id,
      summary: `勤務区分「${parsed.name}（${parsed.excelSymbol}）」を更新しました`,
      before,
      after: parsed,
    });

    return NextResponse.json({ ok: true, id });
  } catch (err) {
    return handleApiError(err);
  }
}
