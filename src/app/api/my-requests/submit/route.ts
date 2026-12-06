import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getDb } from "@/lib/db/client";
import { requirePermission } from "@/lib/auth/session";
import { writeAuditLog } from "@/lib/audit/logger";
import { handleApiError } from "@/lib/api/error";

export const dynamic = "force-dynamic";

const submitSchema = z.object({
  requestWindowId: z.string().uuid(),
});

/**
 * 下書き保存・差戻し中の自分の希望をまとめて「提出済み」にする
 */
export async function POST(req: NextRequest) {
  try {
    const user = await requirePermission("requests:submit_own");
    if (!user.staffId || !user.worksiteId) {
      return NextResponse.json({ error: "スタッフ情報が紐付けられていません。" }, { status: 400 });
    }
    const parsed = submitSchema.parse(await req.json());
    const db = await getDb();

    const winRes = await db.query<{
      id: string;
      title: string;
      status: string;
      close_at: string;
      allow_post_deadline_change_request: boolean;
    }>(
      `SELECT id, title, status, close_at::text AS close_at, allow_post_deadline_change_request
       FROM request_windows WHERE id = $1 AND worksite_id = $2 LIMIT 1`,
      [parsed.requestWindowId, user.worksiteId]
    );
    const win = winRes.rows[0];
    if (!win || win.status === "draft") {
      return NextResponse.json({ error: "対象の受付期間が見つかりません。" }, { status: 404 });
    }

    const isPastDeadline = win.status === "closed" || Date.now() > Date.parse(win.close_at);
    if (isPastDeadline && !win.allow_post_deadline_change_request) {
      return NextResponse.json(
        { error: "締切を過ぎているため提出できません。" },
        { status: 403 }
      );
    }

    const updated = await db.query<{ id: string }>(
      `UPDATE availability_requests
       SET status = 'submitted',
           is_post_deadline_change = CASE WHEN $3 THEN TRUE ELSE is_post_deadline_change END,
           submitted_by_user_id = $4,
           submitted_at = NOW(),
           lock_version = lock_version + 1,
           updated_at = NOW()
       WHERE request_window_id = $1
         AND staff_id = $2
         AND status IN ('draft', 'returned')
       RETURNING id`,
      [win.id, user.staffId, isPastDeadline, user.id]
    );

    await writeAuditLog({
      organizationId: user.organizationId,
      actorUserId: user.id,
      action: "availability_request.batch_submit",
      entityType: "request_window",
      entityId: win.id,
      summary: `${user.displayName} が「${win.title}」の希望 ${updated.rows.length} 件を提出しました`,
    });

    return NextResponse.json({
      submittedCount: updated.rows.length,
      isPostDeadlineChange: isPastDeadline,
    });
  } catch (err) {
    return handleApiError(err);
  }
}
