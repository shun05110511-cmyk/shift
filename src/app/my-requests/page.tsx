import React from "react";
import { getDb } from "@/lib/db/client";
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

export default async function MyRequestsPage() {
  const user = await requirePageUser();
  if (!checkPagePermission(user, "requests:submit_own")) {
    return renderAccessDenied(user, "希望申請（スタッフ用）", "requests:submit_own");
  }

  let windows: MyWindowInfo[] = [];
  let activeWindow: MyWindowInfo | null = null;
  let requests: MyRequestRow[] = [];

  if (user.staffId && user.worksiteId) {
    const db = await getDb();
    const winRes = await db.query<MyWindowInfo & { target_staff_ids: string[] }>(
      `SELECT id, target_year, target_month, title,
              open_at::text AS open_at, close_at::text AS close_at,
              target_staff_ids, max_day_off_requests, allowed_request_types,
              allow_post_deadline_change_request, status
       FROM request_windows
       WHERE worksite_id = $1 AND status IN ('open', 'closed')
       ORDER BY target_year DESC, target_month DESC`,
      [user.worksiteId]
    );

    windows = winRes.rows.filter((w) => {
      const ids = Array.isArray(w.target_staff_ids) ? w.target_staff_ids : [];
      return ids.length === 0 || ids.includes(user.staffId!);
    });
    activeWindow = windows[0] ?? null;

    if (activeWindow) {
      const reqRes = await db.query<MyRequestRow>(
        `SELECT
           ar.id, ar.request_window_id, ar.target_date::text AS target_date,
           ar.request_type, ar.start_minute, ar.end_minute, ar.priority_mode,
           ar.status, ar.reason, ar.is_post_deadline_change,
           ar.submitted_at::text AS submitted_at,
           (
             SELECT rd.decision_note
             FROM request_decisions rd
             WHERE rd.availability_request_id = ar.id
             ORDER BY rd.decided_at DESC LIMIT 1
           ) AS latest_decision_note
         FROM availability_requests ar
         WHERE ar.request_window_id = $1 AND ar.staff_id = $2
         ORDER BY ar.target_date ASC`,
        [activeWindow.id, user.staffId]
      );
      requests = reqRes.rows;
    }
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
