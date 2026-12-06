import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getDb } from "@/lib/db/client";
import { requirePermission } from "@/lib/auth/session";
import {
  detectStaffRuleConflicts,
  type CommonHardConstraints,
  type StaffContractRuleInput,
} from "@/lib/rules/validators";
import { writeAuditLog } from "@/lib/audit/logger";
import { handleApiError } from "@/lib/api/error";

export const dynamic = "force-dynamic";

const staffRuleSchema = z.object({
  staffId: z.string().uuid(),
  effectiveFrom: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "適用開始日は YYYY-MM-DD 形式で入力してください。"),
  effectiveTo: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .nullable()
    .optional()
    .default(null),
  workableWeekdays: z.array(z.number().int().min(0).max(6)),
  fixedHolidays: z.array(z.number().int().min(0).max(6)),
  workableTimeWindows: z
    .record(
      z.string(),
      z.object({
        mode: z.enum(["all", "am_only", "pm_only", "custom"]),
        start_minute: z.number().int().min(0).max(1439).optional(),
        end_minute: z.number().int().min(1).max(1440).optional(),
      })
    )
    .optional()
    .default({}),
  standardDailyMinutes: z.number().int().min(60).max(1440),
  monthlyWorkDaysMin: z.number().int().min(0).max(31).nullable().optional().default(null),
  monthlyWorkDaysTarget: z.number().int().min(0).max(31).nullable().optional().default(null),
  monthlyWorkDaysMax: z.number().int().min(0).max(31).nullable().optional().default(null),
  monthlyHolidaysMin: z.number().int().min(0).max(31).nullable().optional().default(null),
  maxConsecutiveWorkDays: z.number().int().min(1).max(31).nullable().optional().default(null),
  maxDailyMinutes: z.number().int().min(60).max(1440).nullable().optional().default(null),
  maxWeeklyMinutes: z.number().int().min(60).max(10080).nullable().optional().default(null),
  allowedAttendanceTypeIds: z.array(z.string().uuid()).optional().default([]),
  specialRestrictions: z.record(z.string(), z.unknown()).optional().default({}),
  notes: z.string().trim().max(500).optional().default(""),
});

async function getLatestCommonHard(worksiteId: string | null): Promise<CommonHardConstraints | null> {
  if (!worksiteId) return null;
  const db = await getDb();
  const res = await db.query<{ hard_constraints_json: CommonHardConstraints }>(
    `SELECT rv.hard_constraints_json
     FROM rule_revisions rv
     JOIN rule_sets rs ON rs.id = rv.rule_set_id
     WHERE rs.worksite_id = $1 AND rs.scope = 'common' AND rs.is_active = TRUE
     ORDER BY rv.revision_no DESC LIMIT 1`,
    [worksiteId]
  );
  return res.rows[0]?.hard_constraints_json ?? null;
}

