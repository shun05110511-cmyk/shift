import React from "react";
import {
  checkPagePermission,
  renderAccessDenied,
  requirePageUser,
} from "@/lib/auth/page-guard";
import { loadScheduleMonthWorkspace } from "@/lib/schedules/queries";
import { AppShell } from "@/components/AppShell";
import { StaffingCheckClient } from "@/components/StaffingCheckClient";

export const dynamic = "force-dynamic";

export default async function StaffingCheckPage({
  searchParams,
}: {
  searchParams: Promise<{ year?: string; month?: string; versionId?: string }>;
}) {
  const user = await requirePageUser();
  if (!checkPagePermission(user, "schedule:edit")) {
    return renderAccessDenied(user, "日別配置人数確認", "schedule:edit");
  }

  const sp = await searchParams;
  const year = Number(sp.year || 2027);
  const month = Number(sp.month || 1);

  if (!user.worksiteId) {
    return (
      <AppShell user={user} pageTitle="日別配置人数確認">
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
      pageTitle="日別配置人数確認"
      pageSubtitle="時間帯別同時配置人数・必要資格者数・実人数（二重カウントなし）・スタッフ別月間集計"
    >
      <StaffingCheckClient initialData={data} />
    </AppShell>
  );
}
