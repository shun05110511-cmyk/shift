import React from "react";
import {
  checkPagePermission,
  renderAccessDenied,
  requirePageUser,
} from "@/lib/auth/page-guard";
import { AppShell } from "@/components/AppShell";
import { PhasePlaceholder } from "@/components/PhasePlaceholder";

export const dynamic = "force-dynamic";

export default async function MyRequestsPage() {
  const user = await requirePageUser();
  if (!checkPagePermission(user, "requests:submit_own")) {
    return renderAccessDenied(user, "希望申請（スタッフ用）", "requests:submit_own");
  }

  return (
    <AppShell
      user={user}
      pageTitle="希望申請（スタッフ用）"
      pageSubtitle="スマートフォンから月間カレンダーで希望休・勤務希望を簡単申請"
    >
      <PhasePlaceholder
        phase={3}
        title="スマートフォン対応 スタッフ希望申請カレンダー"
        description="月間カレンダーから日付をタップし，休み希望・絶対勤務不可・出勤希望・AM/PM/終日希望・午前/午後不可・指定時間帯のみ可能・有給休暇希望（10種＋任意備考）を入力・下書き保存・提出できます。"
        plannedFeatures={[
          "スマホ片手操作に最適化した月間カレンダー入力UI",
          "10種類の希望区分＋時間帯指定＋任意備考入力（不要な個人情報は非収集）",
          "下書き保存・提出・締切前修正・締切後の変更依頼申請",
          "自分の提出状況および承認／一部承認／差戻し／却下結果の確認",
        ]}
      />
    </AppShell>
  );
}