export async function GET() {
  try {
    const user = await requirePermission("rules:read");
    const db = await getDb();

    const [staffRes, rulesRes, attRes, commonHard] = await Promise.all([
      db.query(
        `SELECT id, staff_code, full_name, display_name, department, job_title, employment_status
         FROM staff
         WHERE organization_id = $1
         ORDER BY display_order ASC, staff_code ASC`,
        [user.organizationId]
      ),
      db.query<
        StaffContractRuleInput & {
          id: string;
          staff_id: string;
          workable_time_windows_json: Record<string, unknown>;
          allowed_attendance_type_ids: string[];
          special_restrictions_json: Record<string, unknown>;
          notes: string;
          lock_version: number;
        }
      >(
        `SELECT
           r.id, r.staff_id, r.effective_from::text AS effective_from,
           r.effective_to::text AS effective_to, r.workable_weekdays,
           r.workable_time_windows_json, r.fixed_holidays_json,
           r.standard_daily_minutes, r.monthly_work_days_min,
           r.monthly_work_days_target, r.monthly_work_days_max,
           r.monthly_holidays_min, r.max_consecutive_work_days,
           r.max_daily_minutes, r.max_weekly_minutes,
           r.allowed_attendance_type_ids, r.special_restrictions_json,
           r.notes, r.lock_version
         FROM staff_contract_rules r
         JOIN staff s ON s.id = r.staff_id
         WHERE s.organization_id = $1
         ORDER BY r.effective_from DESC`,
        [user.organizationId]
      ),
      user.worksiteId
        ? db.query(
            `SELECT id, code, name, excel_symbol FROM attendance_types
             WHERE worksite_id = $1 AND is_active = TRUE
             ORDER BY display_priority ASC`,
            [user.worksiteId]
          )
        : Promise.resolve({ rows: [] }),
      getLatestCommonHard(user.worksiteId),
    ]);

    // スタッフ単位でグループ化して矛盾チェックを付与
    const rulesByStaff = new Map<string, typeof rulesRes.rows>();
    for (const r of rulesRes.rows) {
      const list = rulesByStaff.get(r.staff_id) ?? [];
      list.push(r);
      rulesByStaff.set(r.staff_id, list);
    }

    const enrichedRules = rulesRes.rows.map((r) => {
      const siblings = rulesByStaff.get(r.staff_id) ?? [];
      const conflicts = detectStaffRuleConflicts(r, commonHard, siblings);
      return { ...r, conflicts };
    });

    return NextResponse.json({
      staff: staffRes.rows,
      rules: enrichedRules,
      attendanceTypes: attRes.rows,
      commonHardConstraints: commonHard,
    });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    const user = await requirePermission("rules:write");
    const parsed = staffRuleSchema.parse(await req.json());
    if (parsed.effectiveTo && parsed.effectiveTo < parsed.effectiveFrom) {
      return NextResponse.json(
        { error: "適用終了日は適用開始日以降にしてください。" },
        { status: 400 }
      );
    }

    const db = await getDb();
    const staffCheck = await db.query<{ id: string; full_name: string }>(
      `SELECT id, full_name FROM staff WHERE id = $1 AND organization_id = $2 LIMIT 1`,
      [parsed.staffId, user.organizationId]
    );
    if (staffCheck.rows.length === 0) {
      return NextResponse.json({ error: "対象スタッフが見つかりません。" }, { status: 404 });
    }

    const [siblingsRes, commonHard] = await Promise.all([
      db.query<{ id: string; effective_from: string; effective_to: string | null }>(
        `SELECT id, effective_from::text AS effective_from, effective_to::text AS effective_to
         FROM staff_contract_rules WHERE staff_id = $1`,
        [parsed.staffId]
      ),
      getLatestCommonHard(user.worksiteId),
    ]);

    const conflicts = detectStaffRuleConflicts(
      {
        effective_from: parsed.effectiveFrom,
        effective_to: parsed.effectiveTo,
        workable_weekdays: parsed.workableWeekdays,
        fixed_holidays_json: parsed.fixedHolidays,
        standard_daily_minutes: parsed.standardDailyMinutes,
        monthly_work_days_min: parsed.monthlyWorkDaysMin,
        monthly_work_days_target: parsed.monthlyWorkDaysTarget,
        monthly_work_days_max: parsed.monthlyWorkDaysMax,
        monthly_holidays_min: parsed.monthlyHolidaysMin,
        max_consecutive_work_days: parsed.maxConsecutiveWorkDays,
        max_daily_minutes: parsed.maxDailyMinutes,
        max_weekly_minutes: parsed.maxWeeklyMinutes,
      },
      commonHard,
      siblingsRes.rows
    );

    const blockingError = conflicts.find((c) => c.severity === "error");
    if (blockingError) {
      return NextResponse.json(
        { error: blockingError.message, conflicts },
        { status: 400 }
      );
    }

    const inserted = await db.query<{ id: string }>(
      `INSERT INTO staff_contract_rules (
         staff_id, effective_from, effective_to, workable_weekdays,
         workable_time_windows_json, fixed_holidays_json, standard_daily_minutes,
         monthly_work_days_min, monthly_work_days_target, monthly_work_days_max,
         monthly_holidays_min, max_consecutive_work_days, max_daily_minutes,
         max_weekly_minutes, allowed_attendance_type_ids, special_restrictions_json, notes
       ) VALUES ($1,$2,$3,$4::jsonb,$5::jsonb,$6::jsonb,$7,$8,$9,$10,$11,$12,$13,$14,$15::jsonb,$16::jsonb,$17)
       RETURNING id`,
      [
        parsed.staffId,
        parsed.effectiveFrom,
        parsed.effectiveTo,
        JSON.stringify(parsed.workableWeekdays),
        JSON.stringify(parsed.workableTimeWindows),
        JSON.stringify(parsed.fixedHolidays),
        parsed.standardDailyMinutes,
        parsed.monthlyWorkDaysMin,
        parsed.monthlyWorkDaysTarget,
        parsed.monthlyWorkDaysMax,
        parsed.monthlyHolidaysMin,
        parsed.maxConsecutiveWorkDays,
        parsed.maxDailyMinutes,
        parsed.maxWeeklyMinutes,
        JSON.stringify(parsed.allowedAttendanceTypeIds),
        JSON.stringify(parsed.specialRestrictions),
        parsed.notes,
      ]
    );

    await writeAuditLog({
      organizationId: user.organizationId,
      actorUserId: user.id,
      action: "staff_contract_rule.create",
      entityType: "staff_contract_rule",
      entityId: inserted.rows[0].id,
      summary: `スタッフ「${staffCheck.rows[0].full_name}」の個別勤務条件（適用開始: ${parsed.effectiveFrom}）を登録しました`,
      after: { ...parsed, warnings: conflicts },
    });

    return NextResponse.json(
      { id: inserted.rows[0].id, conflicts },
      { status: 201 }
    );
  } catch (err) {
    return handleApiError(err);
  }
}
