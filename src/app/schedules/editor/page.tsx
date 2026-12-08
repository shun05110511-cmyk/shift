import React from "react";
import {
  checkPagePermission,
  renderAccessDenied,
  requirePageUser,
} from "@/lib/auth/page-guard";
import { loadScheduleMonthWorkspace } from "@/lib/schedules/queries";
import { AppShell } from "@/components/AppShell";
import { ShiftEditorClient } from "@/components/ShiftEditorClient";

export const dynamic = "force-dynamic";

export default async function ScheduleEditorPage({
  searchParams,
}: {
  searchParams: Promise<{ year?: string; month?: string; versionId?: string }>;
}) {
  const user = await requirePageUser();
  if (!checkPagePermission(user, "schedule:edit")) {
    return renderAccessDenied(user, "月間シフト編集", "schedule:edit");
  }

  const sp = await searchParams;
  const year = Number(sp.year || 2027);
  const month = Number(sp.month || 1);

  if (!user.worksiteId) {
    return (
      <AppShell user={user} pageTitle="月間シフト編集">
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
      pageTitle="月間シフト編集"
      pageSubtitle="日付縦×スタッフ横・複数時間帯併用・セル固定・Undo・リアルタイム配置検証"
    >
      <ShiftEditorClient initialData={data} />
    </AppShell>
  );
}
