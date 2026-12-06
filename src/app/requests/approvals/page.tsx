import React from "react";
import { getDb } from "@/lib/db/client";
import {
  checkPagePermission,
  renderAccessDenied,
  requirePageUser,
} from "@/lib/auth/page-guard";
import {
  computeDailyConcentration,
  detectRequestConditionConflicts,
  type DailyConcentrationSummary,
  type PriorityMode,
  type RequestStatus,
  type RequestType,
} from "@/lib/requests/constants";
import { AppShell } from "@/components/AppShell";
import {
  RequestApprovalsClient,
  type ApprovalRequestRow,
  type ApprovalWindowOption,
  type StaffChoice,
} from "@/components/RequestApprovalsClient";

export const dynamic = "force-dynamic";

export default async function RequestApprovalsPage({
  searchParams,
}: {
  searchParams: Promise<{ windowId?: string }>;
}) {
  const user = await requirePageUser();
  if (!checkPagePermission(user, "requests:approve")) {
    return renderAccessDenied(user, "希望承認", "requests:approve");
  }

  const sp = await searchParams;
  const db = await getDb();

  let windows: ApprovalWindowOption[] = [];
  let activeWindowId: string | null = null;
  let requests: ApprovalRequestRow[] = [];
  let staff: StaffChoice[] = [];
  let concentratedDays: DailyConcentrationSummary[] = [];

  if (user.worksiteId) {
    const [winRes, staffRes] = await Promise.all([
      db.query<ApprovalWindowOption>(
        `SELECT id, target_year, target_month, title, status
         FROM request_windows
         WHERE worksite_id = $1
         ORDER BY target_year DESC, target_month DESC`,
        [user.worksiteId]
      ),
      db.query<StaffChoice>(
        `SELECT id, staff_code, full_name, employment_status
         FROM staff
         WHERE worksite_id = $1
         ORDER BY display_order ASC, staff_code ASC`,
        [user.worksiteId]
      ),
    ]);
    windows = winRes.rows;
    staff = staffRes.rows;
    activeWindowId =
      windows.find((w) => w.id === sp.windowId)?.id ?? windows[0]?.id ?? null;

    if (activeWindowId) {
      const [reqRes, rulesRes] = await Promise.all([
        db.query<
          Omit<ApprovalRequestRow, "conditionConflicts" | "isConcentratedDay"> & {
            employment_status: string;
          }
        >(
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
               ELSE 4
             END,
             ar.target_date ASC`,
          [activeWindowId]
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

      const activeStaffCount = staff.filter((s) => s.employment_status === "active").length;
      const daily = computeDailyConcentration(
        reqRes.rows.map((r) => ({
          target_date: r.target_date,
          request_type: r.request_type as RequestType,
          status: r.status as RequestStatus,
          staff_name: r.staff_name,
        })),
        activeStaffCount
      );
      concentratedDays = daily.filter((d) => d.isConcentrated);
      const concSet = new Set(concentratedDays.map((d) => d.date));

      requests = reqRes.rows.map((r) => {
        const rule = rulesRes.rows.find(
          (cr) =>
            cr.staff_id === r.staff_id &&
            cr.effective_from <= r.target_date &&
            (cr.effective_to === null || cr.effective_to >= r.target_date)
        );
        return {
          ...r,
          priority_mode: r.priority_mode as PriorityMode,
          request_type: r.request_type as RequestType,
          status: r.status as RequestStatus,
          conditionConflicts: detectRequestConditionConflicts({
            targetDate: r.target_date,
            requestType: r.request_type as RequestType,
            employmentStatus: r.employment_status,
            workableWeekdays: rule?.workable_weekdays,
            fixedHolidays: rule?.fixed_holidays_json,
            workableTimeWindows: rule?.workable_time_windows_json,
          }),
          isConcentratedDay: concSet.has(r.target_date),
        };
      });
    }
  }

  return (
    <AppShell
      user={user}
      pageTitle="希望承認"
      pageSubtitle="承認・一部承認・差戻し・却下・強制力設定・矛盾チェック・代理登録"
    >
      <RequestApprovalsClient
        initialWindows={windows}
        initialWindowId={activeWindowId}
        initialRequests={requests}
        staff={staff}
        initialConcentratedDays={concentratedDays}
      />
    </AppShell>
  );
}
