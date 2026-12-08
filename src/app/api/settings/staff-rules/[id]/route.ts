import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getStore } from "@/lib/db/store";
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

    const store = await getStore();
    const result = await store.mutate((tx) => {
      const existing = tx.byId("staff_contract_rules", id);
      const staffRow = existing ? tx.byId("staff", String(existing.staff_id)) : undefined;
      if (!existing || !staffRow || staffRow.organization_id !== user.organizationId) {
        return { status: "not_found" as const };
      }
      if (Number(existing.lock_version ?? 1) !== parsed.lockVersion) {
        return { status: "lock_conflict" as const };
      }

      const siblings = tx
        .filter("staff_contract_rules", (r) => r.staff_id === existing.staff_id)
        .map((r) => ({
          id: r.id,
          effective_from: String(r.effective_from),
          effective_to: r.effective_to ? String(r.effective_to) : null,
        }));

      let commonHard: CommonHardConstraints | null = null;
      if (user.worksiteId) {
        const commonRuleSets = tx.filter(
          "rule_sets",
          (rs) =>
            rs.worksite_id === user.worksiteId &&
            rs.scope === "common" &&
            Boolean(rs.is_active)
        );
        if (commonRuleSets.length > 0) {
          const rsIds = new Set(commonRuleSets.map((rs) => rs.id));
          const latestRev = tx
            .filter("rule_revisions", (rv) => rsIds.has(String(rv.rule_set_id)))
            .sort((a, b) => Number(b.revision_no ?? 0) - Number(a.revision_no ?? 0))[0];
          commonHard =
            (latestRev?.hard_constraints_json as CommonHardConstraints | undefined) ?? null;
        }
      }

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
        commonHard,
        siblings
      );

      const blockingError = conflicts.find((c) => c.severity === "error");
      if (blockingError) {
        return {
          status: "conflict_error" as const,
          error: blockingError.message,
          conflicts,
        };
      }

      const updated = tx.update(
        "staff_contract_rules",
        id,
        {
          effective_from: parsed.effectiveFrom,
          effective_to: parsed.effectiveTo,
          workable_weekdays: parsed.workableWeekdays,
          workable_time_windows_json: parsed.workableTimeWindows,
          fixed_holidays_json: parsed.fixedHolidays,
          standard_daily_minutes: parsed.standardDailyMinutes,
          monthly_work_days_min: parsed.monthlyWorkDaysMin,
          monthly_work_days_target: parsed.monthlyWorkDaysTarget,
          monthly_work_days_max: parsed.monthlyWorkDaysMax,
          monthly_holidays_min: parsed.monthlyHolidaysMin,
          max_consecutive_work_days: parsed.maxConsecutiveWorkDays,
          max_daily_minutes: parsed.maxDailyMinutes,
          max_weekly_minutes: parsed.maxWeeklyMinutes,
          allowed_attendance_type_ids: parsed.allowedAttendanceTypeIds,
          special_restrictions_json: parsed.specialRestrictions,
          notes: parsed.notes,
        },
        parsed.lockVersion
      );

      if (!updated) {
        return { status: "concurrent_conflict" as const };
      }

      return {
        status: "ok" as const,
        lockVersion: Number(updated.lock_version),
        staffFullName: String(staffRow.full_name),
        conflicts,
      };
    });

    if (result.status === "not_found") {
      return NextResponse.json({ error: "対象の個別勤務条件が見つかりません。" }, { status: 404 });
    }
    if (result.status === "lock_conflict") {
      return NextResponse.json(
        {
          error: "他の管理者がこの個別条件を更新しました。再読み込みして確認してください。",
          code: "OPTIMISTIC_LOCK_CONFLICT",
        },
        { status: 409 }
      );
    }
    if (result.status === "conflict_error") {
      return NextResponse.json(
        { error: result.error, conflicts: result.conflicts },
        { status: 400 }
      );
    }
    if (result.status === "concurrent_conflict") {
      return NextResponse.json({ error: "同時編集が競合しました。" }, { status: 409 });
    }

    await writeAuditLog({
      organizationId: user.organizationId,
      actorUserId: user.id,
      action: "staff_contract_rule.update",
      entityType: "staff_contract_rule",
      entityId: id,
      summary: `スタッフ「${result.staffFullName}」の個別勤務条件を更新しました`,
      after: { ...parsed, warnings: result.conflicts },
    });

    return NextResponse.json({
      ok: true,
      lockVersion: result.lockVersion,
      conflicts: result.conflicts,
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
    const store = await getStore();
    const deleted = await store.mutate((tx) => {
      const existing = tx.byId("staff_contract_rules", id);
      const staffRow = existing ? tx.byId("staff", String(existing.staff_id)) : undefined;
      if (!existing || !staffRow || staffRow.organization_id !== user.organizationId) {
        return null;
      }
      tx.deleteById("staff_contract_rules", id);
      return { fullName: String(staffRow.full_name) };
    });
    if (!deleted) {
      return NextResponse.json({ error: "対象ルールが見つかりません。" }, { status: 404 });
    }

    await writeAuditLog({
      organizationId: user.organizationId,
      actorUserId: user.id,
      action: "staff_contract_rule.delete",
      entityType: "staff_contract_rule",
      entityId: id,
      summary: `スタッフ「${deleted.fullName}」の個別勤務条件を削除しました`,
    });

    return NextResponse.json({ ok: true });
  } catch (err) {
    return handleApiError(err);
  }
}
