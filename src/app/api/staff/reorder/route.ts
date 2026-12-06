import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getDb } from "@/lib/db/client";
import { requirePermission } from "@/lib/auth/session";
import { writeAuditLog } from "@/lib/audit/logger";
import { handleApiError } from "@/lib/api/error";

export const dynamic = "force-dynamic";

const reorderSchema = z.object({
  orders: z
    .array(
      z.object({
        id: z.string().uuid(),
        displayOrder: z.number().int().min(1).max(9999),
      })
    )
    .min(1),
});

export async function PATCH(req: NextRequest) {
  try {
    const user = await requirePermission("staff:write");
    const parsed = reorderSchema.parse(await req.json());
    const db = await getDb();

    for (const item of parsed.orders) {
      await db.query(
        `UPDATE staff
         SET display_order = $1, updated_at = NOW()
         WHERE id = $2 AND organization_id = $3`,
        [item.displayOrder, item.id, user.organizationId]
      );
    }

    await writeAuditLog({
      organizationId: user.organizationId,
      actorUserId: user.id,
      action: "staff.reorder",
      entityType: "staff",
      summary: `スタッフ表示順を更新しました（${parsed.orders.length}名）`,
      after: parsed.orders,
    });

    return NextResponse.json({ ok: true });
  } catch (err) {
    return handleApiError(err);
  }
}
