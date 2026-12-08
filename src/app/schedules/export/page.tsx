import React from "react";
import { getDb } from "@/lib/db/client";
import {
  checkPagePermission,
  renderAccessDenied,
  requirePageUser,
} from "@/lib/auth/page-guard";
import { loadScheduleMonthWorkspace } from "@/lib/schedules/queries";
import { AppShell } from "@/components/AppShell";
import {
  ExcelExportClient,
  type ExportHistoryRow,
  type ExportProfileRow,
} from "@/components/ExcelExportClient";

export const dynamic = "force-dynamic";

export default async function ScheduleExportPage({
  searchParams,
}: {
  searchParams: Promise<{ year?: string; month?: string; versionId?: string }>;
}) {
  const user = await requirePageUser();
  if (!checkPagePermission(user, "excel:export")) {
    return renderAccessDenied(user, "Excel出力", "excel:export");
  }

  if (!user.worksiteId) {
    return (
      <AppShell user={user} pageTitle="Excel出力">
        <div className="bg-amber-50 border border-amber-200 rounded-xl p-5 text-sm">
          拠点が設定されていません。
        </div>
      </AppShell>
    );
  }

  const sp = await searchParams;
  const year = Number(sp.year || 2027);
  const month = Number(sp.month || 2);
  const db = await getDb();

  const [workspace, profilesRes, historyRes] = await Promise.all([
    loadScheduleMonthWorkspace({
      organizationId: user.organizationId,
      worksiteId: user.worksiteId,
      year,
      month,
      versionId: sp.versionId,
      actorUserId: user.id,
    }),
    db.query<ExportProfileRow>(
      `SELECT id, name, paper_size, orientation, max_staff_per_page,
              include_gross_headcount_col, is_default
       FROM export_profiles
       WHERE worksite_id = $1
       ORDER BY is_default DESC, created_at ASC`,
      [user.worksiteId]
    ),
    db.query<ExportHistoryRow>(
      `SELECT eh.id, eh.file_name, eh.exported_at::text AS exported_at,
              u.display_name AS exported_by_name,
              sv.version_no, sv.label AS version_label, sm.year, sm.month
       FROM export_history eh
       JOIN schedule_versions sv ON sv.id = eh.schedule_version_id
       JOIN schedule_months sm ON sm.id = sv.schedule_month_id
       LEFT JOIN app_users u ON u.id = eh.exported_by_user_id
       WHERE sm.worksite_id = $1
       ORDER BY eh.exported_at DESC
       LIMIT 20`,
      [user.worksiteId]
    ),
  ]);

  return (
    <AppShell
      user={user}
      pageTitle="Excel出力"
      pageSubtitle="日付縦×スタッフ横・4シート構成・A3/A4横印刷・出力前プレビュー"
    >
      <ExcelExportClient
        initialWorkspace={workspace}
        initialProfiles={profilesRes.rows}
        initialHistory={historyRes.rows}
        organizationName={user.organizationName}
        worksiteName={user.worksiteName || user.organizationName}
      />
    </AppShell>
  );
}
