import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getDb } from "@/lib/db/client";
import { requirePermission } from "@/lib/auth/session";
import { REQUEST_TYPES } from "@/lib/requests/constants";
import { writeAuditLog } from "@/lib/audit/logger";
import { handleApiError } from "@/lib/api/error";

export const dynamic = "force-dynamic";

const patchWindowSchema = z.object({
  title: z.string().trim().min(1).max(100).optional(),
  openAt: z.string().optional(),
  closeAt: z.string().optional(),
  targetStaffIds: z.array(z.string().uuid()).optional(),
  maxDayOffRequests: z.number().int().min(0).max(31).nullable().optional(),
  allowedRequestTypes: z.array(z.enum(REQUEST_TYPES)).optional(),
  allowPostDeadlineChangeRequest: z.boolean().optional(),
  unsubmittedPolicy: z.enum(["warn_and_allow", "block_generation"]).optional(),
  status: z.enum(["draft", "open", "closed"]).optional(),
});

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const user = await requirePermission("requests:approve");
    if (!user.worksiteId) {
      return NextResponse.json({ error: "拠点が未設定です。" }, { status: 400 });
    }
    const { id } = await context.params;
    const parsed = patchWindowSchema.parse(await req.json());
    const db = await getDb();

    const existingRes = await db.query<{
      id: string;
      title: string;
      open_at: string;
      close_at: string;
      target_staff_ids: string[];
      max_day_off_requests: number | null;
      allowed_request_types: string[];
      allow_post_deadline_change_request: boolean;
      unsubmitted_policy: string;
      status: string;
    }>(
      `SELECT id, title, open_at::text AS open_at, close_at::text AS close_at,
              target_staff_ids, max_day_off_requests, allowed_request_types,
              allow_post_deadline_change_request, unsubmitted_policy, status
       FROM request_windows
       WHERE id = $1 AND worksite_id = $2
       LIMIT 1`,
      [id, user.worksiteId]
    );
    const existing = existingRes.rows[0];
    if (!existing) {
      return NextResponse.json({ error: "対象の希望受付期間が見つかりません。" }, { status: 404 });
    }

    const nextOpen = parsed.openAt ? new Date(parsed.openAt).toISOString() : existing.open_at;
    const nextClose = parsed.closeAt ? new Date(parsed.closeAt).toISOString() : existing.close_at;
    if (Date.parse(nextClose) <= Date.parse(nextOpen)) {
      return NextResponse.json(
        { error: "締切日時は受付開始日時より後に設定してください。" },
        { status: 400 }
      );
    }

    await db.query(
      `UPDATE request_windows
       SET title = $1,
           open_at = $2::timestamptz,
           close_at = $3::timestamptz,
           target_staff_ids = $4::jsonb,
           max_day_off_requests = $5,
           allowed_request_types = $6::jsonb,
           allow_post_deadline_change_request = $7,
           unsubmitted_policy = $8,
           status = $9,
           updated_at = NOW()
       WHERE id = $10 AND worksite_id = $11`,
      [
        parsed.title ?? existing.title,
        nextOpen,
        nextClose,
        JSON.stringify(parsed.targetStaffIds ?? existing.target_staff_ids),
        parsed.maxDayOffRequests !== undefined
          ? parsed.maxDayOffRequests
          : existing.max_day_off_requests,
        JSON.stringify(parsed.allowedRequestTypes ?? existing.allowed_request_types),
        parsed.allowPostDeadlineChangeRequest ?? existing.allow_post_deadline_change_request,
        parsed.unsubmittedPolicy ?? existing.unsubmitted_policy,
        parsed.status ?? existing.status,
        id,
        user.worksiteId,
      ]
    );

    await writeAuditLog({
      organizationId: user.organizationId,
      actorUserId: user.id,
      action: "request_window.update",
      entityType: "request_window",
      entityId: id,
      summary: `希望受付期間「${parsed.title ?? existing.title}」を更新しました（状態: ${
        parsed.status ?? existing.status
      }）`,
      before: { status: existing.status, close_at: existing.close_at },
      after: parsed,
    });

    return NextResponse.json({ ok: true });
  } catch (err) {
    return handleApiError(err);
  }
}
