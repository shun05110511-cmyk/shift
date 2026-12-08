import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getStore } from "@/lib/db/store";
import { requirePermission } from "@/lib/auth/session";
import { writeAuditLog } from "@/lib/audit/logger";
import { handleApiError } from "@/lib/api/error";

export const dynamic = "force-dynamic";

const submitSchema = z.object({
  requestWindowId: z.string().uuid(),
});

interface RequestWindowRecord {
  id: string;
  worksite_id: string;
  title: string;
  status: string;
  close_at: string;
  allow_post_deadline_change_request: boolean;
}

interface AvailabilityRequestRecord {
  id: string;
  request_window_id: string;
  staff_id: string;
  status: string;
  is_post_deadline_change: boolean;
  lock_version: number;
}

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
    const myStaffId = user.staffId;
    const store = await getStore();

    const result = await store.mutate((tx) => {
      const win = tx.byId<RequestWindowRecord>("request_windows", parsed.requestWindowId);
      if (!win || win.worksite_id !== user.worksiteId || win.status === "draft") {
        return { error: "not_found" as const };
      }

      const isPastDeadline = win.status === "closed" || Date.now() > Date.parse(String(win.close_at));
      if (isPastDeadline && !win.allow_post_deadline_change_request) {
        return { error: "past_deadline" as const };
      }

      const targets = tx.filter<AvailabilityRequestRecord>(
        "availability_requests",
        (ar) =>
          ar.request_window_id === win.id &&
          ar.staff_id === myStaffId &&
          (ar.status === "draft" || ar.status === "returned")
      );

      const nowIso = new Date().toISOString();
      for (const ar of targets) {
        tx.update("availability_requests", ar.id, {
          status: "submitted",
          is_post_deadline_change: isPastDeadline ? true : Boolean(ar.is_post_deadline_change),
          submitted_by_user_id: user.id,
          submitted_at: nowIso,
          lock_version: Number(ar.lock_version ?? 1) + 1,
        });
      }

      return {
        error: null,
        winId: win.id,
        winTitle: win.title,
        submittedCount: targets.length,
        isPastDeadline,
      };
    });

    if (result.error === "not_found") {
      return NextResponse.json({ error: "対象の受付期間が見つかりません。" }, { status: 404 });
    }
    if (result.error === "past_deadline") {
      return NextResponse.json(
        { error: "締切を過ぎているため提出できません。" },
        { status: 403 }
      );
    }

    await writeAuditLog({
      organizationId: user.organizationId,
      actorUserId: user.id,
      action: "availability_request.batch_submit",
      entityType: "request_window",
      entityId: result.winId,
      summary: `${user.displayName} が「${result.winTitle}」の希望 ${result.submittedCount} 件を提出しました`,
    });

    return NextResponse.json({
      submittedCount: result.submittedCount,
      isPostDeadlineChange: result.isPastDeadline,
    });
  } catch (err) {
    return handleApiError(err);
  }
}
