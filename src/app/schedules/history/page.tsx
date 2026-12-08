import React from "react";
import {
  checkPagePermission,
  renderAccessDenied,
  requirePageUser,
} from "@/lib/auth/page-guard";
import { hasPermission } from "@/lib/auth/permissions";
import { loadScheduleMonthWorkspace } from "@/lib/schedules/queries";
import { AppShell } from "@/components/AppShell";
import { ScheduleHistoryClient } from "@/components/ScheduleHistoryClient";

export const dynamic = "force-dynamic";

export default async function ScheduleHistoryPage({
  searchParams,
}: {
  searchParams: Promise<{ year?: string; month?: string; versionId?: string }>;
}) {
  const user = await requirePageUser();
  if (!checkPagePermission(user, "schedule:edit")) {
    return renderAccessDenied(user, "シフト確定・履歴", "schedule:edit");
  }

  const sp = await searchParams;
  const year = Number(sp.year || 2027);
  const month = Number(sp.month || 1);

  if (!user.worksiteId) {
    return (
      <AppShell user={user} pageTitle="シフト確定・履歴">
        <div className="bg-amber-50 border border-amber-200 rounded-xl p-5 text-sm">
          拠点が設定されていません。
        </div>
      </AppShell>
    );
  }

  const data = await loadScheduleMonthWorkspace({
    organizationId: user.organizationId,
    worksiteId: user.worksiteId,
    year: Number.isInteger(year) ? year : 2027,
    month: Number.isInteger(month) ? month : 1,
    versionId: sp.versionId,
    actorUserId: user.id,
  });

  return (
    <AppShell
      user={user}
      pageTitle="シフト確定・履歴"
      pageSubtitle="第1案・修正版・確定版のバージョン管理・復元・公開・前月ルール引継ぎ"
    >
      <ScheduleHistoryClient
        initialData={data}
        canFinalize={hasPermission(user.permissions, "schedule:finalize")}
      />
    </AppShell>
  );
}
