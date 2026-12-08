import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getStore } from "@/lib/db/store";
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

interface RequestWindowRecord {
  id: string;
  worksite_id: string;
  title: string;
  open_at: string;
  close_at: string;
  target_staff_ids: string[];
  max_day_off_requests: number | null;
  allowed_request_types: string[];
  allow_post_deadline_change_request: boolean;
  unsubmitted_policy: string;
  status: string;
}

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
    const store = await getStore();

    const result = await store.mutate((tx) => {
      const existing = tx.byId<RequestWindowRecord>("request_windows", id);
      if (!existing || existing.worksite_id !== user.worksiteId) {
        return { error: "not_found" as const };
      }

      const nextOpen = parsed.openAt ? new Date(parsed.openAt).toISOString() : String(existing.open_at);
      const nextClose = parsed.closeAt ? new Date(parsed.closeAt).toISOString() : String(existing.close_at);
      if (
        Number.isNaN(Date.parse(nextOpen)) ||
        Number.isNaN(Date.parse(nextClose)) ||
        Date.parse(nextClose) <= Date.parse(nextOpen)
      ) {
        return { error: "invalid_dates" as const };
      }

      tx.update("request_windows", id, {
        title: parsed.title ?? existing.title,
        open_at: nextOpen,
        close_at: nextClose,
        target_staff_ids: parsed.targetStaffIds ?? existing.target_staff_ids,
        max_day_off_requests:
          parsed.maxDayOffRequests !== undefined
            ? parsed.maxDayOffRequests
            : existing.max_day_off_requests,
        allowed_request_types: parsed.allowedRequestTypes ?? existing.allowed_request_types,
        allow_post_deadline_change_request:
          parsed.allowPostDeadlineChangeRequest ?? existing.allow_post_deadline_change_request,
        unsubmitted_policy: parsed.unsubmittedPolicy ?? existing.unsubmitted_policy,
        status: parsed.status ?? existing.status,
      });

      return { error: null, existing };
    });

    if (result.error === "not_found") {
      return NextResponse.json({ error: "対象の希望受付期間が見つかりません。" }, { status: 404 });
    }
    if (result.error === "invalid_dates") {
      return NextResponse.json(
        { error: "締切日時は受付開始日時より後に設定してください。" },
        { status: 400 }
      );
    }

    const { existing } = result;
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
