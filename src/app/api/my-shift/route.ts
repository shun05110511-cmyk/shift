import { NextRequest, NextResponse } from "next/server";
import { getDb } from "@/lib/db/client";
import { requireSessionUser } from "@/lib/auth/session";
import { handleApiError } from "@/lib/api/error";

export const dynamic = "force-dynamic";

/**
 * スタッフ本人専用の公開済みシフト取得API（非公開案・他スタッフ情報は一切返さない）
 */
export async function GET(req: NextRequest) {
  try {
    const user = await requireSessionUser();
    if (!user.staffId || !user.worksiteId) {
      return NextResponse.json({
        staffLinked: false,
        publishedMonths: [],
        activeVersion: null,
        assignments: [],
      });
    }

    const db = await getDb();
    const monthsRes = await db.query<{
      month_id: string;
      year: number;
      month: number;
      version_id: string;
      version_no: number;
      label: string;
      finalized_at: string | null;
    }>(
      `SELECT sm.id AS month_id, sm.year, sm.month,
              sv.id AS version_id, sv.version_no, sv.label,
              sv.finalized_at::text AS finalized_at
       FROM schedule_months sm
       JOIN schedule_versions sv ON sv.id = sm.published_version_id
       WHERE sm.worksite_id = $1 AND sv.is_published = TRUE
       ORDER BY sm.year DESC, sm.month DESC`,
      [user.worksiteId]
    );

    const reqYear = Number(req.nextUrl.searchParams.get("year") || 0);
    const reqMonth = Number(req.nextUrl.searchParams.get("month") || 0);
    const selected =
      (reqYear && reqMonth
        ? monthsRes.rows.find((m) => m.year === reqYear && m.month === reqMonth)
        : null) ??
      monthsRes.rows[0] ??
      null;

    if (!selected) {
      return NextResponse.json({
        staffLinked: true,
        publishedMonths: [],
        activeVersion: null,
        assignments: [],
      });
    }

    const assignRes = await db.query(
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
      [selected.version_id, user.staffId]
    );

    return NextResponse.json({
      staffLinked: true,
      publishedMonths: monthsRes.rows,
      activeVersion: selected,
      assignments: assignRes.rows,
    });
  } catch (err) {
    return handleApiError(err);
  }
}
