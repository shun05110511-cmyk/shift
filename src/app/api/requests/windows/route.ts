import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getStore } from "@/lib/db/store";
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
  unsubmitted_policy: "warn_and_allow" | "block_generation";
  status: "draft" | "open" | "closed";
}

interface StaffRecord {
  id: string;
  worksite_id: string;
  staff_code: string;
  full_name: string;
  display_name: string;
  department: string;
  employment_status: string;
  display_order: number;
}

interface AvailabilityRequestRecord {
  id: string;
  request_window_id: string;
  staff_id: string;
  target_date: string;
  request_type: RequestType;
  status: RequestStatus;
  is_post_deadline_change: boolean;
}

export async function GET(req: NextRequest) {
  try {
    const user = await requirePermission("requests:read_all");
    if (!user.worksiteId) {
      return NextResponse.json({ windows: [], staff: [], summary: null });
    }
    const store = await getStore();
    const requestedWindowId = req.nextUrl.searchParams.get("windowId");

    const data = await store.read((r) => {
      const windows = r
        .filter<RequestWindowRecord>(
          "request_windows",
          (w) => w.worksite_id === user.worksiteId
        )
        .sort(
          (a, b) =>
            Number(b.target_year) - Number(a.target_year) ||
            Number(b.target_month) - Number(a.target_month)
        )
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
          unsubmitted_policy: w.unsubmitted_policy,
          status: w.status,
        }));

      const allStaff = r.all<StaffRecord>("staff");
      const staffById = new Map(allStaff.map((s) => [s.id, s]));

      const activeStaff = allStaff
        .filter(
          (s) => s.worksite_id === user.worksiteId && s.employment_status === "active"
        )
        .sort(
          (a, b) =>
            Number(a.display_order ?? 0) - Number(b.display_order ?? 0) ||
            String(a.staff_code).localeCompare(String(b.staff_code))
        )
        .map((s) => ({
          id: s.id,
          staff_code: s.staff_code,
          full_name: s.full_name,
          display_name: s.display_name,
          department: s.department,
          employment_status: s.employment_status,
        }));

      const activeWindow =
        windows.find((w) => w.id === requestedWindowId) ?? windows[0] ?? null;

      let summary = null;
      if (activeWindow) {
        const targetIds = Array.isArray(activeWindow.target_staff_ids)
          ? activeWindow.target_staff_ids
          : [];
        const targetStaff =
          targetIds.length > 0
            ? activeStaff.filter((s) => targetIds.includes(s.id))
            : activeStaff;

        const reqRows = r
          .filter<AvailabilityRequestRecord>(
            "availability_requests",
            (ar) => ar.request_window_id === activeWindow.id && staffById.has(ar.staff_id)
          )
          .sort((a, b) => String(a.target_date).localeCompare(String(b.target_date)))
          .map((ar) => ({
            id: ar.id,
            staff_id: ar.staff_id,
            staff_name: staffById.get(ar.staff_id)!.full_name,
            target_date: String(ar.target_date),
            request_type: ar.request_type,
            status: ar.status,
            is_post_deadline_change: Boolean(ar.is_post_deadline_change),
          }));

        const reqsByStaff = new Map<string, typeof reqRows>();
        for (const item of reqRows) {
          const list = reqsByStaff.get(item.staff_id) ?? [];
          list.push(item);
          reqsByStaff.set(item.staff_id, list);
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
          reqRows,
          targetStaff.length
        );

        summary = {
          windowId: activeWindow.id,
          targetStaffCount: targetStaff.length,
          submittedStaffCount: staffStatuses.filter((s) => s.submissionState === "submitted").length,
          draftStaffCount: staffStatuses.filter((s) => s.submissionState === "draft").length,
          unsubmittedStaffCount: staffStatuses.filter((s) => s.submissionState === "unsubmitted").length,
          pendingApprovalCount: reqRows.filter((item) => item.status === "submitted").length,
          postDeadlineChangeCount: reqRows.filter((item) => item.is_post_deadline_change).length,
          staffStatuses,
          dailyConcentration,
          concentratedDays: dailyConcentration.filter((d) => d.isConcentrated),
        };
      }

      return {
        windows,
        staff: activeStaff,
        summary,
      };
    });

    return NextResponse.json(data);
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

    const store = await getStore();
    const result = await store.mutate((tx) => {
      const dup = tx.find<RequestWindowRecord>(
        "request_windows",
        (w) =>
          w.worksite_id === user.worksiteId &&
          Number(w.target_year) === parsed.targetYear &&
          Number(w.target_month) === parsed.targetMonth
      );
      if (dup) {
        return { duplicate: true as const };
      }

      const inserted = tx.insert("request_windows", {
        worksite_id: user.worksiteId,
        target_year: parsed.targetYear,
        target_month: parsed.targetMonth,
        title: parsed.title,
        open_at: new Date(openMs).toISOString(),
        close_at: new Date(closeMs).toISOString(),
        target_staff_ids: parsed.targetStaffIds,
        max_day_off_requests: parsed.maxDayOffRequests,
        allowed_request_types:
          parsed.allowedRequestTypes.length > 0
            ? parsed.allowedRequestTypes
            : [...REQUEST_TYPES],
        allow_post_deadline_change_request: parsed.allowPostDeadlineChangeRequest,
        unsubmitted_policy: parsed.unsubmittedPolicy,
        status: parsed.status,
        created_by_user_id: user.id,
        lock_version: 1,
      });

      return { duplicate: false as const, id: inserted.id };
    });

    if (result.duplicate) {
      return NextResponse.json(
        {
          error: `${parsed.targetYear}年${parsed.targetMonth}月の希望受付期間は既に作成されています。`,
        },
        { status: 409 }
      );
    }

    await writeAuditLog({
      organizationId: user.organizationId,
      actorUserId: user.id,
      action: "request_window.create",
      entityType: "request_window",
      entityId: result.id,
      summary: `希望受付期間「${parsed.title}（${parsed.targetYear}年${parsed.targetMonth}月）」を作成しました`,
      after: parsed,
    });

    return NextResponse.json({ id: result.id }, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}
