import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getStore, type StoreTx } from "@/lib/db/store";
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

function getLatestCommonHardFromReader(
  reader: Pick<StoreTx, "filter">,
  worksiteId: string | null
): CommonHardConstraints | null {
  if (!worksiteId) return null;
  const commonRuleSets = reader.filter(
    "rule_sets",
    (rs) => rs.worksite_id === worksiteId && rs.scope === "common" && Boolean(rs.is_active)
  );
  if (commonRuleSets.length === 0) return null;
  const rsIds = new Set(commonRuleSets.map((rs) => rs.id));
  const latestRev = reader
    .filter("rule_revisions", (rv) => rsIds.has(String(rv.rule_set_id)))
    .sort((a, b) => Number(b.revision_no ?? 0) - Number(a.revision_no ?? 0))[0];
  return (latestRev?.hard_constraints_json as CommonHardConstraints | undefined) ?? null;
}

export async function GET() {
  try {
    const user = await requirePermission("rules:read");
    const store = await getStore();

    const { staffRows, rulesRows, attRows, commonHard } = await store.read((r) => {
      const staffList = r
        .filter("staff", (s) => s.organization_id === user.organizationId)
        .sort(
          (a, b) =>
            Number(a.display_order ?? 0) - Number(b.display_order ?? 0) ||
            String(a.staff_code ?? "").localeCompare(String(b.staff_code ?? ""))
        )
        .map((s) => ({
          id: s.id,
          staff_code: s.staff_code,
          full_name: s.full_name,
          display_name: s.display_name,
          department: s.department,
          job_title: s.job_title,
          employment_status: s.employment_status,
        }));

      const staffIdSet = new Set(staffList.map((s) => s.id));

      const rulesList: (StaffContractRuleInput & {
        id: string;
        staff_id: string;
        workable_time_windows_json: Record<string, unknown>;
        allowed_attendance_type_ids: string[];
        special_restrictions_json: Record<string, unknown>;
        notes: string;
        lock_version: number;
      })[] = r
        .filter("staff_contract_rules", (rule) => staffIdSet.has(String(rule.staff_id)))
        .sort((a, b) =>
          String(b.effective_from ?? "").localeCompare(String(a.effective_from ?? ""))
        )
        .map((rule) => ({
          id: rule.id,
          staff_id: String(rule.staff_id),
          effective_from: String(rule.effective_from),
          effective_to: rule.effective_to ? String(rule.effective_to) : null,
          workable_weekdays: (rule.workable_weekdays as number[]) ?? [],
          workable_time_windows_json:
            (rule.workable_time_windows_json as Record<string, unknown>) ?? {},
          fixed_holidays_json: (rule.fixed_holidays_json as number[]) ?? [],
          standard_daily_minutes: Number(rule.standard_daily_minutes),
          monthly_work_days_min:
            rule.monthly_work_days_min === null || rule.monthly_work_days_min === undefined
              ? null
              : Number(rule.monthly_work_days_min),
          monthly_work_days_target:
            rule.monthly_work_days_target === null || rule.monthly_work_days_target === undefined
              ? null
              : Number(rule.monthly_work_days_target),
          monthly_work_days_max:
            rule.monthly_work_days_max === null || rule.monthly_work_days_max === undefined
              ? null
              : Number(rule.monthly_work_days_max),
          monthly_holidays_min:
            rule.monthly_holidays_min === null || rule.monthly_holidays_min === undefined
              ? null
              : Number(rule.monthly_holidays_min),
          max_consecutive_work_days:
            rule.max_consecutive_work_days === null || rule.max_consecutive_work_days === undefined
              ? null
              : Number(rule.max_consecutive_work_days),
          max_daily_minutes:
            rule.max_daily_minutes === null || rule.max_daily_minutes === undefined
              ? null
              : Number(rule.max_daily_minutes),
          max_weekly_minutes:
            rule.max_weekly_minutes === null || rule.max_weekly_minutes === undefined
              ? null
              : Number(rule.max_weekly_minutes),
          allowed_attendance_type_ids: (rule.allowed_attendance_type_ids as string[]) ?? [],
          special_restrictions_json:
            (rule.special_restrictions_json as Record<string, unknown>) ?? {},
          notes: String(rule.notes ?? ""),
          lock_version: Number(rule.lock_version ?? 1),
        }));

      const attList = user.worksiteId
        ? r
            .filter(
              "attendance_types",
              (a) => a.worksite_id === user.worksiteId && Boolean(a.is_active)
            )
            .sort((a, b) => Number(a.display_priority ?? 0) - Number(b.display_priority ?? 0))
            .map((a) => ({
              id: a.id,
              code: a.code,
              name: a.name,
              excel_symbol: a.excel_symbol,
            }))
        : [];

      const common = getLatestCommonHardFromReader(r, user.worksiteId);
      return {
        staffRows: staffList,
        rulesRows: rulesList,
        attRows: attList,
        commonHard: common,
      };
    });

    // スタッフ単位でグループ化して矛盾チェックを付与
    const rulesByStaff = new Map<string, typeof rulesRows>();
    for (const r of rulesRows) {
      const list = rulesByStaff.get(r.staff_id) ?? [];
      list.push(r);
      rulesByStaff.set(r.staff_id, list);
    }

    const enrichedRules = rulesRows.map((r) => {
      const siblings = rulesByStaff.get(r.staff_id) ?? [];
      const conflicts = detectStaffRuleConflicts(r, commonHard, siblings);
      return { ...r, conflicts };
    });

    return NextResponse.json({
      staff: staffRows,
      rules: enrichedRules,
      attendanceTypes: attRows,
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

    const store = await getStore();
    const result = await store.mutate((tx) => {
      const staffRow = tx.byId("staff", parsed.staffId);
      if (!staffRow || staffRow.organization_id !== user.organizationId) {
        return { status: "not_found" as const };
      }

      const siblings = tx
        .filter("staff_contract_rules", (r) => r.staff_id === parsed.staffId)
        .map((r) => ({
          id: r.id,
          effective_from: String(r.effective_from),
          effective_to: r.effective_to ? String(r.effective_to) : null,
        }));
      const commonHard = getLatestCommonHardFromReader(tx, user.worksiteId);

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

      const inserted = tx.insert("staff_contract_rules", {
        staff_id: parsed.staffId,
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
        lock_version: 1,
      });

      return {
        status: "ok" as const,
        id: inserted.id,
        staffFullName: String(staffRow.full_name),
        conflicts,
      };
    });

    if (result.status === "not_found") {
      return NextResponse.json({ error: "対象スタッフが見つかりません。" }, { status: 404 });
    }
    if (result.status === "conflict_error") {
      return NextResponse.json(
        { error: result.error, conflicts: result.conflicts },
        { status: 400 }
      );
    }

    await writeAuditLog({
      organizationId: user.organizationId,
      actorUserId: user.id,
      action: "staff_contract_rule.create",
      entityType: "staff_contract_rule",
      entityId: result.id,
      summary: `スタッフ「${result.staffFullName}」の個別勤務条件（適用開始: ${parsed.effectiveFrom}）を登録しました`,
      after: { ...parsed, warnings: result.conflicts },
    });

    return NextResponse.json(
      { id: result.id, conflicts: result.conflicts },
      { status: 201 }
    );
  } catch (err) {
    return handleApiError(err);
  }
}
