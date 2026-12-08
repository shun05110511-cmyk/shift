import React from "react";
import { getStore } from "@/lib/db/store";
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

  const store = await getStore();
  let ruleSet: CommonRuleSetInfo | null = null;
  let revisions: CommonRuleRevision[] = [];

  if (user.worksiteId) {
    const data = await store.read((r) => {
      const rsRow = r
        .filter(
          "rule_sets",
          (rs) =>
            rs.worksite_id === user.worksiteId &&
            rs.scope === "common" &&
            Boolean(rs.is_active)
        )
        .sort((a, b) => String(a.created_at ?? "").localeCompare(String(b.created_at ?? "")))[0];

      if (!rsRow) {
        return { ruleSet: null as CommonRuleSetInfo | null, revisions: [] as CommonRuleRevision[] };
      }

      const foundRuleSet: CommonRuleSetInfo = {
        id: rsRow.id,
        name: String(rsRow.name ?? ""),
        description: String(rsRow.description ?? ""),
        lock_version: Number(rsRow.lock_version ?? 1),
      };

      const userById = new Map(r.all("app_users").map((u) => [u.id, u]));
      const foundRevs: CommonRuleRevision[] = r
        .filter("rule_revisions", (rv) => rv.rule_set_id === foundRuleSet.id)
        .sort((a, b) => Number(b.revision_no ?? 0) - Number(a.revision_no ?? 0))
        .map((rv) => ({
          id: rv.id,
          revision_no: Number(rv.revision_no ?? 0),
          effective_from: String(rv.effective_from),
          effective_to: rv.effective_to ? String(rv.effective_to) : null,
          hard_constraints_json:
            (rv.hard_constraints_json as CommonRuleRevision["hard_constraints_json"]) ?? {},
          soft_weights_json:
            (rv.soft_weights_json as CommonRuleRevision["soft_weights_json"]) ?? {},
          notes: String(rv.notes ?? ""),
          created_at: String(rv.created_at ?? ""),
          created_by_name: rv.created_by_user_id
            ? ((userById.get(String(rv.created_by_user_id))?.display_name as string | undefined) ??
              null)
            : null,
        }));

      return { ruleSet: foundRuleSet, revisions: foundRevs };
    });
    ruleSet = data.ruleSet;
    revisions = data.revisions;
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
