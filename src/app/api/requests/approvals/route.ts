import { NextRequest, NextResponse } from "next/server";
import { getDb } from "@/lib/db/client";
import { requirePermission } from "@/lib/auth/session";
import {
  computeDailyConcentration,
  detectRequestConditionConflicts,
  type PriorityMode,
  type RequestStatus,
  type RequestType,
} from "@/lib/requests/constants";
import { handleApiError } from "@/lib/api/error";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    const user = await requirePermission("requests:read_all");
    if (!user.worksiteId) {
      return NextResponse.json({ windows: [], requests: [], staff: [], concentratedDays: [] });
    }
    const db = await getDb();

    const [winRes, staffRes] = await Promise.all([
      db.query<{
        id: string;
        target_year: number;
        target_month: number;
        title: string;
        status: string;
        close_at: string;
      }>(
        `SELECT id, target_year, target_month, title, status, close_at::text AS close_at
         FROM request_windows
         WHERE worksite_id = $1
         ORDER BY target_year DESC, target_month DESC`,
        [user.worksiteId]
      ),
      db.query<{
        id: string;
        staff_code: string;
        full_name: string;
        display_name: string;
        employment_status: string;
      }>(
        `SELECT id, staff_code, full_name, display_name, employment_status
         FROM staff
         WHERE worksite_id = $1
         ORDER BY display_order ASC, staff_code ASC`,
        [user.worksiteId]
      ),
    ]);

    const windowId = req.nextUrl.searchParams.get("windowId") || winRes.rows[0]?.id;
    if (!windowId) {
      return NextResponse.json({
        windows: [],
        activeWindowId: null,
        requests: [],
        staff: staffRes.rows,
        concentratedDays: [],
      });
    }

    const [reqRes, rulesRes] = await Promise.all([
      db.query<{
        id: string;
        request_window_id: string;
        staff_id: string;
        staff_code: string;
        staff_name: string;
        employment_status: string;
        target_date: string;
        request_type: RequestType;
        start_minute: number | null;
        end_minute: number | null;
        priority_mode: PriorityMode;
        status: RequestStatus;
        reason: string;
        is_post_deadline_change: boolean;
        submitted_at: string | null;
        lock_version: number;
        decisions: {
          id: string;
          action: string;
          new_status: string;
          decision_note: string;
          decided_at: string;
          decided_by_name: string;
        }[];
      }>(
        `SELECT
           ar.id, ar.request_window_id, ar.staff_id,
           s.staff_code, s.full_name AS staff_name, s.employment_status,
           ar.target_date::text AS target_date, ar.request_type,
           ar.start_minute, ar.end_minute, ar.priority_mode, ar.status,
           ar.reason, ar.is_post_deadline_change,
           ar.submitted_at::text AS submitted_at, ar.lock_version,
           COALESCE(
             (SELECT json_agg(
                json_build_object(
                  'id', rd.id,
                  'action', rd.action,
                  'new_status', rd.new_status,
                  'decision_note', rd.decision_note,
                  'decided_at', rd.decided_at::text,
                  'decided_by_name', u.display_name
                ) ORDER BY rd.decided_at DESC
              )
              FROM request_decisions rd
              JOIN app_users u ON u.id = rd.decided_by_user_id
              WHERE rd.availability_request_id = ar.id),
             '[]'::json
           ) AS decisions
         FROM availability_requests ar
         JOIN staff s ON s.id = ar.staff_id
         WHERE ar.request_window_id = $1
         ORDER BY
           CASE ar.status
             WHEN 'submitted' THEN 1
             WHEN 'returned' THEN 2
             WHEN 'draft' THEN 3
             WHEN 'partially_approved' THEN 4
             WHEN 'approved' THEN 5
             ELSE 6
           END,
           ar.target_date ASC,
           s.display_order ASC`,
        [windowId]
      ),
      db.query<{
        staff_id: string;
        effective_from: string;
        effective_to: string | null;
        workable_weekdays: number[];
        fixed_holidays_json: number[];
        workable_time_windows_json: Record<string, { mode: string }>;
      }>(
        `SELECT r.staff_id, r.effective_from::text AS effective_from, r.effective_to::text AS effective_to,
                r.workable_weekdays, r.fixed_holidays_json, r.workable_time_windows_json
         FROM staff_contract_rules r
         JOIN staff s ON s.id = r.staff_id
         WHERE s.worksite_id = $1
         ORDER BY r.effective_from DESC`,
        [user.worksiteId]
      ),
    ]);

    const activeStaffCount = staffRes.rows.filter((s) => s.employment_status === "active").length;
    const dailyConcentration = computeDailyConcentration(reqRes.rows, activeStaffCount);
    const concentratedDateSet = new Set(
      dailyConcentration.filter((d) => d.isConcentrated).map((d) => d.date)
    );

    const enriched = reqRes.rows.map((r) => {
      const rule = rulesRes.rows.find(
        (cr) =>
          cr.staff_id === r.staff_id &&
          cr.effective_from <= r.target_date &&
          (cr.effective_to === null || cr.effective_to >= r.target_date)
      );
      const conditionConflicts = detectRequestConditionConflicts({
        targetDate: r.target_date,
        requestType: r.request_type,
        employmentStatus: r.employment_status,
        workableWeekdays: rule?.workable_weekdays,
        fixedHolidays: rule?.fixed_holidays_json,
        workableTimeWindows: rule?.workable_time_windows_json,
      });
      return {
        ...r,
        conditionConflicts,
        isConcentratedDay: concentratedDateSet.has(r.target_date),
      };
    });

    return NextResponse.json({
      windows: winRes.rows,
      activeWindowId: windowId,
      requests: enriched,
      staff: staffRes.rows,
      concentratedDays: dailyConcentration.filter((d) => d.isConcentrated),
    });
  } catch (err) {
    return handleApiError(err);
  }
}
