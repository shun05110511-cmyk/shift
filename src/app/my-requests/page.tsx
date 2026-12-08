import React from "react";
import { getStore } from "@/lib/db/store";
import {
  checkPagePermission,
  renderAccessDenied,
  requirePageUser,
} from "@/lib/auth/page-guard";
import { AppShell } from "@/components/AppShell";
import {
  MyRequestsClient,
  type MyRequestRow,
  type MyWindowInfo,
} from "@/components/MyRequestsClient";

export const dynamic = "force-dynamic";

interface RequestWindowRecord extends MyWindowInfo {
  worksite_id: string;
  target_staff_ids: string[];
}

interface AvailabilityRequestRecord {
  id: string;
  request_window_id: string;
  staff_id: string;
  target_date: string;
  request_type: MyRequestRow["request_type"];
  start_minute: number | null;
  end_minute: number | null;
  priority_mode: MyRequestRow["priority_mode"];
  status: MyRequestRow["status"];
  reason: string;
  is_post_deadline_change: boolean;
  submitted_at: string | null;
}

interface RequestDecisionRecord {
  availability_request_id: string;
  decision_note: string;
  decided_at?: string;
  created_at?: string;
}

export default async function MyRequestsPage() {
  const user = await requirePageUser();
  if (!checkPagePermission(user, "requests:submit_own")) {
    return renderAccessDenied(user, "希望申請（スタッフ用）", "requests:submit_own");
  }

  let windows: MyWindowInfo[] = [];
  let activeWindow: MyWindowInfo | null = null;
  let requests: MyRequestRow[] = [];

  if (user.staffId && user.worksiteId) {
    const store = await getStore();
    const myStaffId = user.staffId;
    const worksiteId = user.worksiteId;

    const loaded = await store.read((r) => {
      const eligibleWindows: MyWindowInfo[] = r
        .filter<RequestWindowRecord>(
          "request_windows",
          (w) =>
            w.worksite_id === worksiteId &&
            (w.status === "open" || w.status === "closed")
        )
        .sort(
          (a, b) =>
            Number(b.target_year) - Number(a.target_year) ||
            Number(b.target_month) - Number(a.target_month)
        )
        .filter((w) => {
          const ids = Array.isArray(w.target_staff_ids) ? w.target_staff_ids : [];
          return ids.length === 0 || ids.includes(myStaffId);
        })
        .map((w) => ({
          id: w.id,
          target_year: w.target_year,
          target_month: w.target_month,
          title: w.title,
          open_at: String(w.open_at),
          close_at: String(w.close_at),
          max_day_off_requests: w.max_day_off_requests ?? null,
          allowed_request_types: Array.isArray(w.allowed_request_types)
            ? w.allowed_request_types
            : [],
          allow_post_deadline_change_request: Boolean(w.allow_post_deadline_change_request),
          status: w.status,
        }));

      const firstWindow = eligibleWindows[0] ?? null;
      let ownReqs: MyRequestRow[] = [];

      if (firstWindow) {
        const rawOwn = r
          .filter<AvailabilityRequestRecord>(
            "availability_requests",
            (ar) => ar.request_window_id === firstWindow.id && ar.staff_id === myStaffId
          )
          .sort((a, b) => String(a.target_date).localeCompare(String(b.target_date)));

        const ownIds = new Set(rawOwn.map((ar) => ar.id));
        const latestNoteByReqId = new Map<string, string>();
        const ownDecisions = r
          .filter<RequestDecisionRecord>("request_decisions", (rd) =>
            ownIds.has(rd.availability_request_id)
          )
          .sort((a, b) =>
            String(b.decided_at ?? b.created_at ?? "").localeCompare(
              String(a.decided_at ?? a.created_at ?? "")
            )
          );
        for (const rd of ownDecisions) {
          if (!latestNoteByReqId.has(rd.availability_request_id)) {
            latestNoteByReqId.set(rd.availability_request_id, rd.decision_note ?? "");
          }
        }

        ownReqs = rawOwn.map((ar) => ({
          id: ar.id,
          request_window_id: ar.request_window_id,
          target_date: String(ar.target_date),
          request_type: ar.request_type,
          start_minute: ar.start_minute ?? null,
          end_minute: ar.end_minute ?? null,
          priority_mode: ar.priority_mode,
          status: ar.status,
          reason: ar.reason ?? "",
          is_post_deadline_change: Boolean(ar.is_post_deadline_change),
          submitted_at: ar.submitted_at ? String(ar.submitted_at) : null,
          latest_decision_note: latestNoteByReqId.get(ar.id) ?? null,
        }));
      }

      return {
        windows: eligibleWindows,
        activeWindow: firstWindow,
        requests: ownReqs,
      };
    });

    windows = loaded.windows;
    activeWindow = loaded.activeWindow;
    requests = loaded.requests;
  }

  return (
    <AppShell
      user={user}
      pageTitle="希望申請（スタッフ用）"
      pageSubtitle="カレンダーから希望休・勤務希望を入力・提出・承認結果を確認"
    >
      <MyRequestsClient
        initialWindows={windows}
        initialActiveWindow={activeWindow}
        initialRequests={requests}
        staffLinked={Boolean(user.staffId)}
      />
    </AppShell>
  );
}
