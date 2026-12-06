import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getDb } from "@/lib/db/client";
import { requirePermission } from "@/lib/auth/session";
import { writeAuditLog } from "@/lib/audit/logger";
import { handleApiError } from "@/lib/api/error";

export const dynamic = "force-dynamic";

const attendanceTypeSchema = z.object({
  code: z
    .string()
    .trim()
    .min(1, "区分コードを入力してください。")
    .max(32)
    .regex(/^[A-Za-z0-9_-]+$/, "区分コードは半角英数字・ハイフン・アンダースコアで入力してください。"),
  name: z.string().trim().min(1, "勤務区分名を入力してください。").max(50),
  excelSymbol: z.string().trim().min(1, "Excel表示記号を入力してください。").max(10),
  bgColor: z.string().regex(/^#[0-9A-Fa-f]{6}$/, "背景色は #RRGGBB 形式で指定してください。"),
  textColor: z.string().regex(/^#[0-9A-Fa-f]{6}$/, "文字色は #RRGGBB 形式で指定してください。"),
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
  isLeaveType: z.boolean().default(false),
  displayPriority: z.number().int().min(1).max(9999).default(100),
  isActive: z.boolean().default(true),
});

export async function GET() {
  try {
    const user = await requirePermission("rules:read");
    if (!user.worksiteId) {
      return NextResponse.json({ attendanceTypes: [] });
    }
    const db = await getDb();
    const res = await db.query(
      `SELECT id, code, name, excel_symbol, bg_color, text_color,
              default_start_minute, default_end_minute, default_break_minutes,
              work_day_count_mode, work_day_count_value::float AS work_day_count_value,
              work_time_count_mode, counts_onsite, counts_am, counts_pm, counts_mid,
              is_leave_type, display_priority, is_active
       FROM attendance_types
       WHERE worksite_id = $1
       ORDER BY display_priority ASC, created_at ASC`,
      [user.worksiteId]
    );
    return NextResponse.json({ attendanceTypes: res.rows });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    const user = await requirePermission("rules:write");
    if (!user.worksiteId) {
      return NextResponse.json({ error: "拠点が未設定です。" }, { status: 400 });
    }
    const parsed = attendanceTypeSchema.parse(await req.json());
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
    const dup = await db.query(
      `SELECT id FROM attendance_types WHERE worksite_id = $1 AND UPPER(code) = UPPER($2) LIMIT 1`,
      [user.worksiteId, parsed.code]
    );
    if (dup.rows.length > 0) {
      return NextResponse.json(
        { error: `区分コード「${parsed.code}」は既に使用されています。` },
        { status: 409 }
      );
    }

    const inserted = await db.query<{ id: string }>(
      `INSERT INTO attendance_types (
         worksite_id, code, name, excel_symbol, bg_color, text_color,
         default_start_minute, default_end_minute, default_break_minutes,
         work_day_count_mode, work_day_count_value, work_time_count_mode,
         counts_onsite, counts_am, counts_pm, counts_mid, is_leave_type,
         display_priority, is_active
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19)
       RETURNING id`,
      [
        user.worksiteId,
        parsed.code.toUpperCase(),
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
      ]
    );

    await writeAuditLog({
      organizationId: user.organizationId,
      actorUserId: user.id,
      action: "attendance_type.create",
      entityType: "attendance_type",
      entityId: inserted.rows[0].id,
      summary: `勤務区分「${parsed.name}（${parsed.excelSymbol}）」を追加しました`,
      after: parsed,
    });

    return NextResponse.json({ id: inserted.rows[0].id }, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}
