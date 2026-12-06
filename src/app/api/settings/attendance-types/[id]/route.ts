import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getDb } from "@/lib/db/client";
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

    const db = await getDb();
    const existingRes = await db.query(
      `SELECT id, code, name, excel_symbol, is_active
       FROM attendance_types
       WHERE id = $1 AND worksite_id = $2
       LIMIT 1`,
      [id, user.worksiteId]
    );
    if (existingRes.rows.length === 0) {
      return NextResponse.json({ error: "対象の勤務区分が見つかりません。" }, { status: 404 });
    }

    await db.query(
      `UPDATE attendance_types
       SET name = $1,
           excel_symbol = $2,
           bg_color = $3,
           text_color = $4,
           default_start_minute = $5,
           default_end_minute = $6,
           default_break_minutes = $7,
           work_day_count_mode = $8,
           work_day_count_value = $9,
           work_time_count_mode = $10,
           counts_onsite = $11,
           counts_am = $12,
           counts_pm = $13,
           counts_mid = $14,
           is_leave_type = $15,
           display_priority = $16,
           is_active = $17,
           updated_at = NOW()
       WHERE id = $18 AND worksite_id = $19`,
      [
        parsed.name,
        parsed.excelSymbol,
        parsed.bgColor,
        parsed.textColor,
        parsed.defaultStartMinute,
        parsed.defaultEndMinute,
        parsed.defaultBreakMinutes,
        parsed.workDayCountMode,
        parsed.workDayCountValue,
        parsed.workTimeCountMode,
        parsed.countsOnsite,
        parsed.countsAm,
        parsed.countsPm,
        parsed.countsMid,
        parsed.isLeaveType,
        parsed.displayPriority,
        parsed.isActive,
        id,
        user.worksiteId,
      ]
    );

    await writeAuditLog({
      organizationId: user.organizationId,
      actorUserId: user.id,
      action: "attendance_type.update",
      entityType: "attendance_type",
      entityId: id,
      summary: `勤務区分「${parsed.name}（${parsed.excelSymbol}）」を更新しました`,
      before: existingRes.rows[0],
      after: parsed,
    });

    return NextResponse.json({ ok: true, id });
  } catch (err) {
    return handleApiError(err);
  }
}
