import React from "react";
import {
  checkPagePermission,
  renderAccessDenied,
  requirePageUser,
} from "@/lib/auth/page-guard";
import { AppShell } from "@/components/AppShell";
import { PhasePlaceholder } from "@/components/PhasePlaceholder";

export const dynamic = "force-dynamic";

export default async function RequestApprovalsPage() {
  const user = await requirePageUser();
  if (!checkPagePermission(user, "requests:approve")) {
    return renderAccessDenied(user, "希望承認", "requests:approve");
  }

  return (
    <AppShell
      user={user}
      pageTitle="希望承認"
      pageSubtitle="スタッフ希望の確認・承認・差戻し・却下・強制力設定・代理登録"
    >
      <PhasePlaceholder
        phase={3}
        title="希望承認・差戻し・代理入力管理"
        description="提出された希望を確認し，承認・一部承認・差戻し・却下・修正を行います。「必ず守る条件（確定勤務不可・承認済み有休）」と「可能な限り優先する希望」を明確に区別します。"
        plannedFeatures={[
          "承認待ち件数・希望休集中日・勤務条件との矛盾検出",
          "承認／一部承認／差戻し／却下／修正と履歴（request_decisions）保存",
          "強制力（必ず守る vs 可能な限り優先）の明示設定",
          "管理者によるスタッフ代理希望入力機能",
          "未承認希望を絶対に確定休暇扱いとしない安全設計",
        ]}
      />
    </AppShell>
  );
}
