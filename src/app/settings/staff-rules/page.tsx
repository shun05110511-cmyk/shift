import React from "react";
import { getDb } from "@/lib/db/client";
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
  const db = await getDb();

  const [staffRes, rulesRes, attRes, commonRes] = await Promise.all([
    db.query<StaffBasicItem>(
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
        workable_time_windows_json: StaffContractRuleItem["workable_time_windows_json"];
        allowed_attendance_type_ids: string[];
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
         r.allowed_attendance_type_ids, r.notes, r.lock_version
       FROM staff_contract_rules r
       JOIN staff s ON s.id = r.staff_id
       WHERE s.organization_id = $1
       ORDER BY r.effective_from DESC`,
      [user.organizationId]
    ),
    user.worksiteId
      ? db.query<AttendanceSimple>(
          `SELECT id, code, name, excel_symbol
           FROM attendance_types
           WHERE worksite_id = $1 AND is_active = TRUE
           ORDER BY display_priority ASC`,
          [user.worksiteId]
        )
      : Promise.resolve({ rows: [] as AttendanceSimple[] }),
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

  const commonHard = commonRes.rows[0]?.hard_constraints_json ?? null;
  const byStaff = new Map<string, typeof rulesRes.rows>();
  for (const r of rulesRes.rows) {
    const arr = byStaff.get(r.staff_id) ?? [];
    arr.push(r);
    byStaff.set(r.staff_id, arr);
  }

  const enriched: StaffContractRuleItem[] = rulesRes.rows.map((r) => ({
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
        staff={staffRes.rows}
        initialRules={enriched}
        attendanceTypes={attRes.rows}
        commonHard={commonHard}
        initialSelectedStaffId={sp.staffId}
        canWrite={hasPermission(user.permissions, "rules:write")}
      />
    </AppShell>
  );
}
