import React from "react";
import { getDb } from "@/lib/db/client";
import {
  checkPagePermission,
  renderAccessDenied,
  requirePageUser,
} from "@/lib/auth/page-guard";
import { hasPermission } from "@/lib/auth/permissions";
import { AppShell } from "@/components/AppShell";
import {
  DayTimeRulesClient,
  type SkillItem,
  type WorksiteSettings,
} from "@/components/DayTimeRulesClient";
import type {
  CalendarExceptionRow,
  StaffingRequirementRow,
} from "@/lib/rules/validators";

export const dynamic = "force-dynamic";

export default async function DayTimeRulesPage() {
  const user = await requirePageUser();
  if (!checkPagePermission(user, "rules:read")) {
    return renderAccessDenied(user, "曜日・時間帯別ルール設定", "rules:read");
  }

  const db = await getDb();
  const [wsRes, reqRes, excRes, skillRes] = user.worksiteId
    ? await Promise.all([
        db.query<WorksiteSettings>(
          `SELECT id, name, slot_interval_minutes, settings_json
           FROM worksites WHERE id = $1 LIMIT 1`,
          [user.worksiteId]
        ),
        db.query<StaffingRequirementRow>(
          `SELECT
             sr.id, sr.scope, sr.day_of_week, sr.target_date::text AS target_date,
             sr.band_code, sr.start_minute, sr.end_minute, sr.min_headcount,
             sr.recommended_headcount, sr.required_skill_id, sk.name AS required_skill_name,
             sr.required_skill_count, sr.is_hard, sr.is_active
           FROM staffing_requirements sr
           LEFT JOIN skills sk ON sk.id = sr.required_skill_id
           WHERE sr.worksite_id = $1
           ORDER BY
             CASE sr.scope
               WHEN 'specific_date' THEN 1
               WHEN 'holiday' THEN 2
               WHEN 'weekday' THEN 3
               WHEN 'time_slot' THEN 4
               ELSE 5
             END,
             sr.target_date ASC NULLS LAST,
             sr.day_of_week ASC NULLS LAST,
             sr.start_minute ASC NULLS LAST`,
          [user.worksiteId]
        ),
        db.query<CalendarExceptionRow>(
          `SELECT id, target_date::text AS target_date, exception_type, name, is_closed, notes
           FROM calendar_exceptions
           WHERE worksite_id = $1
           ORDER BY target_date ASC`,
          [user.worksiteId]
        ),
        db.query<SkillItem>(
          `SELECT id, category, name
           FROM skills WHERE organization_id = $1 AND is_active = TRUE
           ORDER BY category, name`,
          [user.organizationId]
        ),
      ])
    : [
        { rows: [] as WorksiteSettings[] },
        { rows: [] as StaffingRequirementRow[] },
        { rows: [] as CalendarExceptionRow[] },
        { rows: [] as SkillItem[] },
      ];

  return (
    <AppShell
      user={user}
      pageTitle="曜日・時間帯別ルール設定"
      pageSubtitle="曜日別・時間帯別必要人数（30分/15分）・祝日・臨時休業・特定日例外設定"
    >
      <DayTimeRulesClient
        initialWorksite={wsRes.rows[0] ?? null}
        initialRequirements={reqRes.rows}
        initialExceptions={excRes.rows}
        skills={skillRes.rows}
        canWrite={hasPermission(user.permissions, "rules:write")}
      />
    </AppShell>
  );
}
