import React from "react";
import { getStore } from "@/lib/db/store";
import { requirePageUser } from "@/lib/auth/page-guard";
import { AppShell } from "@/components/AppShell";
import {
  MyShiftClient,
  type MyShiftAssignmentRow,
  type PublishedMonthItem,
} from "@/components/MyShiftClient";

export const dynamic = "force-dynamic";

export default async function MyShiftPage() {
  const user = await requirePageUser();

  let publishedMonths: PublishedMonthItem[] = [];
  let active: PublishedMonthItem | null = null;
  let assignments: MyShiftAssignmentRow[] = [];

  if (user.staffId && user.worksiteId) {
    const staffId = user.staffId;
    const worksiteId = user.worksiteId;
    const store = await getStore();

    const loaded = await store.read((r) => {
      const months: PublishedMonthItem[] = r
        .filter(
          "schedule_months",
          (sm) => sm.worksite_id === worksiteId && Boolean(sm.published_version_id)
        )
        .map((sm) => {
          const sv = r.byId(
            "schedule_versions",
            String(sm.published_version_id)
          );
          if (!sv || !Boolean(sv.is_published)) return null;
          return {
            month_id: sm.id,
            year: Number(sm.year),
            month: Number(sm.month),
            version_id: sv.id,
            version_no: Number(sv.version_no),
            label: String(sv.label),
            finalized_at: (sv.finalized_at as string | null) ?? null,
          };
        })
        .filter((x): x is NonNullable<typeof x> => x !== null)
        .sort((a, b) => b.year - a.year || b.month - a.month);

      const current = months[0] ?? null;
      if (!current) {
        return { months, current, rows: [] as MyShiftAssignmentRow[] };
      }

      const attById = new Map(r.all("attendance_types").map((a) => [a.id, a]));
      const myDas = r
        .filter(
          "daily_assignments",
          (da) =>
            da.schedule_version_id === current.version_id &&
            da.staff_id === staffId
        )
        .sort((a, b) =>
          String(a.target_date).localeCompare(String(b.target_date))
        );

      const myDaIds = new Set(myDas.map((da) => da.id));
      const segsByDaId = new Map<
        string,
        MyShiftAssignmentRow["segments"]
      >();

      for (const seg of r.filter("assignment_segments", (s) =>
        myDaIds.has(String(s.daily_assignment_id))
      )) {
        const sat = attById.get(String(seg.attendance_type_id));
        if (!sat) continue;
        const daId = String(seg.daily_assignment_id);
        const list = segsByDaId.get(daId) ?? [];
        list.push({
          typeName: String(sat.name),
          symbol: String(sat.excel_symbol),
          startMinute: Number(seg.start_minute),
          endMinute: Number(seg.end_minute),
          breakMinutes: Number(seg.break_minutes ?? 0),
          countsOnsite: Boolean(seg.counts_onsite),
        });
        segsByDaId.set(daId, list);
      }
      for (const list of segsByDaId.values()) {
        list.sort((a, b) => a.startMinute - b.startMinute);
      }

      const rows: MyShiftAssignmentRow[] = myDas.map((da) => {
        const primaryAtt = da.primary_attendance_type_id
          ? attById.get(String(da.primary_attendance_type_id))
          : undefined;
        return {
          id: da.id,
          target_date: String(da.target_date),
          display_symbol: String(da.display_symbol ?? ""),
          note: String(da.note ?? ""),
          primary_type_name: primaryAtt ? String(primaryAtt.name) : null,
          bg_color: primaryAtt ? String(primaryAtt.bg_color) : null,
          text_color: primaryAtt ? String(primaryAtt.text_color) : null,
          is_leave_type: primaryAtt ? Boolean(primaryAtt.is_leave_type) : null,
          segments: segsByDaId.get(da.id) ?? [],
        };
      });

      return { months, current, rows };
    });

    publishedMonths = loaded.months;
    active = loaded.current;
    assignments = loaded.rows;
  }

  return (
    <AppShell
      user={user}
      pageTitle="自分の公開シフト"
      pageSubtitle="確定・公開された自分の月間シフトと時間帯別予定を確認"
    >
      <MyShiftClient
        staffLinked={Boolean(user.staffId)}
        initialMonths={publishedMonths}
        initialActive={active}
        initialAssignments={assignments}
      />
    </AppShell>
  );
}
