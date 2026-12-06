import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getDb } from "@/lib/db/client";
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
    const db = await getDb();

    const winRes = await db.query<{
      id: string;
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
    }>(
      `SELECT id, target_year, target_month, title,
              open_at::text AS open_at, close_at::text AS close_at,
              target_staff_ids, max_day_off_requests, allowed_request_types,
              allow_post_deadline_change_request, status
       FROM request_windows
       WHERE worksite_id = $1 AND status IN ('open', 'closed')
       ORDER BY target_year DESC, target_month DESC`,
      [user.worksiteId]
    );

    const eligibleWindows = winRes.rows.filter((w) => {
      const ids = Array.isArray(w.target_staff_ids) ? w.target_staff_ids : [];
      return ids.length === 0 || ids.includes(user.staffId!);
    });

    const requestedWinId = req.nextUrl.searchParams.get("windowId");
    const activeWindow =
      eligibleWindows.find((w) => w.id === requestedWinId) ?? eligibleWindows[0] ?? null;

    if (!activeWindow) {
      return NextResponse.json({
        windows: [],
        activeWindow: null,
        requests: [],
        staffLinked: true,
      });
    }

    const reqRes = await db.query(
      `SELECT
         ar.id, ar.request_window_id, ar.target_date::text AS target_date,
         ar.request_type, ar.start_minute, ar.end_minute, ar.priority_mode,
         ar.status, ar.reason, ar.is_post_deadline_change,
         ar.submitted_at::text AS submitted_at, ar.lock_version,
         (
           SELECT rd.decision_note
           FROM request_decisions rd
           WHERE rd.availability_request_id = ar.id
           ORDER BY rd.decided_at DESC LIMIT 1
         ) AS latest_decision_note
       FROM availability_requests ar
       WHERE ar.request_window_id = $1 AND ar.staff_id = $2
       ORDER BY ar.target_date ASC`,
      [activeWindow.id, user.staffId]
    );

    return NextResponse.json({
      windows: eligibleWindows,
      activeWindow,
      requests: reqRes.rows,
      staffLinked: true,
    });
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
    const db = await getDb();

    const winRes = await db.query<{
      id: string;
      target_year: number;
      target_month: number;
      open_at: string;
      close_at: string;
      target_staff_ids: string[];
      max_day_off_requests: number | null;
      allowed_request_types: RequestType[];
      allow_post_deadline_change_request: boolean;
      status: "draft" | "open" | "closed";
    }>(
      `SELECT id, target_year, target_month, open_at::text AS open_at, close_at::text AS close_at,
              target_staff_ids, max_day_off_requests, allowed_request_types,
              allow_post_deadline_change_request, status
       FROM request_windows
       WHERE id = $1 AND worksite_id = $2
       LIMIT 1`,
      [parsed.requestWindowId, user.worksiteId]
    );
    const win = winRes.rows[0];
    if (!win || win.status === "draft") {
      return NextResponse.json({ error: "対象の希望受付期間が見つかりません。" }, { status: 404 });
    }

    // 対象年月の日付範囲チェック
    const expectedPrefix = `${win.target_year}-${String(win.target_month).padStart(2, "0")}-`;
    if (!parsed.targetDate.startsWith(expectedPrefix)) {
      return NextResponse.json(
        { error: `対象月（${win.target_year}年${win.target_month}月）の日付を選択してください。` },
        { status: 400 }
      );
    }

    // 申請可能区分チェック
    const allowedTypes = Array.isArray(win.allowed_request_types)
      ? win.allowed_request_types
      : [];
    if (allowedTypes.length > 0 && !allowedTypes.includes(parsed.requestType)) {
      return NextResponse.json(
        { error: "この希望区分は現在の受付期間では申請対象外です。" },
        { status: 400 }
      );
    }

    const typeMeta = REQUEST_TYPE_MAP[parsed.requestType];
    if (typeMeta.requiresTimeWindow) {
      if (
        parsed.startMinute === null ||
        parsed.endMinute === null ||
        parsed.startMinute >= parsed.endMinute
      ) {
        return NextResponse.json(
          { error: "指定時間帯のみ勤務可能の場合は、正しい開始時刻・終了時刻を入力してください。" },
          { status: 400 }
        );
      }
    }

    const nowMs = Date.now();
    const isPastDeadline = win.status === "closed" || nowMs > Date.parse(win.close_at);
    if (isPastDeadline && !win.allow_post_deadline_change_request) {
      return NextResponse.json(
        { error: "締切を過ぎているため変更できません。管理者へ直接ご連絡ください。" },
        { status: 403 }
      );
    }

    // 既存レコード確認（同一受付期間・同一スタッフ・同一日）
    const existingRes = await db.query<{
      id: string;
      request_type: RequestType;
      status: string;
    }>(
      `SELECT id, request_type, status
       FROM availability_requests
       WHERE request_window_id = $1 AND staff_id = $2 AND target_date = $3
       LIMIT 1`,
      [win.id, user.staffId, parsed.targetDate]
    );
    const existing = existingRes.rows[0];

    // 希望休件数上限チェック
    if (win.max_day_off_requests !== null && typeMeta.countsTowardDayOffLimit) {
      const countRes = await db.query<{ count: string }>(
        `SELECT COUNT(*)::text AS count
         FROM availability_requests
         WHERE request_window_id = $1
           AND staff_id = $2
           AND target_date <> $3
           AND status <> 'rejected'
           AND request_type IN ('day_off', 'unavailable_all_day')`,
        [win.id, user.staffId, parsed.targetDate]
      );
      const otherCount = Number(countRes.rows[0]?.count ?? 0);
      if (otherCount + 1 > win.max_day_off_requests) {
        return NextResponse.json(
          {
            error: `希望休・勤務不可日の申請上限（月${win.max_day_off_requests}件）を超えています。`,
          },
          { status: 400 }
        );
      }
    }

    // 締切後の変更は管理者への変更依頼（submitted + is_post_deadline_change=true）として扱う
    const nextStatus = isPastDeadline
      ? "submitted"
      : parsed.saveMode === "submit"
        ? "submitted"
        : "draft";
    const isPostDeadlineChange = isPastDeadline;

    let savedId: string;
    if (existing) {
      await db.query(
        `UPDATE availability_requests
         SET request_type = $1,
             start_minute = $2,
             end_minute = $3,
             priority_mode = $4,
             status = $5,
             reason = $6,
             is_post_deadline_change = $7,
             submitted_by_user_id = $8,
             submitted_at = CASE WHEN $5 = 'submitted' THEN NOW() ELSE submitted_at END,
             lock_version = lock_version + 1,
             updated_at = NOW()
         WHERE id = $9`,
        [
          parsed.requestType,
          typeMeta.requiresTimeWindow ? parsed.startMinute : null,
          typeMeta.requiresTimeWindow ? parsed.endMinute : null,
          typeMeta.defaultPriorityMode,
          nextStatus,
          parsed.reason,
          isPostDeadlineChange,
          user.id,
          existing.id,
        ]
      );
      savedId = existing.id;
    } else {
      const ins = await db.query<{ id: string }>(
        `INSERT INTO availability_requests (
           request_window_id, staff_id, target_date, request_type,
           start_minute, end_minute, priority_mode, status, reason,
           is_post_deadline_change, submitted_by_user_id, submitted_at
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,CASE WHEN $8 = 'submitted' THEN NOW() ELSE NULL END)
         RETURNING id`,
        [
          win.id,
          user.staffId,
          parsed.targetDate,
          parsed.requestType,
          typeMeta.requiresTimeWindow ? parsed.startMinute : null,
          typeMeta.requiresTimeWindow ? parsed.endMinute : null,
          typeMeta.defaultPriorityMode,
          nextStatus,
          parsed.reason,
          isPostDeadlineChange,
          user.id,
        ]
      );
      savedId = ins.rows[0].id;
    }

    if (isPostDeadlineChange) {
      await writeAuditLog({
        organizationId: user.organizationId,
        actorUserId: user.id,
        action: "availability_request.post_deadline_change",
        entityType: "availability_request",
        entityId: savedId,
        summary: `${user.displayName} が締切後変更依頼を送信しました（${parsed.targetDate} / ${typeMeta.label}）`,
        after: { targetDate: parsed.targetDate, requestType: parsed.requestType },
      });
    }

    return NextResponse.json(
      {
        id: savedId,
        status: nextStatus,
        isPostDeadlineChange,
      },
      { status: existing ? 200 : 201 }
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

    const db = await getDb();
    const rowRes = await db.query<{
      id: string;
      status: string;
      win_status: string;
      close_at: string;
    }>(
      `SELECT ar.id, ar.status, rw.status AS win_status, rw.close_at::text AS close_at
       FROM availability_requests ar
       JOIN request_windows rw ON rw.id = ar.request_window_id
       WHERE ar.id = $1 AND ar.staff_id = $2
       LIMIT 1`,
      [id, user.staffId]
    );
    const row = rowRes.rows[0];
    if (!row) {
      return NextResponse.json({ error: "対象の希望が見つかりません。" }, { status: 404 });
    }

    const isPastDeadline = row.win_status === "closed" || Date.now() > Date.parse(row.close_at);
    if (isPastDeadline) {
      return NextResponse.json(
        { error: "締切後は希望を直接削除できません。管理者へ変更依頼を行ってください。" },
        { status: 403 }
      );
    }
    if (row.status === "approved" || row.status === "partially_approved") {
      return NextResponse.json(
        { error: "既に承認済みの希望は直接削除できません。管理者へご連絡ください。" },
        { status: 400 }
      );
    }

    await db.query(`DELETE FROM availability_requests WHERE id = $1 AND staff_id = $2`, [
      id,
      user.staffId,
    ]);
    return NextResponse.json({ ok: true });
  } catch (err) {
    return handleApiError(err);
  }
}
