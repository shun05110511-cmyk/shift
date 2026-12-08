import { NextRequest, NextResponse } from "next/server";
import { getStore } from "@/lib/db/store";
import { requirePermission } from "@/lib/auth/session";
import {
  computeDailyConcentration,
  detectRequestConditionConflicts,
  type PriorityMode,
  type RequestStatus,
  type RequestType,
} from "@/lib/requests/constants";
import { handleApiError } from "@/lib/api/error";

export const dynamic = "force-dynamic";

interface RequestWindowRecord {
  id: string;
  worksite_id: string;
  target_year: number;
  target_month: number;
  title: string;
  status: string;
  close_at: string;
}

interface StaffRecord {
  id: string;
  worksite_id: string;
  staff_code: string;
  full_name: string;
  display_name: string;
  employment_status: string;
  display_order: number;
}

interface AvailabilityRequestRecord {
  id: string;
  request_window_id: string;
  staff_id: string;
  target_date: string;
  request_type: RequestType;
  start_minute: number | null;
  end_minute: number | null;
  priority_mode: PriorityMode;
  status: RequestStatus;
  reason: string;
  is_post_deadline_change: boolean;
  submitted_at: string | null;
  lock_version: number;
}

interface RequestDecisionRecord {
  id: string;
  availability_request_id: string;
  action: string;
  new_status: string;
  decision_note: string;
  decided_by_user_id: string;
  decided_at?: string;
  created_at?: string;
}

interface AppUserRecord {
  id: string;
  display_name: string;
}

interface StaffContractRuleRecord {
  staff_id: string;
  effective_from: string;
  effective_to: string | null;
  workable_weekdays: number[];
  fixed_holidays_json: number[];
  workable_time_windows_json: Record<string, { mode: string }>;
}

function getStatusRank(status: string): number {
  switch (status) {
    case "submitted":
      return 1;
    case "returned":
      return 2;
    case "draft":
      return 3;
    case "partially_approved":
      return 4;
    case "approved":
      return 5;
    default:
      return 6;
  }
}

export async function GET(req: NextRequest) {
  try {
    const user = await requirePermission("requests:read_all");
    if (!user.worksiteId) {
      return NextResponse.json({ windows: [], requests: [], staff: [], concentratedDays: [] });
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
          status: w.status,
          close_at: String(w.close_at),
        }));

      const allStaff = r.all<StaffRecord>("staff");
      const staffById = new Map(allStaff.map((s) => [s.id, s]));

      const worksiteStaffRecords = allStaff
        .filter((s) => s.worksite_id === user.worksiteId)
        .sort(
          (a, b) =>
            Number(a.display_order ?? 0) - Number(b.display_order ?? 0) ||
            String(a.staff_code).localeCompare(String(b.staff_code))
        );

      const staff = worksiteStaffRecords.map((s) => ({
        id: s.id,
        staff_code: s.staff_code,
        full_name: s.full_name,
        display_name: s.display_name,
        employment_status: s.employment_status,
      }));

      const windowId = requestedWindowId || windows[0]?.id;
      if (!windowId) {
        return {
          windows: [],
          activeWindowId: null,
          requests: [],
          staff,
          concentratedDays: [],
        };
      }

      const usersById = new Map(
        r.all<AppUserRecord>("app_users").map((u) => [u.id, u])
      );

      const decisionsByReqId = new Map<
        string,
        {
          id: string;
          action: string;
          new_status: string;
          decision_note: string;
          decided_at: string;
          decided_by_name: string;
        }[]
      >();
      const allDecisions = r.all<RequestDecisionRecord>("request_decisions");
      allDecisions.sort((a, b) =>
        String(b.decided_at ?? b.created_at ?? "").localeCompare(
          String(a.decided_at ?? a.created_at ?? "")
        )
      );
      for (const rd of allDecisions) {
        const decider = usersById.get(rd.decided_by_user_id);
        if (!decider) continue;
        const list = decisionsByReqId.get(rd.availability_request_id) ?? [];
        list.push({
          id: rd.id,
          action: rd.action,
          new_status: rd.new_status,
          decision_note: rd.decision_note ?? "",
          decided_at: String(rd.decided_at ?? rd.created_at ?? ""),
          decided_by_name: decider.display_name,
        });
        decisionsByReqId.set(rd.availability_request_id, list);
      }

      const reqRows = r
        .filter<AvailabilityRequestRecord>(
          "availability_requests",
          (ar) => ar.request_window_id === windowId && staffById.has(ar.staff_id)
        )
        .sort((a, b) => {
          const rankDiff = getStatusRank(a.status) - getStatusRank(b.status);
          if (rankDiff !== 0) return rankDiff;
          const dateDiff = String(a.target_date).localeCompare(String(b.target_date));
          if (dateDiff !== 0) return dateDiff;
          const sa = staffById.get(a.staff_id)!;
          const sb = staffById.get(b.staff_id)!;
          return Number(sa.display_order ?? 0) - Number(sb.display_order ?? 0);
        })
        .map((ar) => {
          const s = staffById.get(ar.staff_id)!;
          return {
            id: ar.id,
            request_window_id: ar.request_window_id,
            staff_id: ar.staff_id,
            staff_code: s.staff_code,
            staff_name: s.full_name,
            employment_status: s.employment_status,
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
            decisions: decisionsByReqId.get(ar.id) ?? [],
          };
        });

      const worksiteStaffIds = new Set(worksiteStaffRecords.map((s) => s.id));
      const rules = r
        .filter<StaffContractRuleRecord>(
          "staff_contract_rules",
          (cr) => worksiteStaffIds.has(cr.staff_id)
        )
        .sort((a, b) =>
          String(b.effective_from).localeCompare(String(a.effective_from))
        );

      const activeStaffCount = staff.filter((s) => s.employment_status === "active").length;
      const dailyConcentration = computeDailyConcentration(reqRows, activeStaffCount);
      const concentratedDateSet = new Set(
        dailyConcentration.filter((d) => d.isConcentrated).map((d) => d.date)
      );

      const enriched = reqRows.map((item) => {
        const rule = rules.find(
          (cr) =>
            cr.staff_id === item.staff_id &&
            String(cr.effective_from) <= item.target_date &&
            (cr.effective_to === null ||
              cr.effective_to === undefined ||
              String(cr.effective_to) >= item.target_date)
        );
        const conditionConflicts = detectRequestConditionConflicts({
          targetDate: item.target_date,
          requestType: item.request_type,
          employmentStatus: item.employment_status,
          workableWeekdays: rule?.workable_weekdays,
          fixedHolidays: rule?.fixed_holidays_json,
          workableTimeWindows: rule?.workable_time_windows_json,
        });
        return {
          ...item,
          conditionConflicts,
          isConcentratedDay: concentratedDateSet.has(item.target_date),
        };
      });

      return {
        windows,
        activeWindowId: windowId,
        requests: enriched,
        staff,
        concentratedDays: dailyConcentration.filter((d) => d.isConcentrated),
      };
    });

    return NextResponse.json(data);
  } catch (err) {
    return handleApiError(err);
  }
}
