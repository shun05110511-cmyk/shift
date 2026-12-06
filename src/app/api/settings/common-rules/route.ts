import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getDb } from "@/lib/db/client";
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
    const db = await getDb();

    const rsRes = await db.query<{
      id: string;
      name: string;
      description: string;
      lock_version: number;
    }>(
      `SELECT id, name, description, lock_version
       FROM rule_sets
       WHERE worksite_id = $1 AND scope = 'common' AND is_active = TRUE
       ORDER BY created_at ASC LIMIT 1`,
      [user.worksiteId]
    );
    const ruleSet = rsRes.rows[0] ?? null;
    if (!ruleSet) {
      return NextResponse.json({ ruleSet: null, revisions: [] });
    }

    const revRes = await db.query(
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

    return NextResponse.json({
      ruleSet,
      revisions: revRes.rows,
    });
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

    const db = await getDb();
    const rsRes = await db.query<{ id: string; lock_version: number }>(
      `SELECT id, lock_version FROM rule_sets
       WHERE id = $1 AND worksite_id = $2 AND scope = 'common' LIMIT 1`,
      [parsed.ruleSetId, user.worksiteId]
    );
    const rs = rsRes.rows[0];
    if (!rs) {
      return NextResponse.json({ error: "共通ルールセットが見つかりません。" }, { status: 404 });
    }
    if (rs.lock_version !== parsed.lockVersion) {
      return NextResponse.json(
        {
          error:
            "他の管理者が共通ルールを更新しました。画面を再読み込みして最新リビジョンを確認してください。",
          code: "OPTIMISTIC_LOCK_CONFLICT",
        },
        { status: 409 }
      );
    }

    const maxRevRes = await db.query<{ max_rev: number }>(
      `SELECT COALESCE(MAX(revision_no), 0)::int AS max_rev FROM rule_revisions WHERE rule_set_id = $1`,
      [rs.id]
    );
    const nextRevNo = (maxRevRes.rows[0]?.max_rev ?? 0) + 1;

    const inserted = await db.query<{ id: string }>(
      `INSERT INTO rule_revisions (
         rule_set_id, revision_no, effective_from, effective_to,
         hard_constraints_json, soft_weights_json, notes, created_by_user_id
       ) VALUES ($1,$2,$3,$4,$5::jsonb,$6::jsonb,$7,$8)
       RETURNING id`,
      [
        rs.id,
        nextRevNo,
        parsed.effectiveFrom,
        parsed.effectiveTo,
        JSON.stringify(parsed.hardConstraints),
        JSON.stringify(parsed.softWeights),
        parsed.notes || `第${nextRevNo}版として保存`,
        user.id,
      ]
    );

    const upd = await db.query<{ lock_version: number }>(
      `UPDATE rule_sets SET lock_version = lock_version + 1, updated_at = NOW()
       WHERE id = $1 RETURNING lock_version`,
      [rs.id]
    );

    await writeAuditLog({
      organizationId: user.organizationId,
      actorUserId: user.id,
      action: "common_rules.create_revision",
      entityType: "rule_revision",
      entityId: inserted.rows[0].id,
      summary: `共通勤務ルールの第${nextRevNo}版（適用開始: ${parsed.effectiveFrom}）を作成しました`,
      after: parsed,
    });

    return NextResponse.json(
      {
        id: inserted.rows[0].id,
        revisionNo: nextRevNo,
        lockVersion: upd.rows[0].lock_version,
      },
      { status: 201 }
    );
  } catch (err) {
    return handleApiError(err);
  }
}
