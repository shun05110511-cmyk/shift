import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getStore } from "@/lib/db/store";
import { requirePermission } from "@/lib/auth/session";
import {
  REQUEST_TYPE_MAP,
  REQUEST_TYPES,
  type RequestType,
} from "@/lib/requests/constants";
import { writeAuditLog } from "@/lib/audit/logger";
import { handleApiError } from "@/lib/api/error";

export const dynamic = "force-dynamic";

const upsertMyRequestSchema = z.object({
  requestWindowId: z.string().uuid(),
  targetDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "対象日は YYYY-MM-DD 形式で指定してください。"),
  requestType: z.enum(REQUEST_TYPES),
  startMinute: z.number().int().min(0).max(1439).nullable().optional().default(null),
  endMinute: z.number().int().min(1).max(1440).nullable().optional().default(null),
  reason: z.string().trim().max(300).optional().default(""),
  saveMode: z.enum(["draft", "submit"]).default("draft"),
});

interface RequestWindowRecord {
  id: string;
  worksite_id: string;
  target_year: number;
  target_month: number;
  title: string;
  open_at: string;
  close_at: string;
  target_staff_ids: string[];
  max_day_off_requests: number | null;
  allowed_request_types: RequestType[];
  allow_post_deadline_change_request: boolean;
  status: "draft" | "open" | "closed";
}

interface AvailabilityRequestRecord {
  id: string;
  request_window_id: string;
  staff_id: string;
  target_date: string;
  request_type: RequestType;
  start_minute: number | null;
  end_minute: number | null;
  priority_mode: string;
  status: string;
  reason: string;
  is_post_deadline_change: boolean;
  submitted_at: string | null;
  lock_version: number;
}

interface RequestDecisionRecord {
  id: string;
  availability_request_id: string;
  decision_note: string;
  decided_at?: string;
  created_at?: string;
}

/**
 * スタッフ本人専用の希望一覧取得（他スタッフの希望・理由は一切返却しない）
 */
