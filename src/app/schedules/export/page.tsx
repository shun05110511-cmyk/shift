import React from "react";
import { getStore } from "@/lib/db/store";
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
  const store = await getStore();

  const [workspace, { profiles, history }] = await Promise.all([
    loadScheduleMonthWorkspace({
      organizationId: user.organizationId,
      worksiteId: user.worksiteId,
      year,
      month,
      versionId: sp.versionId,
      actorUserId: user.id,
    }),
    store.read((r) => {
      const profilesList: ExportProfileRow[] = r
        .filter("export_profiles", (p) => p.worksite_id === user.worksiteId)
        .sort(
          (a, b) =>
            (Boolean(b.is_default) ? 1 : 0) - (Boolean(a.is_default) ? 1 : 0) ||
            String(a.created_at ?? "").localeCompare(String(b.created_at ?? ""))
        )
        .map((p) => ({
          id: p.id,
          name: String(p.name),
          paper_size: p.paper_size as ExportProfileRow["paper_size"],
          orientation: p.orientation as ExportProfileRow["orientation"],
          max_staff_per_page: Number(p.max_staff_per_page),
          include_gross_headcount_col: Boolean(p.include_gross_headcount_col),
          is_default: Boolean(p.is_default),
        }));

      const monthsById = new Map(
        r
          .filter("schedule_months", (sm) => sm.worksite_id === user.worksiteId)
          .map((sm) => [sm.id, sm])
      );
      const versionsById = new Map(
        r
          .filter("schedule_versions", (sv) =>
            monthsById.has(String(sv.schedule_month_id))
          )
          .map((sv) => [sv.id, sv])
      );
      const userNameById = new Map<string, string>(
        r.all("app_users").map((u) => [u.id, String(u.display_name)])
      );

      const historyList: ExportHistoryRow[] = r
        .filter("export_history", (eh) =>
          versionsById.has(String(eh.schedule_version_id))
        )
        .sort((a, b) =>
          String(b.exported_at ?? b.created_at ?? "").localeCompare(
            String(a.exported_at ?? a.created_at ?? "")
          )
        )
        .slice(0, 20)
        .map((eh) => {
          const sv = versionsById.get(String(eh.schedule_version_id))!;
          const sm = monthsById.get(String(sv.schedule_month_id))!;
          return {
            id: eh.id,
            file_name: String(eh.file_name),
            exported_at: String(eh.exported_at ?? eh.created_at ?? ""),
            exported_by_name: eh.exported_by_user_id
              ? userNameById.get(String(eh.exported_by_user_id)) ?? null
              : null,
            version_no: Number(sv.version_no),
            version_label: String(sv.label),
            year: Number(sm.year),
            month: Number(sm.month),
          };
        });

      return { profiles: profilesList, history: historyList };
    }),
  ]);

  return (
    <AppShell
      user={user}
      pageTitle="Excel出力"
      pageSubtitle="日付縦×スタッフ横・4シート構成・A3/A4横印刷・出力前プレビュー"
    >
      <ExcelExportClient
        initialWorkspace={workspace}
        initialProfiles={profiles}
        initialHistory={history}
        organizationName={user.organizationName}
        worksiteName={user.worksiteName || user.organizationName}
      />
    </AppShell>
  );
}
