import React from "react";
import { getStore } from "@/lib/db/store";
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

  const store = await getStore();
  const rows: AttendanceTypeRow[] = user.worksiteId
    ? await store.read((r) =>
        r
          .filter("attendance_types", (row) => row.worksite_id === user.worksiteId)
          .sort(
            (a, b) =>
              Number(a.display_priority ?? 0) - Number(b.display_priority ?? 0) ||
              String(a.created_at ?? "").localeCompare(String(b.created_at ?? ""))
          )
          .map((row) => ({
            id: row.id,
            code: String(row.code),
            name: String(row.name),
            excel_symbol: String(row.excel_symbol),
            bg_color: String(row.bg_color),
            text_color: String(row.text_color),
            default_start_minute:
              row.default_start_minute === null || row.default_start_minute === undefined
                ? null
                : Number(row.default_start_minute),
            default_end_minute:
              row.default_end_minute === null || row.default_end_minute === undefined
                ? null
                : Number(row.default_end_minute),
            default_break_minutes: Number(row.default_break_minutes ?? 0),
            work_day_count_mode: row.work_day_count_mode as AttendanceTypeRow["work_day_count_mode"],
            work_day_count_value: Number(row.work_day_count_value ?? 0),
            work_time_count_mode:
              row.work_time_count_mode as AttendanceTypeRow["work_time_count_mode"],
            counts_onsite: Boolean(row.counts_onsite),
            counts_am: Boolean(row.counts_am),
            counts_pm: Boolean(row.counts_pm),
            counts_mid: Boolean(row.counts_mid),
            is_leave_type: Boolean(row.is_leave_type),
            display_priority: Number(row.display_priority ?? 100),
            is_active: Boolean(row.is_active),
          }))
      )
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
