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
  AttendanceTypesClient,
  type AttendanceTypeRow,
} from "@/components/AttendanceTypesClient";

export const dynamic = "force-dynamic";

export default async function AttendanceTypesPage() {
  const user = await requirePageUser();
  if (!checkPagePermission(user, "rules:read")) {
    return renderAccessDenied(user, "勤務区分設定", "rules:read");
  }

  const db = await getDb();
  const rows = user.worksiteId
    ? (
        await db.query<AttendanceTypeRow>(
          `SELECT id, code, name, excel_symbol, bg_color, text_color,
                  default_start_minute, default_end_minute, default_break_minutes,
                  work_day_count_mode, work_day_count_value::float AS work_day_count_value,
                  work_time_count_mode, counts_onsite, counts_am, counts_pm, counts_mid,
                  is_leave_type, display_priority, is_active
           FROM attendance_types
           WHERE worksite_id = $1
           ORDER BY display_priority ASC, created_at ASC`,
          [user.worksiteId]
        )
      ).rows
    : [];

  return (
    <AppShell
      user={user}
      pageTitle="勤務区分設定"
      pageSubtitle="記号・配色・勤務日数算入と現場人数算入を管理画面から自由に定義"
    >
      <AttendanceTypesClient
        initialRows={rows}
        canWrite={hasPermission(user.permissions, "rules:write")}
      />
    </AppShell>
  );
}
