import React from "react";
import {
  checkPagePermission,
  renderAccessDenied,
  requirePageUser,
} from "@/lib/auth/page-guard";
import { AppShell } from "@/components/AppShell";
import { PhasePlaceholder } from "@/components/PhasePlaceholder";

export const dynamic = "force-dynamic";

export default async function ScheduleExportPage() {
  const user = await requirePageUser();
  if (!checkPagePermission(user, "excel:export")) {
    return renderAccessDenied(user, "Excel出力", "excel:export");
  }

  return (
    <AppShell
      user={user}
      pageTitle="Excel出力"
      pageSubtitle="日付縦×スタッフ横レイアウト・4シート構成・A3/A4横印刷・出力前プレビュー"
    >
      <PhasePlaceholder
        phase={7}
        title="Excel出力（4シート・プレビュー・印刷設定）"
        description="ExcelJSを用いて「月間シフト表」「時間帯別配置チェック」「スタッフ別集計」「勤務区分凡例・出力条件」の4シートを出力します。出力前に画面上でプレビューを確認できます。"
        plannedFeatures={[
          "縦＝日付（1〜月末）・横＝スタッフ・右＝人数集計・下＝スタッフ月間集計レイアウト",
          "AM/中行/PM人数と院内実人数（二重カウントなし）・任意の延べ人数列出力",
          "A3横既定・A4横切替・スタッフ多数の場合の複数ページ自動分割＋見出し固定",
          "出力前ブラウザプレビュー・出力履歴保存・Excel直接編集非同期の明示",
        ]}
      />
    </AppShell>
  );
}
