import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getStore } from "@/lib/db/store";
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
    const store = await getStore();
    const attendanceTypes = await store.read((r) =>
      r
        .filter("attendance_types", (row) => row.worksite_id === user.worksiteId)
        .sort(
          (a, b) =>
            Number(a.display_priority) - Number(b.display_priority) ||
            String(a.created_at ?? "").localeCompare(String(b.created_at ?? ""))
        )
        .map((row) => ({
          id: row.id,
          code: row.code,
          name: row.name,
          excel_symbol: row.excel_symbol,
          bg_color: row.bg_color,
          text_color: row.text_color,
          default_start_minute: row.default_start_minute ?? null,
          default_end_minute: row.default_end_minute ?? null,
          default_break_minutes: Number(row.default_break_minutes ?? 0),
          work_day_count_mode: row.work_day_count_mode,
          work_day_count_value: Number(row.work_day_count_value ?? 0),
          work_time_count_mode: row.work_time_count_mode,
          counts_onsite: Boolean(row.counts_onsite),
          counts_am: Boolean(row.counts_am),
          counts_pm: Boolean(row.counts_pm),
          counts_mid: Boolean(row.counts_mid),
          is_leave_type: Boolean(row.is_leave_type),
          display_priority: Number(row.display_priority ?? 100),
          is_active: Boolean(row.is_active),
        }))
    );
    return NextResponse.json({ attendanceTypes });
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

    const store = await getStore();
    const result = await store.mutate((tx) => {
      const upperCode = parsed.code.toUpperCase();
      const dup = tx.find(
        "attendance_types",
        (row) =>
          row.worksite_id === user.worksiteId &&
          String(row.code ?? "").toUpperCase() === upperCode
      );
      if (dup) {
        return { duplicate: true as const };
      }

      const inserted = tx.insert("attendance_types", {
        worksite_id: user.worksiteId,
        code: upperCode,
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

      return { duplicate: false as const, id: inserted.id };
    });

    if (result.duplicate) {
      return NextResponse.json(
        { error: `区分コード「${parsed.code}」は既に使用されています。` },
        { status: 409 }
      );
    }

    await writeAuditLog({
      organizationId: user.organizationId,
      actorUserId: user.id,
      action: "attendance_type.create",
      entityType: "attendance_type",
      entityId: result.id,
      summary: `勤務区分「${parsed.name}（${parsed.excelSymbol}）」を追加しました`,
      after: parsed,
    });

    return NextResponse.json({ id: result.id }, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}
