import React from "react";
import {
  checkPagePermission,
  renderAccessDenied,
  requirePageUser,
} from "@/lib/auth/page-guard";
import { AppShell } from "@/components/AppShell";
import { PhasePlaceholder } from "@/components/PhasePlaceholder";

export const dynamic = "force-dynamic";

export default async function RequestWindowsPage() {
  const user = await requirePageUser();
  if (!checkPagePermission(user, "requests:read_all")) {
    return renderAccessDenied(user, "希望受付管理", "requests:read_all");
  }

  return (
    <AppShell
      user={user}
      pageTitle="希望受付管理"
      pageSubtitle="対象月ごとの受付開始・締切日・件数上限・未提出者状況の管理"
    >
      <PhasePlaceholder
        phase={3}
        title="希望受付期間・提出状況ダッシュボード"
        description="対象月ごとの希望受付開始日・締切日・希望休申請上限・締切後変更可否・未提出者の扱いを管理し，提出済み／未提出スタッフおよび希望集中日を一目で確認できます。"
        plannedFeatures={[
          "対象月ごとの受付期間・希望休上限件数・申請可能区分の設定",
          "提出済み・下書き・未入力スタッフ一覧の確認",
          "日付別の希望休集中ヒートマップと警告表示",
          "締切後の変更依頼受付および変更履歴管理",
        ]}
      />
    </AppShell>
  );
}
