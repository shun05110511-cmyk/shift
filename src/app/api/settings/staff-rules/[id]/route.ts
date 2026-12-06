import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getDb } from "@/lib/db/client";
import { requirePermission } from "@/lib/auth/session";
import {
  detectStaffRuleConflicts,
  type CommonHardConstraints,
} from "@/lib/rules/validators";
import { writeAuditLog } from "@/lib/audit/logger";
import { handleApiError } from "@/lib/api/error";

export const dynamic = "force-dynamic";

const updateStaffRuleSchema = z.object({
  effectiveFrom: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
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
  lockVersion: z.number().int().min(1),
});

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const user = await requirePermission("rules:write");
    const { id } = await context.params;
    const parsed = updateStaffRuleSchema.parse(await req.json());
    if (parsed.effectiveTo && parsed.effectiveTo < parsed.effectiveFrom) {
      return NextResponse.json(
        { error: "適用終了日は適用開始日以降にしてください。" },
        { status: 400 }
      );
    }

    const db = await getDb();
    const existingRes = await db.query<{
      id: string;
      staff_id: string;
      full_name: string;
      lock_version: number;
    }>(
      `SELECT r.id, r.staff_id, s.full_name, r.lock_version
       FROM staff_contract_rules r
       JOIN staff s ON s.id = r.staff_id
       WHERE r.id = $1 AND s.organization_id = $2
       LIMIT 1`,
      [id, user.organizationId]
    );
    const existing = existingRes.rows[0];
    if (!existing) {
      return NextResponse.json({ error: "対象の個別勤務条件が見つかりません。" }, { status: 404 });
    }
    if (existing.lock_version !== parsed.lockVersion) {
      return NextResponse.json(
        {
          error: "他の管理者がこの個別条件を更新しました。再読み込みして確認してください。",
          code: "OPTIMISTIC_LOCK_CONFLICT",
        },
        { status: 409 }
      );
    }

    const [siblingsRes, commonRes] = await Promise.all([
      db.query<{ id: string; effective_from: string; effective_to: string | null }>(
        `SELECT id, effective_from::text AS effective_from, effective_to::text AS effective_to
         FROM staff_contract_rules WHERE staff_id = $1`,
        [existing.staff_id]
      ),
      user.worksiteId
        ? db.query<{ hard_constraints_json: CommonHardConstraints }>(
            `SELECT rv.hard_constraints_json
             FROM rule_revisions rv
             JOIN rule_sets rs ON rs.id = rv.rule_set_id
             WHERE rs.worksite_id = $1 AND rs.scope = 'common' AND rs.is_active = TRUE
             ORDER BY rv.revision_no DESC LIMIT 1`,
            [user.worksiteId]
          )
        : Promise.resolve({ rows: [] }),
    ]);

    const conflicts = detectStaffRuleConflicts(
      {
        id,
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
      commonRes.rows[0]?.hard_constraints_json ?? null,
      siblingsRes.rows
    );

    const blockingError = conflicts.find((c) => c.severity === "error");
    if (blockingError) {
      return NextResponse.json(
        { error: blockingError.message, conflicts },
        { status: 400 }
      );
    }

    const upd = await db.query<{ lock_version: number }>(
      `UPDATE staff_contract_rules
       SET effective_from = $1,
           effective_to = $2,
           workable_weekdays = $3::jsonb,
           workable_time_windows_json = $4::jsonb,
           fixed_holidays_json = $5::jsonb,
           standard_daily_minutes = $6,
           monthly_work_days_min = $7,
           monthly_work_days_target = $8,
           monthly_work_days_max = $9,
           monthly_holidays_min = $10,
           max_consecutive_work_days = $11,
           max_daily_minutes = $12,
           max_weekly_minutes = $13,
           allowed_attendance_type_ids = $14::jsonb,
           special_restrictions_json = $15::jsonb,
           notes = $16,
           lock_version = lock_version + 1,
           updated_at = NOW()
       WHERE id = $17 AND lock_version = $18
       RETURNING lock_version`,
      [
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
        id,
        parsed.lockVersion,
      ]
    );

    if (upd.rows.length === 0) {
      return NextResponse.json({ error: "同時編集が競合しました。" }, { status: 409 });
    }

    await writeAuditLog({
      organizationId: user.organizationId,
      actorUserId: user.id,
      action: "staff_contract_rule.update",
      entityType: "staff_contract_rule",
      entityId: id,
      summary: `スタッフ「${existing.full_name}」の個別勤務条件を更新しました`,
      after: { ...parsed, warnings: conflicts },
    });

    return NextResponse.json({
      ok: true,
      lockVersion: upd.rows[0].lock_version,
      conflicts,
    });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function DELETE(
  _req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const user = await requirePermission("rules:write");
    const { id } = await context.params;
    const db = await getDb();

    const target = await db.query<{ id: string; staff_id: string; full_name: string }>(
      `SELECT r.id, r.staff_id, s.full_name
       FROM staff_contract_rules r
       JOIN staff s ON s.id = r.staff_id
       WHERE r.id = $1 AND s.organization_id = $2
       LIMIT 1`,
      [id, user.organizationId]
    );
    if (target.rows.length === 0) {
      return NextResponse.json({ error: "対象ルールが見つかりません。" }, { status: 404 });
    }

    await db.query(`DELETE FROM staff_contract_rules WHERE id = $1`, [id]);

    await writeAuditLog({
      organizationId: user.organizationId,
      actorUserId: user.id,
      action: "staff_contract_rule.delete",
      entityType: "staff_contract_rule",
      entityId: id,
      summary: `スタッフ「${target.rows[0].full_name}」の個別勤務条件を削除しました`,
    });

    return NextResponse.json({ ok: true });
  } catch (err) {
    return handleApiError(err);
  }
}
