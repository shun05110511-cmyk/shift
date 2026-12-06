import React from "react";
import {
  checkPagePermission,
  renderAccessDenied,
  requirePageUser,
} from "@/lib/auth/page-guard";
import { AppShell } from "@/components/AppShell";
import { PhasePlaceholder } from "@/components/PhasePlaceholder";

export const dynamic = "force-dynamic";

export default async function ScheduleEditorPage() {
  const user = await requirePageUser();
  if (!checkPagePermission(user, "schedule:edit")) {
    return renderAccessDenied(user, "月間シフト編集", "schedule:edit");
  }

  return (
    <AppShell
      user={user}
      pageTitle="月間シフト編集"
      pageSubtitle="縦＝日付・横＝スタッフの月間シフト表での手動編集・固定・リアルタイム検証"
    >
      <PhasePlaceholder
        phase={5}
        title="月間シフト表（日付縦×スタッフ横）編集画面"
        description="1日〜月末日を縦方向，在籍スタッフを横方向，右側にAM/中行/PM/合計実人数/不足人数を配置し，セル編集・複数時間帯追加・固定・Undo・同時編集競合検出を行います。"
        plannedFeatures={[
          "日付縦×スタッフ横の固定見出しグリッド・土日祝および勤務区分の色分け",
          "セルクリック編集・複数時間帯セグメント併用・講座追加・一括編集・Undo",
          "セル固定／固定解除と固定維持での部分再計算連携",
          "編集直後のリアルタイム人数・資格・連続勤務・二重割当チェック",
          "楽観的ロック（lock_version）による同時編集上書き防止",
        ]}
      />
    </AppShell>
  );
}
