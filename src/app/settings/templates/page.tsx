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

  const store = await getStore();
  const { templates, attendanceTypes } = user.worksiteId
    ? await store.read((r) => {
        const allAtt = r.all("attendance_types");
        const attById = new Map(allAtt.map((a) => [a.id, a]));
        const allSegs = r.all("template_segments");

        const segsByTemplate = new Map<string, typeof allSegs>();
        for (const seg of allSegs) {
          const tplId = String(seg.shift_template_id);
          const list = segsByTemplate.get(tplId) ?? [];
          list.push(seg);
          segsByTemplate.set(tplId, list);
        }

        const tplRows: ShiftTemplateRow[] = r
          .filter("shift_templates", (t) => t.worksite_id === user.worksiteId)
          .sort(
            (a, b) =>
              Number(Boolean(b.is_active)) - Number(Boolean(a.is_active)) ||
              String(a.created_at ?? "").localeCompare(String(b.created_at ?? ""))
          )
          .map((t) => ({
            id: t.id,
            code: String(t.code),
            name: String(t.name),
            primary_attendance_type_id: t.primary_attendance_type_id
              ? String(t.primary_attendance_type_id)
              : null,
            description: String(t.description ?? ""),
            is_active: Boolean(t.is_active),
            segments: (segsByTemplate.get(t.id) ?? [])
              .filter((ts) => attById.has(String(ts.attendance_type_id)))
              .sort(
                (a, b) =>
                  Number(a.sort_order ?? 0) - Number(b.sort_order ?? 0) ||
                  Number(a.start_minute ?? 0) - Number(b.start_minute ?? 0)
              )
              .map((ts) => {
                const at = attById.get(String(ts.attendance_type_id))!;
                const override =
                  ts.counts_onsite_override === undefined
                    ? null
                    : (ts.counts_onsite_override as boolean | null);
                return {
                  id: ts.id,
                  attendanceTypeId: String(ts.attendance_type_id),
                  typeName: String(at.name),
                  excelSymbol: String(at.excel_symbol),
                  bgColor: String(at.bg_color),
                  textColor: String(at.text_color),
                  startMinute: Number(ts.start_minute),
                  endMinute: Number(ts.end_minute),
                  breakMinutes: Number(ts.break_minutes ?? 0),
                  countsOnsiteOverride: override,
                  effectiveCountsOnsite: override ?? Boolean(at.counts_onsite),
                };
              }),
          }));

        const attRows: AttendanceOption[] = allAtt
          .filter((a) => a.worksite_id === user.worksiteId && Boolean(a.is_active))
          .sort((a, b) => Number(a.display_priority ?? 0) - Number(b.display_priority ?? 0))
          .map((a) => ({
            id: a.id,
            code: String(a.code),
            name: String(a.name),
            excel_symbol: String(a.excel_symbol),
            counts_onsite: Boolean(a.counts_onsite),
          }));

        return { templates: tplRows, attendanceTypes: attRows };
      })
    : { templates: [] as ShiftTemplateRow[], attendanceTypes: [] as AttendanceOption[] };

  return (
    <AppShell
      user={user}
      pageTitle="勤務時間テンプレート設定"
      pageSubtitle="1日複数勤務区分の併用と院内／院外時間の分離管理"
    >
      <ShiftTemplatesClient
        initialTemplates={templates}
        attendanceTypes={attendanceTypes}
        canWrite={hasPermission(user.permissions, "rules:write")}
      />
    </AppShell>
  );
}
