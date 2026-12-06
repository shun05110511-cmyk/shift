import React from "react";
import {
  checkPagePermission,
  renderAccessDenied,
  requirePageUser,
} from "@/lib/auth/page-guard";
import { AppShell } from "@/components/AppShell";
import { PhasePlaceholder } from "@/components/PhasePlaceholder";

export const dynamic = "force-dynamic";

export default async function EventsPage() {
  const user = await requirePageUser();
  if (!checkPagePermission(user, "events:write")) {
    return renderAccessDenied(user, "講座・特別予定管理", "events:write");
  }

  return (
    <AppShell
      user={user}
      pageTitle="講座・特別予定管理"
      pageSubtitle="講座・研修・学会・出勤扱い等の時間帯別予定と固定管理"
    >
      <PhasePlaceholder
        phase={4}
        title="講座・研修・学会・出勤扱い等の特別予定管理"
        description="1つの予定に複数スタッフを登録し，出勤扱い・勤務時間算入・現場人数算入（例：講座は勤務扱いだが現場人数外）・固定予定フラグを管理します。"
        plannedFeatures={[
          "予定名・日付・開始/終了時刻・場所・勤務区分・複数担当スタッフの登録",
          "出勤扱い／勤務時間算入／現場人数算入の個別設定",
          "固定予定フラグ（シフト再作成時も維持）",
          "同時間帯の希望休・確定休暇との競合検知（無断削除せず警告表示）",
        ]}
      />
    </AppShell>
  );
}
