import React from "react";
import { requirePageUser } from "@/lib/auth/page-guard";
import { AppShell } from "@/components/AppShell";
import { PhasePlaceholder } from "@/components/PhasePlaceholder";

export const dynamic = "force-dynamic";

export default async function MyShiftPage() {
  const user = await requirePageUser();

  return (
    <AppShell
      user={user}
      pageTitle="自分の公開シフト"
      pageSubtitle="確定・公開された月間シフトをスマートフォンから確認"
    >
      <PhasePlaceholder
        phase={5}
        title="スタッフ本人向け 公開シフト確認画面"
        description="管理者が確定・公開した月間シフトのうち，ご自身の勤務予定・時間帯・講座予定・月間集計をスマートフォンで見やすく確認できます。"
        plannedFeatures={[
          "公開済み最新バージョンの自分の勤務カレンダー表示",
          "1日複数時間帯（院内勤務＋講座等）の詳細時刻確認",
          "他スタッフの非公開情報（希望理由等）を一切含まない安全な表示",
        ]}
      />
    </AppShell>
  );
}
