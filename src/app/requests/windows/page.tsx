import React from "react";
import { getStore } from "@/lib/db/store";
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

interface RequestWindowRecord extends RequestWindowRow {
  worksite_id: string;
}

interface StaffRecord {
  id: string;
  worksite_id: string;
  staff_code: string;
  full_name: string;
  department: string;
  employment_status: string;
  display_order: number;
}

interface AvailabilityRequestRecord {
  id: string;
  request_window_id: string;
  staff_id: string;
  target_date: string;
  request_type: RequestType;
  status: RequestStatus;
  is_post_deadline_change: boolean;
}

export default async function RequestWindowsPage() {
  const user = await requirePageUser();
  if (!checkPagePermission(user, "requests:read_all")) {
    return renderAccessDenied(user, "希望受付管理", "requests:read_all");
  }

  let windows: RequestWindowRow[] = [];
  let summary: WindowSummary | null = null;

  if (user.worksiteId) {
    const store = await getStore();
    const worksiteId = user.worksiteId;

    const loaded = await store.read((r) => {
      const winList: RequestWindowRow[] = r
        .filter<RequestWindowRecord>(
          "request_windows",
          (w) => w.worksite_id === worksiteId
        )
        .sort(
          (a, b) =>
            Number(b.target_year) - Number(a.target_year) ||
            Number(b.target_month) - Number(a.target_month)
        )
        .map((w) => ({
          id: w.id,
          target_year: w.target_year,
          target_month: w.target_month,
          title: w.title,
          open_at: String(w.open_at),
          close_at: String(w.close_at),
          target_staff_ids: Array.isArray(w.target_staff_ids) ? w.target_staff_ids : [],
          max_day_off_requests: w.max_day_off_requests ?? null,
          allowed_request_types: Array.isArray(w.allowed_request_types)
            ? w.allowed_request_types
            : [],
          allow_post_deadline_change_request: Boolean(w.allow_post_deadline_change_request),
          unsubmitted_policy: w.unsubmitted_policy,
          status: w.status,
        }));

      const allStaff = r.all<StaffRecord>("staff");
      const staffById = new Map(allStaff.map((s) => [s.id, s]));

      const activeStaff = allStaff
        .filter(
          (s) => s.worksite_id === worksiteId && s.employment_status === "active"
        )
        .sort(
          (a, b) =>
            Number(a.display_order ?? 0) - Number(b.display_order ?? 0) ||
            String(a.staff_code).localeCompare(String(b.staff_code))
        )
        .map((s) => ({
          id: s.id,
          staff_code: s.staff_code,
          full_name: s.full_name,
          department: s.department,
        }));

      let winSummary: WindowSummary | null = null;
      const first = winList[0];
      if (first) {
        const targetIds = Array.isArray(first.target_staff_ids) ? first.target_staff_ids : [];
        const targetStaff =
          targetIds.length > 0
            ? activeStaff.filter((s) => targetIds.includes(s.id))
            : activeStaff;

        const reqRows = r
          .filter<AvailabilityRequestRecord>(
            "availability_requests",
            (ar) => ar.request_window_id === first.id && staffById.has(ar.staff_id)
          )
          .sort((a, b) => String(a.target_date).localeCompare(String(b.target_date)))
          .map((ar) => ({
            id: ar.id,
            staff_id: ar.staff_id,
            staff_name: staffById.get(ar.staff_id)!.full_name,
            target_date: String(ar.target_date),
            request_type: ar.request_type,
            status: ar.status,
            is_post_deadline_change: Boolean(ar.is_post_deadline_change),
          }));

        const byStaff = new Map<string, typeof reqRows>();
        for (const item of reqRows) {
          const list = byStaff.get(item.staff_id) ?? [];
          list.push(item);
          byStaff.set(item.staff_id, list);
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
          reqRows,
          targetStaff.length
        );
        winSummary = {
          windowId: first.id,
          targetStaffCount: targetStaff.length,
          submittedStaffCount: staffStatuses.filter((s) => s.submissionState === "submitted").length,
          draftStaffCount: staffStatuses.filter((s) => s.submissionState === "draft").length,
          unsubmittedStaffCount: staffStatuses.filter((s) => s.submissionState === "unsubmitted").length,
          pendingApprovalCount: reqRows.filter((item) => item.status === "submitted").length,
          postDeadlineChangeCount: reqRows.filter((item) => item.is_post_deadline_change).length,
          staffStatuses,
          dailyConcentration,
          concentratedDays: dailyConcentration.filter((d) => d.isConcentrated),
        };
      }

      return { windows: winList, summary: winSummary };
    });

    windows = loaded.windows;
    summary = loaded.summary;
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
