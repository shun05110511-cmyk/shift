import React from "react";
import { getDb } from "@/lib/db/client";
import {
  checkPagePermission,
  renderAccessDenied,
  requirePageUser,
} from "@/lib/auth/page-guard";
import { hasPermission } from "@/lib/auth/permissions";
import {
  computeDailyConcentration,
  type RequestStatus,
  type RequestType,
} from "@/lib/requests/constants";
import { AppShell } from "@/components/AppShell";
import {
  RequestWindowsClient,
  type RequestWindowRow,
  type WindowSummary,
} from "@/components/RequestWindowsClient";

export const dynamic = "force-dynamic";

export default async function RequestWindowsPage() {
  const user = await requirePageUser();
  if (!checkPagePermission(user, "requests:read_all")) {
    return renderAccessDenied(user, "希望受付管理", "requests:read_all");
  }

  const db = await getDb();
  let windows: RequestWindowRow[] = [];
  let summary: WindowSummary | null = null;

  if (user.worksiteId) {
    const [winRes, staffRes] = await Promise.all([
      db.query<RequestWindowRow>(
        `SELECT id, target_year, target_month, title,
                open_at::text AS open_at, close_at::text AS close_at,
                target_staff_ids, max_day_off_requests, allowed_request_types,
                allow_post_deadline_change_request, unsubmitted_policy, status
         FROM request_windows
         WHERE worksite_id = $1
         ORDER BY target_year DESC, target_month DESC`,
        [user.worksiteId]
      ),
      db.query<{
        id: string;
        staff_code: string;
        full_name: string;
        department: string;
      }>(
        `SELECT id, staff_code, full_name, department
         FROM staff
         WHERE worksite_id = $1 AND employment_status = 'active'
         ORDER BY display_order ASC, staff_code ASC`,
        [user.worksiteId]
      ),
    ]);
    windows = winRes.rows;

    const first = windows[0];
    if (first) {
      const targetIds = Array.isArray(first.target_staff_ids) ? first.target_staff_ids : [];
      const targetStaff =
        targetIds.length > 0
          ? staffRes.rows.filter((s) => targetIds.includes(s.id))
          : staffRes.rows;

      const reqRes = await db.query<{
        id: string;
        staff_id: string;
        staff_name: string;
        target_date: string;
        request_type: RequestType;
        status: RequestStatus;
        is_post_deadline_change: boolean;
      }>(
        `SELECT ar.id, ar.staff_id, s.full_name AS staff_name,
                ar.target_date::text AS target_date, ar.request_type, ar.status,
                ar.is_post_deadline_change
         FROM availability_requests ar
         JOIN staff s ON s.id = ar.staff_id
         WHERE ar.request_window_id = $1
         ORDER BY ar.target_date ASC`,
        [first.id]
      );

      const byStaff = new Map<string, typeof reqRes.rows>();
      for (const r of reqRes.rows) {
        const list = byStaff.get(r.staff_id) ?? [];
        list.push(r);
        byStaff.set(r.staff_id, list);
      }

      const staffStatuses = targetStaff.map((st) => {
        const items = byStaff.get(st.id) ?? [];
        const hasSubmitted = items.some((i) => i.status !== "draft");
        const hasDraft = items.some((i) => i.status === "draft");
        return {
          staffId: st.id,
          staffCode: st.staff_code,
          fullName: st.full_name,
          department: st.department,
          submissionState: (hasSubmitted
            ? "submitted"
            : hasDraft
              ? "draft"
              : "unsubmitted") as "submitted" | "draft" | "unsubmitted",
          totalRequests: items.length,
          pendingCount: items.filter((i) => i.status === "submitted").length,
          approvedCount: items.filter(
            (i) => i.status === "approved" || i.status === "partially_approved"
          ).length,
        };
      });

      const dailyConcentration = computeDailyConcentration(
        reqRes.rows,
        targetStaff.length
      );
      summary = {
        windowId: first.id,
        targetStaffCount: targetStaff.length,
        submittedStaffCount: staffStatuses.filter((s) => s.submissionState === "submitted").length,
        draftStaffCount: staffStatuses.filter((s) => s.submissionState === "draft").length,
        unsubmittedStaffCount: staffStatuses.filter((s) => s.submissionState === "unsubmitted").length,
        pendingApprovalCount: reqRes.rows.filter((r) => r.status === "submitted").length,
        postDeadlineChangeCount: reqRes.rows.filter((r) => r.is_post_deadline_change).length,
        staffStatuses,
        dailyConcentration,
        concentratedDays: dailyConcentration.filter((d) => d.isConcentrated),
      };
    }
  }

  return (
    <AppShell
      user={user}
      pageTitle="希望受付管理"
      pageSubtitle="対象月ごとの受付期間・締切・提出状況・希望休集中日の確認"
    >
      <RequestWindowsClient
        initialWindows={windows}
        initialSummary={summary}
        canApprove={hasPermission(user.permissions, "requests:approve")}
      />
    </AppShell>
  );
}
