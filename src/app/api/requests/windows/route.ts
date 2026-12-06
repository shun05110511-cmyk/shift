import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getDb } from "@/lib/db/client";
import { requirePermission } from "@/lib/auth/session";
import {
  computeDailyConcentration,
  REQUEST_TYPES,
  type RequestStatus,
  type RequestType,
} from "@/lib/requests/constants";
import { writeAuditLog } from "@/lib/audit/logger";
import { handleApiError } from "@/lib/api/error";

export const dynamic = "force-dynamic";

const createWindowSchema = z.object({
  targetYear: z.number().int().min(2020).max(2100),
  targetMonth: z.number().int().min(1).max(12),
  title: z.string().trim().min(1, "受付タイトルを入力してください。").max(100),
  openAt: z.string().min(1, "受付開始日時を入力してください。"),
  closeAt: z.string().min(1, "受付締切日時を入力してください。"),
  targetStaffIds: z.array(z.string().uuid()).optional().default([]),
  maxDayOffRequests: z.number().int().min(0).max(31).nullable().optional().default(null),
  allowedRequestTypes: z.array(z.enum(REQUEST_TYPES)).optional().default([...REQUEST_TYPES]),
  allowPostDeadlineChangeRequest: z.boolean().default(true),
  unsubmittedPolicy: z.enum(["warn_and_allow", "block_generation"]).default("warn_and_allow"),
  status: z.enum(["draft", "open", "closed"]).default("open"),
});

