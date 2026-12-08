import React from "react";
import { getDb } from "@/lib/db/client";
import {
  checkPagePermission,
  renderAccessDenied,
  requirePageUser,
} from "@/lib/auth/page-guard";
import { ensureMonthAndInitialVersion } from "@/lib/schedules/queries";
import { buildSolverPayloadAndPreflight } from "@/lib/solver/payload-builder";
import { AppShell } from "@/components/AppShell";
import {
  ScheduleGenerateClient,
  type SolverRunHistoryItem,
  type VersionOption,
} from "@/components/ScheduleGenerateClient";

export const dynamic = "force-dynamic";

export default async function ScheduleGeneratePage({
  searchParams,
}: {
  searchParams: Promise<{ year?: string; month?: string }>;
}) {
  const user = await requirePageUser();
  if (!checkPagePermission(user, "schedule:generate")) {
    return renderAccessDenied(user, "シフト自動作成", "schedule:generate");
  }

  const sp = await searchParams;
  const year = Number(sp.year || 2027);
  const month = Number(sp.month || 1);

  if (!user.worksiteId) {
    return (
      <AppShell user={user} pageTitle="シフト自動作成">
        <div className="bg-amber-50 border border-amber-200 rounded-xl p-5 text-sm">
          拠点が設定されていません。
        </div>
      </AppShell>
    );
  }

  const { monthId } = await ensureMonthAndInitialVersion(
    user.worksiteId,
    year,
    month,
    user.id
  );
  const db = await getDb();

  const [{ preflight }, versionsRes, runsRes] = await Promise.all([
    buildSolverPayloadAndPreflight({
      organizationId: user.organizationId,
      worksiteId: user.worksiteId,
      year,
      month,
    }),
    db.query<VersionOption>(
      `SELECT id, version_no, label, status, is_finalized, is_published,
              (SELECT COUNT(*)::int FROM daily_assignments da WHERE da.schedule_version_id = sv.id AND da.is_locked = TRUE) AS locked_count
       FROM schedule_versions sv
       WHERE schedule_month_id = $1
       ORDER BY version_no DESC`,
      [monthId]
    ),
    db.query<SolverRunHistoryItem>(
      `SELECT sr.id, sr.status, sr.duration_ms, sr.created_at::text AS created_at,
              sr.diagnostics_json, sr.conflicts_json, sr.result_version_id,
              u.display_name AS executed_by_name,
              rv.version_no AS result_version_no, rv.label AS result_version_label
       FROM solver_runs sr
       LEFT JOIN app_users u ON u.id = sr.executed_by_user_id
       LEFT JOIN schedule_versions rv ON rv.id = sr.result_version_id
       WHERE sr.schedule_month_id = $1
       ORDER BY sr.created_at DESC
       LIMIT 15`,
      [monthId]
    ),
  ]);

  return (
    <AppShell
      user={user}
      pageTitle="シフト自動作成"
      pageSubtitle="必須条件厳守・希望休優先・固定セル維持部分再計算・解なし原因診断"
    >
      <ScheduleGenerateClient
        initialYear={year}
        initialMonth={month}
        initialPreflight={preflight}
        initialVersions={versionsRes.rows}
        initialRuns={runsRes.rows}
      />
    </AppShell>
  );
}
