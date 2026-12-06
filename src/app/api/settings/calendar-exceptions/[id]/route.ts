import { NextRequest, NextResponse } from "next/server";
import { getDb } from "@/lib/db/client";
import { requirePermission } from "@/lib/auth/session";
import { writeAuditLog } from "@/lib/audit/logger";
import { handleApiError } from "@/lib/api/error";

export const dynamic = "force-dynamic";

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
      `DELETE FROM calendar_exceptions WHERE id = $1 AND worksite_id = $2 RETURNING id, target_date::text AS target_date, name`,
      [id, user.worksiteId]
    );
    if (del.rows.length === 0) {
      return NextResponse.json({ error: "対象の例外設定が見つかりません。" }, { status: 404 });
    }

    await writeAuditLog({
      organizationId: user.organizationId,
      actorUserId: user.id,
      action: "calendar_exception.delete",
      entityType: "calendar_exception",
      entityId: id,
      summary: `カレンダー例外を削除しました`,
      before: del.rows[0],
    });

    return NextResponse.json({ ok: true });
  } catch (err) {
    return handleApiError(err);
  }
}
