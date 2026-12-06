import React from "react";
import {
  checkPagePermission,
  renderAccessDenied,
  requirePageUser,
} from "@/lib/auth/page-guard";
import { AppShell } from "@/components/AppShell";
import { PhasePlaceholder } from "@/components/PhasePlaceholder";

export const dynamic = "force-dynamic";

export default async function ScheduleHistoryPage() {
  const user = await requirePageUser();
  if (!checkPagePermission(user, "schedule:edit")) {
    return renderAccessDenied(user, "シフト確定・履歴", "schedule:edit");
  }

  return (
    <AppShell
      user={user}
      pageTitle="シフト確定・履歴"
      pageSubtitle="バージョン管理（第1案・修正版・確定版）・過去月閲覧・前月ルール引継ぎ"
    >
      <PhasePlaceholder
        phase={5}
        title="シフト確定・公開・バージョン履歴管理"
        description="作成・修正した各バージョンを保存し，前バージョン復元・確定・スタッフ公開・過去月の不変参照・前月ルールの翌月引継ぎを行います。"
        plannedFeatures={[
          "第1案・第2案・修正版・確定版のバージョン一覧と差分確認",
          "確定後の変更時は自動的に新バージョンを作成（履歴保全）",
          "退職スタッフを含む過去月シフトの正確な再表示",
          "前月の勤務ルールを翌月へ引き継ぐワンクリック機能",
        ]}
      />
    </AppShell>
  );
}
