import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getStore } from "@/lib/db/store";
import { requirePermission } from "@/lib/auth/session";
import { writeAuditLog } from "@/lib/audit/logger";
import { handleApiError } from "@/lib/api/error";

export const dynamic = "force-dynamic";

const createRevisionSchema = z.object({
  ruleSetId: z.string().uuid(),
  lockVersion: z.number().int().min(1),
  effectiveFrom: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "適用開始日は YYYY-MM-DD 形式で入力してください。"),
  effectiveTo: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .nullable()
    .optional()
    .default(null),
  notes: z.string().trim().max(500).optional().default(""),
  hardConstraints: z.object({
    min_daily_headcount: z.number().int().min(0).max(200),
    recommended_daily_headcount: z.number().int().min(0).max(200),
    max_daily_minutes: z.number().int().min(60).max(1440),
    max_weekly_minutes: z.number().int().min(60).max(10080),
    monthly_work_days_min: z.number().int().min(0).max(31),
    monthly_work_days_max: z.number().int().min(1).max(31),
    monthly_holidays_min: z.number().int().min(0).max(31),
    max_consecutive_work_days: z.number().int().min(1).max(31),
    min_rest_interval_minutes: z.number().int().min(0).max(1440),
    weekend_work_policy: z.enum(["fair", "rotate", "no_restriction"]).default("fair"),
    holiday_work_policy: z.enum(["fair", "closed_default", "no_restriction"]).default("fair"),
    treat_regular_day_off_request_as_hard: z.boolean(),
    check_prev_month_consecutive: z.boolean().default(true),
  }),
  softWeights: z.object({
    day_off_request_penalty: z.number().int().min(0).max(10000),
    work_preference_penalty: z.number().int().min(0).max(10000),
    recommended_headcount_shortage_penalty: z.number().int().min(0).max(10000),
    monthly_days_deviation_penalty: z.number().int().min(0).max(10000),
    weekend_fairness_penalty: z.number().int().min(0).max(10000),
    consecutive_work_penalty: z.number().int().min(0).max(10000),
    band_fairness_penalty: z.number().int().min(0).max(10000),
    workload_concentration_penalty: z.number().int().min(0).max(10000),
  }),
});

export async function GET() {
  try {
    const user = await requirePermission("rules:read");
    if (!user.worksiteId) {
      return NextResponse.json({ ruleSet: null, revisions: [] });
    }
    const store = await getStore();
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
        return { ruleSet: null, revisions: [] };
      }

      const ruleSet = {
        id: rsRow.id,
        name: String(rsRow.name ?? ""),
        description: String(rsRow.description ?? ""),
        lock_version: Number(rsRow.lock_version ?? 1),
      };

      const userById = new Map(r.all("app_users").map((u) => [u.id, u]));
      const revisions = r
        .filter("rule_revisions", (rv) => rv.rule_set_id === ruleSet.id)
        .sort((a, b) => Number(b.revision_no ?? 0) - Number(a.revision_no ?? 0))
        .map((rv) => ({
          id: rv.id,
          revision_no: Number(rv.revision_no ?? 0),
          effective_from: String(rv.effective_from),
          effective_to: rv.effective_to ? String(rv.effective_to) : null,
          hard_constraints_json: rv.hard_constraints_json,
          soft_weights_json: rv.soft_weights_json,
          notes: String(rv.notes ?? ""),
          created_at: String(rv.created_at ?? ""),
          created_by_name: rv.created_by_user_id
            ? ((userById.get(String(rv.created_by_user_id))?.display_name as string | undefined) ??
              null)
            : null,
        }));

      return { ruleSet, revisions };
    });

    return NextResponse.json(data);
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    const user = await requirePermission("rules:write");
    if (!user.worksiteId) {
      return NextResponse.json({ error: "拠点が未設定です。" }, { status: 400 });
    }
    const parsed = createRevisionSchema.parse(await req.json());

    if (parsed.hardConstraints.monthly_work_days_min > parsed.hardConstraints.monthly_work_days_max) {
      return NextResponse.json(
        { error: "月間勤務日数の下限が上限を超えています。" },
        { status: 400 }
      );
    }
    if (parsed.effectiveTo && parsed.effectiveTo < parsed.effectiveFrom) {
      return NextResponse.json(
        { error: "適用終了日は適用開始日以降の日付を指定してください。" },
        { status: 400 }
      );
    }

    const store = await getStore();
    const result = await store.mutate((tx) => {
      const rs = tx.byId("rule_sets", parsed.ruleSetId);
      if (!rs || rs.worksite_id !== user.worksiteId || rs.scope !== "common") {
        return { status: "not_found" as const };
      }
      if (Number(rs.lock_version ?? 1) !== parsed.lockVersion) {
        return { status: "conflict" as const };
      }

      const existingRevs = tx.filter("rule_revisions", (rv) => rv.rule_set_id === rs.id);
      const maxRev = existingRevs.reduce(
        (acc, rv) => Math.max(acc, Number(rv.revision_no ?? 0)),
        0
      );
      const nextRevNo = maxRev + 1;

      const updatedRs = tx.update("rule_sets", rs.id, {}, parsed.lockVersion);
      if (!updatedRs) {
        return { status: "conflict" as const };
      }

      const inserted = tx.insert("rule_revisions", {
        rule_set_id: rs.id,
        revision_no: nextRevNo,
        effective_from: parsed.effectiveFrom,
        effective_to: parsed.effectiveTo,
        hard_constraints_json: parsed.hardConstraints,
        soft_weights_json: parsed.softWeights,
        notes: parsed.notes || `第${nextRevNo}版として保存`,
        created_by_user_id: user.id,
      });

      return {
        status: "ok" as const,
        id: inserted.id,
        revisionNo: nextRevNo,
        lockVersion: Number(updatedRs.lock_version),
      };
    });

    if (result.status === "not_found") {
      return NextResponse.json({ error: "共通ルールセットが見つかりません。" }, { status: 404 });
    }
    if (result.status === "conflict") {
      return NextResponse.json(
        {
          error:
            "他の管理者が共通ルールを更新しました。画面を再読み込みして最新リビジョンを確認してください。",
          code: "OPTIMISTIC_LOCK_CONFLICT",
        },
        { status: 409 }
      );
    }

    await writeAuditLog({
      organizationId: user.organizationId,
      actorUserId: user.id,
      action: "common_rules.create_revision",
      entityType: "rule_revision",
      entityId: result.id,
      summary: `共通勤務ルールの第${result.revisionNo}版（適用開始: ${parsed.effectiveFrom}）を作成しました`,
      after: parsed,
    });

    return NextResponse.json(
      {
        id: result.id,
        revisionNo: result.revisionNo,
        lockVersion: result.lockVersion,
      },
      { status: 201 }
    );
  } catch (err) {
    return handleApiError(err);
  }
}
