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
  ShiftTemplatesClient,
  type AttendanceOption,
  type ShiftTemplateRow,
} from "@/components/ShiftTemplatesClient";

export const dynamic = "force-dynamic";

export default async function ShiftTemplatesPage() {
  const user = await requirePageUser();
  if (!checkPagePermission(user, "rules:read")) {
    return renderAccessDenied(user, "勤務時間テンプレート設定", "rules:read");
  }

  const db = await getDb();
  const [tplRes, attRes] = user.worksiteId
    ? await Promise.all([
        db.query<ShiftTemplateRow>(
          `SELECT
             t.id, t.code, t.name, t.primary_attendance_type_id, t.description, t.is_active,
             COALESCE(
               (SELECT json_agg(
                  json_build_object(
                    'id', ts.id,
                    'attendanceTypeId', ts.attendance_type_id,
                    'typeName', at.name,
                    'excelSymbol', at.excel_symbol,
                    'bgColor', at.bg_color,
                    'textColor', at.text_color,
                    'startMinute', ts.start_minute,
                    'endMinute', ts.end_minute,
                    'breakMinutes', ts.break_minutes,
                    'countsOnsiteOverride', ts.counts_onsite_override,
                    'effectiveCountsOnsite', COALESCE(ts.counts_onsite_override, at.counts_onsite),
                    'sortOrder', ts.sort_order
                  ) ORDER BY ts.sort_order ASC, ts.start_minute ASC
                )
                FROM template_segments ts
                JOIN attendance_types at ON at.id = ts.attendance_type_id
                WHERE ts.shift_template_id = t.id),
               '[]'::json
             ) AS segments
           FROM shift_templates t
           WHERE t.worksite_id = $1
           ORDER BY t.is_active DESC, t.created_at ASC`,
          [user.worksiteId]
        ),
        db.query<AttendanceOption>(
          `SELECT id, code, name, excel_symbol, counts_onsite
           FROM attendance_types
           WHERE worksite_id = $1 AND is_active = TRUE
           ORDER BY display_priority ASC`,
          [user.worksiteId]
        ),
      ])
    : [{ rows: [] as ShiftTemplateRow[] }, { rows: [] as AttendanceOption[] }];

  return (
    <AppShell
      user={user}
      pageTitle="勤務時間テンプレート設定"
      pageSubtitle="1日複数勤務区分の併用と院内／院外時間の分離管理"
    >
      <ShiftTemplatesClient
        initialTemplates={tplRes.rows}
        attendanceTypes={attRes.rows}
        canWrite={hasPermission(user.permissions, "rules:write")}
      />
    </AppShell>
  );
}
