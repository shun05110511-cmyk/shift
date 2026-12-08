import { NextRequest, NextResponse } from "next/server";
import { getStore } from "@/lib/db/store";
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
    const store = await getStore();
    const before = await store.mutate((tx) => {
      const existing = tx.byId("calendar_exceptions", id);
      if (!existing || existing.worksite_id !== user.worksiteId) {
        return null;
      }
      const prev = {
        id: existing.id,
        target_date: String(existing.target_date),
        name: existing.name,
      };
      tx.deleteById("calendar_exceptions", id);
      return prev;
    });
    if (!before) {
      return NextResponse.json({ error: "対象の例外設定が見つかりません。" }, { status: 404 });
    }

    await writeAuditLog({
      organizationId: user.organizationId,
      actorUserId: user.id,
      action: "calendar_exception.delete",
      entityType: "calendar_exception",
      entityId: id,
      summary: `カレンダー例外を削除しました`,
      before,
    });

    return NextResponse.json({ ok: true });
  } catch (err) {
    return handleApiError(err);
  }
}
