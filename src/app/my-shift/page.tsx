import React from "react";
import { getDb } from "@/lib/db/client";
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
    const db = await getDb();
    const monthsRes = await db.query<PublishedMonthItem>(
      `SELECT sm.id AS month_id, sm.year, sm.month,
              sv.id AS version_id, sv.version_no, sv.label,
              sv.finalized_at::text AS finalized_at
       FROM schedule_months sm
       JOIN schedule_versions sv ON sv.id = sm.published_version_id
       WHERE sm.worksite_id = $1 AND sv.is_published = TRUE
       ORDER BY sm.year DESC, sm.month DESC`,
      [user.worksiteId]
    );
    publishedMonths = monthsRes.rows;
    active = publishedMonths[0] ?? null;

    if (active) {
      const assignRes = await db.query<MyShiftAssignmentRow>(
        `SELECT
           da.id, da.target_date::text AS target_date, da.display_symbol, da.note,
           at.name AS primary_type_name, at.bg_color, at.text_color, at.is_leave_type,
           COALESCE(
             (SELECT json_agg(
                json_build_object(
                  'typeName', sat.name,
                  'symbol', sat.excel_symbol,
                  'startMinute', seg.start_minute,
                  'endMinute', seg.end_minute,
                  'breakMinutes', seg.break_minutes,
                  'countsOnsite', seg.counts_onsite
                ) ORDER BY seg.start_minute ASC
              )
              FROM assignment_segments seg
              JOIN attendance_types sat ON sat.id = seg.attendance_type_id
              WHERE seg.daily_assignment_id = da.id),
             '[]'::json
           ) AS segments
         FROM daily_assignments da
         LEFT JOIN attendance_types at ON at.id = da.primary_attendance_type_id
         WHERE da.schedule_version_id = $1 AND da.staff_id = $2
         ORDER BY da.target_date ASC`,
        [active.version_id, user.staffId]
      );
      assignments = assignRes.rows;
    }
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
