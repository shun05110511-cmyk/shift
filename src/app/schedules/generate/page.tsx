import React from "react";
import {
  checkPagePermission,
  renderAccessDenied,
  requirePageUser,
} from "@/lib/auth/page-guard";
import { AppShell } from "@/components/AppShell";
import { PhasePlaceholder } from "@/components/PhasePlaceholder";

export const dynamic = "force-dynamic";

export default async function ScheduleGeneratePage() {
  const user = await requirePageUser();
  if (!checkPagePermission(user, "schedule:generate")) {
    return renderAccessDenied(user, "シフト自動作成", "schedule:generate");
  }

  return (
    <AppShell
      user={user}
      pageTitle="シフト自動作成"
      pageSubtitle="OR-Tools (CP-SAT) による制約充足・最適化と事前チェック"
    >
      <PhasePlaceholder
        phase={6}
        title="シフト自動作成・部分再計算（OR-Tools CP-SAT）"
        description="共通ルール・曜日／時間帯ルール・個別ルール・承認済み希望・特別予定・前月末連続勤務・固定セルをすべて投入し，数理最適化で月間シフトを自動作成します。"
        plannedFeatures={[
          "作成前チェック（未提出者・未承認件数・固定競合・人員／資格不足）",
          "最適解／実行可能解／解なし／結果未確定／エラーの5区分ステータス表示",
          "解なし時の原因診断（例: 12月15日 AM 必要3名・可能2名・不足1名）と無断緩和禁止",
          "固定セルを維持した部分再計算と新バージョン自動保存",
          "希望休反映率・未反映一覧・スタッフ別集計・偏り指標の同時表示",
        ]}
      />
    </AppShell>
  );
}
