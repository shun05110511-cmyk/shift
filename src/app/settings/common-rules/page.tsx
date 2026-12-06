import React from "react";
import { getDb } from "@/lib/db/client";
import {
  checkPagePermission,
  renderAccessDenied,
  requirePageUser,
} from "@/lib/auth/page-guard";
import { hasPermission } from "@/lib/auth/permissions";
import { AppShell } from "@/components/AppShell";
import {
  CommonRulesClient,
  type CommonRuleRevision,
  type CommonRuleSetInfo,
} from "@/components/CommonRulesClient";

export const dynamic = "force-dynamic";

export default async function CommonRulesPage() {
  const user = await requirePageUser();
  if (!checkPagePermission(user, "rules:read")) {
    return renderAccessDenied(user, "共通ルール設定", "rules:read");
  }

  const db = await getDb();
  let ruleSet: CommonRuleSetInfo | null = null;
  let revisions: CommonRuleRevision[] = [];

  if (user.worksiteId) {
    const rsRes = await db.query<CommonRuleSetInfo>(
      `SELECT id, name, description, lock_version
       FROM rule_sets
       WHERE worksite_id = $1 AND scope = 'common' AND is_active = TRUE
       ORDER BY created_at ASC LIMIT 1`,
      [user.worksiteId]
    );
    ruleSet = rsRes.rows[0] ?? null;

    if (ruleSet) {
      const revRes = await db.query<CommonRuleRevision>(
        `SELECT
           rv.id, rv.revision_no, rv.effective_from::text AS effective_from,
           rv.effective_to::text AS effective_to, rv.hard_constraints_json,
           rv.soft_weights_json, rv.notes, rv.created_at::text AS created_at,
           u.display_name AS created_by_name
         FROM rule_revisions rv
         LEFT JOIN app_users u ON u.id = rv.created_by_user_id
         WHERE rv.rule_set_id = $1
         ORDER BY rv.revision_no DESC`,
        [ruleSet.id]
      );
      revisions = revRes.rows;
    }
  }

  return (
    <AppShell
      user={user}
      pageTitle="共通ルール設定"
      pageSubtitle="ハード制約・ソフト制約重み付けと適用開始日付きリビジョン管理"
    >
      <CommonRulesClient
        initialRuleSet={ruleSet}
        initialRevisions={revisions}
        canWrite={hasPermission(user.permissions, "rules:write")}
      />
    </AppShell>
  );
}
