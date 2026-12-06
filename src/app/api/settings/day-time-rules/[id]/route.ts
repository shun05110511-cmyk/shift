import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getDb } from "@/lib/db/client";
import { requirePermission } from "@/lib/auth/session";
import { writeAuditLog } from "@/lib/audit/logger";
import { handleApiError } from "@/lib/api/error";

export const dynamic = "force-dynamic";

const patchRequirementSchema = z.object({
  minHeadcount: z.number().int().min(0).max(200),
  recommendedHeadcount: z.number().int().min(0).max(200),
  requiredSkillId: z.string().uuid().nullable().optional().default(null),
  requiredSkillCount: z.number().int().min(0).max(100).default(0),
  isHard: z.boolean(),
  isActive: z.boolean(),
});

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const user = await requirePermission("rules:write");
    if (!user.worksiteId) {
      return NextResponse.json({ error: "拠点が未設定です。" }, { status: 400 });
    }
    const { id } = await context.params;
    const parsed = patchRequirementSchema.parse(await req.json());
    if (parsed.recommendedHeadcount < parsed.minHeadcount) {
      return NextResponse.json(
        { error: "推奨人数は最低人数以上の値にしてください。" },
        { status: 400 }
      );
    }

    const db = await getDb();
    const res = await db.query(
      `UPDATE staffing_requirements
       SET min_headcount = $1,
           recommended_headcount = $2,
           required_skill_id = $3,
           required_skill_count = $4,
           is_hard = $5,
           is_active = $6,
           updated_at = NOW()
       WHERE id = $7 AND worksite_id = $8
       RETURNING id`,
      [
        parsed.minHeadcount,
        parsed.recommendedHeadcount,
        parsed.requiredSkillId,
        parsed.requiredSkillId ? parsed.requiredSkillCount : 0,
        parsed.isHard,
        parsed.isActive,
        id,
        user.worksiteId,
      ]
    );
    if (res.rows.length === 0) {
      return NextResponse.json({ error: "対象ルールが見つかりません。" }, { status: 404 });
    }

    await writeAuditLog({
      organizationId: user.organizationId,
      actorUserId: user.id,
      action: "staffing_requirement.update",
      entityType: "staffing_requirement",
      entityId: id,
      summary: `必要人数ルールを更新しました（最低${parsed.minHeadcount}名／推奨${parsed.recommendedHeadcount}名）`,
      after: parsed,
    });

    return NextResponse.json({ ok: true });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function DELETE(
  _req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const user = await requirePermission("rules:write");
    if (!user.worksiteId) {
      return NextResponse.json({ error: "拠点が未設定です。" }, { status: 400 });
    }
    const { id } = await context.params;
    const db = await getDb();
    const del = await db.query(
      `DELETE FROM staffing_requirements WHERE id = $1 AND worksite_id = $2 RETURNING id`,
      [id, user.worksiteId]
    );
    if (del.rows.length === 0) {
      return NextResponse.json({ error: "対象ルールが見つかりません。" }, { status: 404 });
    }

    await writeAuditLog({
      organizationId: user.organizationId,
      actorUserId: user.id,
      action: "staffing_requirement.delete",
      entityType: "staffing_requirement",
      entityId: id,
      summary: `必要人数ルールを削除しました`,
    });

    return NextResponse.json({ ok: true });
  } catch (err) {
    return handleApiError(err);
  }
}