export async function GET(req: NextRequest) {
  try {
    const user = await requirePermission("requests:submit_own");
    if (!user.staffId || !user.worksiteId) {
      return NextResponse.json({
        windows: [],
        requests: [],
        staffLinked: false,
      });
    }
    const store = await getStore();
    const requestedWinId = req.nextUrl.searchParams.get("windowId");
    const myStaffId = user.staffId;

    const data = await store.read((r) => {
      const eligibleWindows = r
        .filter<RequestWindowRecord>(
          "request_windows",
          (w) =>
            w.worksite_id === user.worksiteId &&
            (w.status === "open" || w.status === "closed")
        )
        .sort(
          (a, b) =>
            Number(b.target_year) - Number(a.target_year) ||
            Number(b.target_month) - Number(a.target_month)
        )
        .filter((w) => {
          const ids = Array.isArray(w.target_staff_ids) ? w.target_staff_ids : [];
          return ids.length === 0 || ids.includes(myStaffId);
        })
        .map((w) => ({
          id: w.id,
          target_year: w.target_year,
          target_month: w.target_month,
          title: w.title,
          open_at: String(w.open_at),
          close_at: String(w.close_at),
          target_staff_ids: Array.isArray(w.target_staff_ids) ? w.target_staff_ids : [],
          max_day_off_requests: w.max_day_off_requests ?? null,
          allowed_request_types: Array.isArray(w.allowed_request_types)
            ? w.allowed_request_types
            : [],
          allow_post_deadline_change_request: Boolean(w.allow_post_deadline_change_request),
          status: w.status,
        }));

      const activeWindow =
        eligibleWindows.find((w) => w.id === requestedWinId) ?? eligibleWindows[0] ?? null;

      if (!activeWindow) {
        return {
          windows: [],
          activeWindow: null,
          requests: [],
          staffLinked: true,
        };
      }

      // 厳格な本人専用フィルタ（他スタッフの希望・理由は一切含めない）
      const ownRequests = r
        .filter<AvailabilityRequestRecord>(
          "availability_requests",
          (ar) => ar.request_window_id === activeWindow.id && ar.staff_id === myStaffId
        )
        .sort((a, b) => String(a.target_date).localeCompare(String(b.target_date)));

      const ownReqIds = new Set(ownRequests.map((ar) => ar.id));
      const latestNoteByReqId = new Map<string, string>();
      const ownDecisions = r
        .filter<RequestDecisionRecord>("request_decisions", (rd) =>
          ownReqIds.has(rd.availability_request_id)
        )
        .sort((a, b) =>
          String(b.decided_at ?? b.created_at ?? "").localeCompare(
            String(a.decided_at ?? a.created_at ?? "")
          )
        );
      for (const rd of ownDecisions) {
        if (!latestNoteByReqId.has(rd.availability_request_id)) {
          latestNoteByReqId.set(rd.availability_request_id, rd.decision_note ?? "");
        }
      }

      const requests = ownRequests.map((ar) => ({
        id: ar.id,
        request_window_id: ar.request_window_id,
        target_date: String(ar.target_date),
        request_type: ar.request_type,
        start_minute: ar.start_minute ?? null,
        end_minute: ar.end_minute ?? null,
        priority_mode: ar.priority_mode,
        status: ar.status,
        reason: ar.reason ?? "",
        is_post_deadline_change: Boolean(ar.is_post_deadline_change),
        submitted_at: ar.submitted_at ? String(ar.submitted_at) : null,
        lock_version: Number(ar.lock_version ?? 1),
        latest_decision_note: latestNoteByReqId.get(ar.id) ?? null,
      }));

      return {
        windows: eligibleWindows,
        activeWindow,
        requests,
        staffLinked: true,
      };
    });

    return NextResponse.json(data);
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    const user = await requirePermission("requests:submit_own");
    if (!user.staffId || !user.worksiteId) {
      return NextResponse.json(
        { error: "このアカウントはスタッフ情報に紐付けられていません。" },
        { status: 400 }
      );
    }

    const parsed = upsertMyRequestSchema.parse(await req.json());
    const typeMeta = REQUEST_TYPE_MAP[parsed.requestType];
    const myStaffId = user.staffId;
    const store = await getStore();

    const result = await store.mutate((tx) => {
      const win = tx.byId<RequestWindowRecord>("request_windows", parsed.requestWindowId);
      if (!win || win.worksite_id !== user.worksiteId || win.status === "draft") {
        return { error: "not_found" as const };
      }

      // 対象年月の日付範囲チェック
      const expectedPrefix = `${win.target_year}-${String(win.target_month).padStart(2, "0")}-`;
      if (!parsed.targetDate.startsWith(expectedPrefix)) {
        return {
          error: "bad_date" as const,
          targetYear: win.target_year,
          targetMonth: win.target_month,
        };
      }

      // 申請可能区分チェック
      const allowedTypes = Array.isArray(win.allowed_request_types)
        ? win.allowed_request_types
        : [];
      if (allowedTypes.length > 0 && !allowedTypes.includes(parsed.requestType)) {
        return { error: "disallowed_type" as const };
      }

      if (typeMeta.requiresTimeWindow) {
        if (
          parsed.startMinute === null ||
          parsed.endMinute === null ||
          parsed.startMinute >= parsed.endMinute
        ) {
          return { error: "bad_time" as const };
        }
      }

      const nowMs = Date.now();
      const isPastDeadline = win.status === "closed" || nowMs > Date.parse(String(win.close_at));
      if (isPastDeadline && !win.allow_post_deadline_change_request) {
        return { error: "past_deadline" as const };
      }

      // 既存レコード確認（同一受付期間・同一スタッフ・同一日）
      const existing = tx.find<AvailabilityRequestRecord>(
        "availability_requests",
        (ar) =>
          ar.request_window_id === win.id &&
          ar.staff_id === myStaffId &&
          String(ar.target_date) === parsed.targetDate
      );

      // 希望休件数上限チェック
      if (
        win.max_day_off_requests !== null &&
        win.max_day_off_requests !== undefined &&
        typeMeta.countsTowardDayOffLimit
      ) {
        const otherCount = tx.filter<AvailabilityRequestRecord>(
          "availability_requests",
          (ar) =>
            ar.request_window_id === win.id &&
            ar.staff_id === myStaffId &&
            String(ar.target_date) !== parsed.targetDate &&
            ar.status !== "rejected" &&
            (ar.request_type === "day_off" || ar.request_type === "unavailable_all_day")
        ).length;
        if (otherCount + 1 > win.max_day_off_requests) {
          return {
            error: "day_off_limit" as const,
            maxDayOffRequests: win.max_day_off_requests,
          };
        }
      }

      // 締切後の変更は管理者への変更依頼（submitted + is_post_deadline_change=true）として扱う
      const nextStatus = isPastDeadline
        ? "submitted"
        : parsed.saveMode === "submit"
          ? "submitted"
          : "draft";
      const isPostDeadlineChange = isPastDeadline;
      const nowIso = new Date().toISOString();

      let savedId: string;
      if (existing) {
        tx.update("availability_requests", existing.id, {
          request_type: parsed.requestType,
          start_minute: typeMeta.requiresTimeWindow ? parsed.startMinute : null,
          end_minute: typeMeta.requiresTimeWindow ? parsed.endMinute : null,
          priority_mode: typeMeta.defaultPriorityMode,
          status: nextStatus,
          reason: parsed.reason,
          is_post_deadline_change: isPostDeadlineChange,
          submitted_by_user_id: user.id,
          submitted_at: nextStatus === "submitted" ? nowIso : existing.submitted_at ?? null,
          lock_version: Number(existing.lock_version ?? 1) + 1,
        });
        savedId = existing.id;
      } else {
        const ins = tx.insert("availability_requests", {
          request_window_id: win.id,
          staff_id: myStaffId,
          target_date: parsed.targetDate,
          request_type: parsed.requestType,
          start_minute: typeMeta.requiresTimeWindow ? parsed.startMinute : null,
          end_minute: typeMeta.requiresTimeWindow ? parsed.endMinute : null,
          priority_mode: typeMeta.defaultPriorityMode,
          status: nextStatus,
          reason: parsed.reason,
          is_post_deadline_change: isPostDeadlineChange,
          is_proxy_input: false,
          submitted_by_user_id: user.id,
          submitted_at: nextStatus === "submitted" ? nowIso : null,
          lock_version: 1,
        });
        savedId = ins.id;
      }

      return {
        error: null,
        savedId,
        nextStatus,
        isPostDeadlineChange,
        existed: Boolean(existing),
      };
    });

    if (result.error === "not_found") {
      return NextResponse.json({ error: "対象の希望受付期間が見つかりません。" }, { status: 404 });
    }
    if (result.error === "bad_date") {
      return NextResponse.json(
        { error: `対象月（${result.targetYear}年${result.targetMonth}月）の日付を選択してください。` },
        { status: 400 }
      );
    }
    if (result.error === "disallowed_type") {
      return NextResponse.json(
        { error: "この希望区分は現在の受付期間では申請対象外です。" },
        { status: 400 }
      );
    }
    if (result.error === "bad_time") {
      return NextResponse.json(
        { error: "指定時間帯のみ勤務可能の場合は、正しい開始時刻・終了時刻を入力してください。" },
        { status: 400 }
      );
    }
    if (result.error === "past_deadline") {
      return NextResponse.json(
        { error: "締切を過ぎているため変更できません。管理者へ直接ご連絡ください。" },
        { status: 403 }
      );
    }
    if (result.error === "day_off_limit") {
      return NextResponse.json(
        {
          error: `希望休・勤務不可日の申請上限（月${result.maxDayOffRequests}件）を超えています。`,
        },
        { status: 400 }
      );
    }

    if (result.isPostDeadlineChange) {
      await writeAuditLog({
        organizationId: user.organizationId,
        actorUserId: user.id,
        action: "availability_request.post_deadline_change",
        entityType: "availability_request",
        entityId: result.savedId,
        summary: `${user.displayName} が締切後変更依頼を送信しました（${parsed.targetDate} / ${typeMeta.label}）`,
        after: { targetDate: parsed.targetDate, requestType: parsed.requestType },
      });
    }

    return NextResponse.json(
      {
        id: result.savedId,
        status: result.nextStatus,
        isPostDeadlineChange: result.isPostDeadlineChange,
      },
      { status: result.existed ? 200 : 201 }
    );
  } catch (err) {
    return handleApiError(err);
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const user = await requirePermission("requests:submit_own");
    if (!user.staffId) {
      return NextResponse.json({ error: "スタッフ未紐付けです。" }, { status: 400 });
    }
    const id = req.nextUrl.searchParams.get("id");
    if (!id) {
      return NextResponse.json({ error: "削除対象のIDが指定されていません。" }, { status: 400 });
    }

    const myStaffId = user.staffId;
    const store = await getStore();
    const result = await store.mutate((tx) => {
      const ar = tx.byId<AvailabilityRequestRecord>("availability_requests", id);
      if (!ar || ar.staff_id !== myStaffId) {
        return { error: "not_found" as const };
      }
      const win = tx.byId<RequestWindowRecord>("request_windows", ar.request_window_id);
      if (!win) {
        return { error: "not_found" as const };
      }

      const isPastDeadline = win.status === "closed" || Date.now() > Date.parse(String(win.close_at));
      if (isPastDeadline) {
        return { error: "past_deadline" as const };
      }
      if (ar.status === "approved" || ar.status === "partially_approved") {
        return { error: "already_approved" as const };
      }

      tx.deleteById("availability_requests", id);
      return { error: null };
    });

    if (result.error === "not_found") {
      return NextResponse.json({ error: "対象の希望が見つかりません。" }, { status: 404 });
    }
    if (result.error === "past_deadline") {
      return NextResponse.json(
        { error: "締切後は希望を直接削除できません。管理者へ変更依頼を行ってください。" },
        { status: 403 }
      );
    }
    if (result.error === "already_approved") {
      return NextResponse.json(
        { error: "既に承認済みの希望は直接削除できません。管理者へご連絡ください。" },
        { status: 400 }
      );
    }

    return NextResponse.json({ ok: true });
  } catch (err) {
    return handleApiError(err);
  }
}