export async function GET(req: NextRequest) {
  try {
    const user = await requirePermission("requests:read_all");
    if (!user.worksiteId) {
      return NextResponse.json({ windows: [], staff: [], summary: null });
    }
    const db = await getDb();

    const [winRes, staffRes] = await Promise.all([
      db.query<{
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
        unsubmitted_policy: "warn_and_allow" | "block_generation";
        status: "draft" | "open" | "closed";
      }>(
        `SELECT
           id, target_year, target_month, title,
           open_at::text AS open_at, close_at::text AS close_at,
           target_staff_ids, max_day_off_requests, allowed_request_types,
           allow_post_deadline_change_request, unsubmitted_policy, status
         FROM request_windows
         WHERE worksite_id = $1
         ORDER BY target_year DESC, target_month DESC`,
        [user.worksiteId]
      ),
      db.query<{
        id: string;
        staff_code: string;
        full_name: string;
        display_name: string;
        department: string;
        employment_status: string;
      }>(
        `SELECT id, staff_code, full_name, display_name, department, employment_status
         FROM staff
         WHERE worksite_id = $1 AND employment_status = 'active'
         ORDER BY display_order ASC, staff_code ASC`,
        [user.worksiteId]
      ),
    ]);

    const requestedWindowId = req.nextUrl.searchParams.get("windowId");
    const activeWindow =
      winRes.rows.find((w) => w.id === requestedWindowId) ?? winRes.rows[0] ?? null;

    let summary = null;
    if (activeWindow) {
      const targetIds = Array.isArray(activeWindow.target_staff_ids)
        ? activeWindow.target_staff_ids
        : [];
      const targetStaff =
        targetIds.length > 0
          ? staffRes.rows.filter((s) => targetIds.includes(s.id))
          : staffRes.rows;

      const reqRes = await db.query<{
        id: string;
        staff_id: string;
        staff_name: string;
        target_date: string;
        request_type: RequestType;
        status: RequestStatus;
        is_post_deadline_change: boolean;
      }>(
        `SELECT
           ar.id, ar.staff_id, s.full_name AS staff_name,
           ar.target_date::text AS target_date, ar.request_type, ar.status,
           ar.is_post_deadline_change
         FROM availability_requests ar
         JOIN staff s ON s.id = ar.staff_id
         WHERE ar.request_window_id = $1
         ORDER BY ar.target_date ASC`,
        [activeWindow.id]
      );

      const reqsByStaff = new Map<string, typeof reqRes.rows>();
      for (const r of reqRes.rows) {
        const list = reqsByStaff.get(r.staff_id) ?? [];
        list.push(r);
        reqsByStaff.set(r.staff_id, list);
      }

      const staffStatuses = targetStaff.map((st) => {
        const items = reqsByStaff.get(st.id) ?? [];
        const hasSubmittedOrDecided = items.some((i) => i.status !== "draft");
        const hasDraft = items.some((i) => i.status === "draft");
        const pendingCount = items.filter((i) => i.status === "submitted").length;
        const approvedCount = items.filter(
          (i) => i.status === "approved" || i.status === "partially_approved"
        ).length;
        const submissionState: "submitted" | "draft" | "unsubmitted" =
          hasSubmittedOrDecided ? "submitted" : hasDraft ? "draft" : "unsubmitted";
        return {
          staffId: st.id,
          staffCode: st.staff_code,
          fullName: st.full_name,
          department: st.department,
          submissionState,
          totalRequests: items.length,
          pendingCount,
          approvedCount,
        };
      });

      const dailyConcentration = computeDailyConcentration(
        reqRes.rows,
        targetStaff.length
      );

      summary = {
        windowId: activeWindow.id,
        targetStaffCount: targetStaff.length,
        submittedStaffCount: staffStatuses.filter((s) => s.submissionState === "submitted").length,
        draftStaffCount: staffStatuses.filter((s) => s.submissionState === "draft").length,
        unsubmittedStaffCount: staffStatuses.filter((s) => s.submissionState === "unsubmitted").length,
        pendingApprovalCount: reqRes.rows.filter((r) => r.status === "submitted").length,
        postDeadlineChangeCount: reqRes.rows.filter((r) => r.is_post_deadline_change).length,
        staffStatuses,
        dailyConcentration,
        concentratedDays: dailyConcentration.filter((d) => d.isConcentrated),
      };
    }

    return NextResponse.json({
      windows: winRes.rows,
      staff: staffRes.rows,
      summary,
    });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    const user = await requirePermission("requests:approve");
    if (!user.worksiteId) {
      return NextResponse.json({ error: "拠点が未設定です。" }, { status: 400 });
    }
    const parsed = createWindowSchema.parse(await req.json());
    const openMs = Date.parse(parsed.openAt);
    const closeMs = Date.parse(parsed.closeAt);
    if (Number.isNaN(openMs) || Number.isNaN(closeMs) || closeMs <= openMs) {
      return NextResponse.json(
        { error: "締切日時は受付開始日時より後に設定してください。" },
        { status: 400 }
      );
    }

    const db = await getDb();
    const dup = await db.query(
      `SELECT id FROM request_windows WHERE worksite_id = $1 AND target_year = $2 AND target_month = $3 LIMIT 1`,
      [user.worksiteId, parsed.targetYear, parsed.targetMonth]
    );
    if (dup.rows.length > 0) {
      return NextResponse.json(
        {
          error: `${parsed.targetYear}年${parsed.targetMonth}月の希望受付期間は既に作成されています。`,
        },
        { status: 409 }
      );
    }

    const inserted = await db.query<{ id: string }>(
      `INSERT INTO request_windows (
         worksite_id, target_year, target_month, title, open_at, close_at,
         target_staff_ids, max_day_off_requests, allowed_request_types,
         allow_post_deadline_change_request, unsubmitted_policy, status, created_by_user_id
       ) VALUES ($1,$2,$3,$4,$5::timestamptz,$6::timestamptz,$7::jsonb,$8,$9::jsonb,$10,$11,$12,$13)
       RETURNING id`,
      [
        user.worksiteId,
        parsed.targetYear,
        parsed.targetMonth,
        parsed.title,
        new Date(openMs).toISOString(),
        new Date(closeMs).toISOString(),
        JSON.stringify(parsed.targetStaffIds),
        parsed.maxDayOffRequests,
        JSON.stringify(
          parsed.allowedRequestTypes.length > 0
            ? parsed.allowedRequestTypes
            : [...REQUEST_TYPES]
        ),
        parsed.allowPostDeadlineChangeRequest,
        parsed.unsubmittedPolicy,
        parsed.status,
        user.id,
      ]
    );

    await writeAuditLog({
      organizationId: user.organizationId,
      actorUserId: user.id,
      action: "request_window.create",
      entityType: "request_window",
      entityId: inserted.rows[0].id,
      summary: `希望受付期間「${parsed.title}（${parsed.targetYear}年${parsed.targetMonth}月）」を作成しました`,
      after: parsed,
    });

    return NextResponse.json({ id: inserted.rows[0].id }, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}
