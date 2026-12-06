import React from "react";
import {
  checkPagePermission,
  renderAccessDenied,
  requirePageUser,
} from "@/lib/auth/page-guard";
import { AppShell } from "@/components/AppShell";
import { PhasePlaceholder } from "@/components/PhasePlaceholder";

export const dynamic = "force-dynamic";

export default async function StaffingCheckPage() {
  const user = await requirePageUser();
  if (!checkPagePermission(user, "schedule:edit")) {
    return renderAccessDenied(user, "日別配置人数確認", "schedule:edit");
  }

  return (
    <AppShell
      user={user}
      pageTitle="日別配置人数確認"
      pageSubtitle="時間帯別の同時配置人数・必要資格者数・ルール違反の詳細検証"
    >
      <PhasePlaceholder
        phase={5}
        title="日別・時間帯別配置人数および資格者数チェック"
        description="30分（15分変更可）ごとの同時配置人数・資格者数と必要人数の過不足，およびスタッフ別月間勤務集計・連続勤務違反を一括確認できます。"
        plannedFeatures={[
          "日別AM/中行/PM人数・院内実人数（AM+PM兼務の二重カウント防止）確認",
          "時間帯別の必要人数 vs 実配置人数・不足人数の強調表示",
          "必要資格者数（柔道整復師・鍼灸師等）の充足チェック",
          "講座・出勤扱い等と院内勤務時間の分離集計確認",
        ]}
      />
    </AppShell>
  );
}
