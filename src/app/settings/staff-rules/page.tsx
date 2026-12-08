import React from "react";
import { getStore } from "@/lib/db/store";
import {
  checkPagePermission,
  renderAccessDenied,
  requirePageUser,
} from "@/lib/auth/page-guard";
import { hasPermission } from "@/lib/auth/permissions";
import {
  detectStaffRuleConflicts,
  type CommonHardConstraints,
  type StaffContractRuleInput,
} from "@/lib/rules/validators";
import { AppShell } from "@/components/AppShell";
import {
  StaffRulesClient,
  type AttendanceSimple,
  type StaffBasicItem,
  type StaffContractRuleItem,
} from "@/components/StaffRulesClient";

export const dynamic = "force-dynamic";

export default async function StaffRulesPage({
  searchParams,
}: {
  searchParams: Promise<{ staffId?: string }>;
}) {
  const user = await requirePageUser();
  if (!checkPagePermission(user, "rules:read")) {
    return renderAccessDenied(user, "スタッフ個別ルール設定", "rules:read");
  }

  const sp = await searchParams;
  const store = await getStore();

  const { staffRows, rulesRows, attRows, commonHard } = await store.read((r) => {
    const staffList: StaffBasicItem[] = r
      .filter("staff", (s) => s.organization_id === user.organizationId)
      .sort(
        (a, b) =>
          Number(a.display_order ?? 0) - Number(b.display_order ?? 0) ||
          String(a.staff_code ?? "").localeCompare(String(b.staff_code ?? ""))
      )
      .map((s) => ({
        id: s.id,
        staff_code: String(s.staff_code),
        full_name: String(s.full_name),
        display_name: String(s.display_name),
        department: String(s.department ?? ""),
        job_title: String(s.job_title ?? ""),
        employment_status: String(s.employment_status),
      }));

    const staffIdSet = new Set(staffList.map((s) => s.id));

    const rulesList: (StaffContractRuleInput & {
      id: string;
      staff_id: string;
      workable_time_windows_json: StaffContractRuleItem["workable_time_windows_json"];
      allowed_attendance_type_ids: string[];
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
          (rule.workable_time_windows_json as StaffContractRuleItem["workable_time_windows_json"]) ??
          {},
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
        notes: String(rule.notes ?? ""),
        lock_version: Number(rule.lock_version ?? 1),
      }));

    const attList: AttendanceSimple[] = user.worksiteId
      ? r
          .filter(
            "attendance_types",
            (a) => a.worksite_id === user.worksiteId && Boolean(a.is_active)
          )
          .sort((a, b) => Number(a.display_priority ?? 0) - Number(b.display_priority ?? 0))
          .map((a) => ({
            id: a.id,
            code: String(a.code),
            name: String(a.name),
            excel_symbol: String(a.excel_symbol),
          }))
      : [];

    let common: CommonHardConstraints | null = null;
    if (user.worksiteId) {
      const commonRuleSets = r.filter(
        "rule_sets",
        (rs) =>
          rs.worksite_id === user.worksiteId &&
          rs.scope === "common" &&
          Boolean(rs.is_active)
      );
      if (commonRuleSets.length > 0) {
        const rsIds = new Set(commonRuleSets.map((rs) => rs.id));
        const latestRev = r
          .filter("rule_revisions", (rv) => rsIds.has(String(rv.rule_set_id)))
          .sort((a, b) => Number(b.revision_no ?? 0) - Number(a.revision_no ?? 0))[0];
        common = (latestRev?.hard_constraints_json as CommonHardConstraints | undefined) ?? null;
      }
    }

    return {
      staffRows: staffList,
      rulesRows: rulesList,
      attRows: attList,
      commonHard: common,
    };
  });

  const byStaff = new Map<string, typeof rulesRows>();
  for (const r of rulesRows) {
    const arr = byStaff.get(r.staff_id) ?? [];
    arr.push(r);
    byStaff.set(r.staff_id, arr);
  }

  const enriched: StaffContractRuleItem[] = rulesRows.map((r) => ({
    ...r,
    conflicts: detectStaffRuleConflicts(r, commonHard, byStaff.get(r.staff_id) ?? []),
  }));

  return (
    <AppShell
      user={user}
      pageTitle="スタッフ個別ルール設定"
      pageSubtitle="勤務不可曜日・時間帯・固定休・適用期間管理・共通ルールとの矛盾検知"
    >
      <StaffRulesClient
        staff={staffRows}
        initialRules={enriched}
        attendanceTypes={attRows}
        commonHard={commonHard}
        initialSelectedStaffId={sp.staffId}
        canWrite={hasPermission(user.permissions, "rules:write")}
      />
    </AppShell>
  );
}
