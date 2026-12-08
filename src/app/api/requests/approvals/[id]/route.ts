import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getStore } from "@/lib/db/store";
import { requirePermission } from "@/lib/auth/session";
import { REQUEST_TYPES, type RequestStatus } from "@/lib/requests/constants";
import { writeAuditLog } from "@/lib/audit/logger";
import { handleApiError } from "@/lib/api/error";

export const dynamic = "force-dynamic";

const decisionSchema = z.object({
  action: z.enum(["approve", "partial_approve", "return", "reject", "modify"]),
  priorityMode: z.enum(["hard_mandatory", "soft_preferred"]).optional(),
  requestType: z.enum(REQUEST_TYPES).optional(),
  startMinute: z.number().int().min(0).max(1439).nullable().optional(),
  endMinute: z.number().int().min(1).max(1440).nullable().optional(),
  decisionNote: z.string().trim().max(400).optional().default(""),
  lockVersion: z.number().int().min(1),
});

const ACTION_TO_STATUS: Record<
  Exclude<z.infer<typeof decisionSchema>["action"], "modify">,
  RequestStatus
> = {
  approve: "approved",
  partial_approve: "partially_approved",
  return: "returned",
  reject: "rejected",
};

interface AvailabilityRequestRecord {
  id: string;
  staff_id: string;
  target_date: string;
  request_type: string;
  start_minute: number | null;
  end_minute: number | null;
  priority_mode: string;
  status: RequestStatus;
  lock_version: number;
}

interface StaffRecord {
  id: string;
  organization_id: string;
  full_name: string;
}

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const user = await requirePermission("requests:approve");
    const { id } = await context.params;
    const parsed = decisionSchema.parse(await req.json());
    const store = await getStore();

    const result = await store.mutate((tx) => {
      const ar = tx.byId<AvailabilityRequestRecord>("availability_requests", id);
      const staff = ar ? tx.byId<StaffRecord>("staff", ar.staff_id) : undefined;
      if (!ar || !staff || staff.organization_id !== user.organizationId) {
        return { error: "not_found" as const };
      }

      if (Number(ar.lock_version ?? 1) !== parsed.lockVersion) {
        return { error: "optimistic_lock" as const };
      }

      const nextStatus: RequestStatus =
        parsed.action === "modify" ? ar.status : ACTION_TO_STATUS[parsed.action];
      const nextRequestType = parsed.requestType ?? ar.request_type;
      const nextPriority = parsed.priorityMode ?? ar.priority_mode;
      const nextStart =
        parsed.startMinute !== undefined ? parsed.startMinute : ar.start_minute ?? null;
      const nextEnd =
        parsed.endMinute !== undefined ? parsed.endMinute : ar.end_minute ?? null;

      const updated = tx.update<AvailabilityRequestRecord>(
        "availability_requests",
        id,
        {
          status: nextStatus,
          request_type: nextRequestType,
          priority_mode: nextPriority,
          start_minute: nextStart,
          end_minute: nextEnd,
        },
        parsed.lockVersion
      );
      if (!updated) {
        return { error: "concurrent_conflict" as const };
      }

      tx.insert("request_decisions", {
        availability_request_id: id,
        action: parsed.action,
        previous_status: ar.status,
        new_status: nextStatus,
        decided_by_user_id: user.id,
        decision_note: parsed.decisionNote,
        decided_at: new Date().toISOString(),
        override_payload_json: {
          requestType: nextRequestType,
          priorityMode: nextPriority,
          startMinute: nextStart,
          endMinute: nextEnd,
        },
      });

      return {
        error: null,
        existing: {
          staff_name: staff.full_name,
          target_date: String(ar.target_date),
          status: ar.status,
          priority_mode: ar.priority_mode,
        },
        nextStatus,
        nextPriority,
        lockVersion: Number(updated.lock_version),
      };
    });

    if (result.error === "not_found") {
      return NextResponse.json({ error: "対象の希望申請が見つかりません。" }, { status: 404 });
    }
    if (result.error === "optimistic_lock") {
      return NextResponse.json(
        {
          error: "他の管理者がこの希望申請を更新しました。画面を再読み込みしてください。",
          code: "OPTIMISTIC_LOCK_CONFLICT",
        },
        { status: 409 }
      );
    }
    if (result.error === "concurrent_conflict") {
      return NextResponse.json({ error: "同時編集が競合しました。" }, { status: 409 });
    }

    const { existing, nextStatus, nextPriority, lockVersion } = result;
    await writeAuditLog({
      organizationId: user.organizationId,
      actorUserId: user.id,
      action: `availability_request.${parsed.action}`,
      entityType: "availability_request",
      entityId: id,
      summary: `${existing.staff_name}（${existing.target_date}）の希望を「${parsed.action}（状態:${nextStatus} / 強制力:${nextPriority}）」処理しました`,
      before: { status: existing.status, priorityMode: existing.priority_mode },
      after: { status: nextStatus, priorityMode: nextPriority, note: parsed.decisionNote },
    });

    return NextResponse.json({
      ok: true,
      status: nextStatus,
      priorityMode: nextPriority,
      lockVersion,
    });
  } catch (err) {
    return handleApiError(err);
  }
}
