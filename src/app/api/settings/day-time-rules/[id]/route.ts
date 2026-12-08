import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getStore } from "@/lib/db/store";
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

    const store = await getStore();
    const updated = await store.mutate((tx) => {
      const existing = tx.byId("staffing_requirements", id);
      if (!existing || existing.worksite_id !== user.worksiteId) {
        return false;
      }
      tx.update("staffing_requirements", id, {
        min_headcount: parsed.minHeadcount,
        recommended_headcount: parsed.recommendedHeadcount,
        required_skill_id: parsed.requiredSkillId,
        required_skill_count: parsed.requiredSkillId ? parsed.requiredSkillCount : 0,
        is_hard: parsed.isHard,
        is_active: parsed.isActive,
      });
      return true;
    });
    if (!updated) {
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
    const store = await getStore();
    const deleted = await store.mutate((tx) => {
      const existing = tx.byId("staffing_requirements", id);
      if (!existing || existing.worksite_id !== user.worksiteId) {
        return false;
      }
      return tx.deleteById("staffing_requirements", id);
    });
    if (!deleted) {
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
