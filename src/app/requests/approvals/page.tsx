import React from "react";
import { getStore } from "@/lib/db/store";
import {
  checkPagePermission,
  renderAccessDenied,
  requirePageUser,
} from "@/lib/auth/page-guard";
import {
  computeDailyConcentration,
  detectRequestConditionConflicts,
  type DailyConcentrationSummary,
  type PriorityMode,
  type RequestStatus,
  type RequestType,
} from "@/lib/requests/constants";
import { AppShell } from "@/components/AppShell";
import {
  RequestApprovalsClient,
  type ApprovalRequestRow,
  type ApprovalWindowOption,
  type StaffChoice,
} from "@/components/RequestApprovalsClient";

export const dynamic = "force-dynamic";

interface RequestWindowRecord extends ApprovalWindowOption {
  worksite_id: string;
}

interface StaffRecord extends StaffChoice {
  worksite_id: string;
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
    default:
      return 4;
  }
}

export default async function RequestApprovalsPage({
  searchParams,
}: {
  searchParams: Promise<{ windowId?: string }>;
}) {
  const user = await requirePageUser();
  if (!checkPagePermission(user, "requests:approve")) {
    return renderAccessDenied(user, "希望承認", "requests:approve");
  }

  const sp = await searchParams;

  let windows: ApprovalWindowOption[] = [];
  let activeWindowId: string | null = null;
  let requests: ApprovalRequestRow[] = [];
  let staff: StaffChoice[] = [];
  let concentratedDays: DailyConcentrationSummary[] = [];

  if (user.worksiteId) {
    const store = await getStore();
    const worksiteId = user.worksiteId;

    const loaded = await store.read((r) => {
      const winList: ApprovalWindowOption[] = r
        .filter<RequestWindowRecord>(
          "request_windows",
          (w) => w.worksite_id === worksiteId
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
        }));

      const allStaff = r.all<StaffRecord>("staff");
      const staffById = new Map(allStaff.map((s) => [s.id, s]));

      const worksiteStaffRecords = allStaff
        .filter((s) => s.worksite_id === worksiteId)
        .sort(
          (a, b) =>
            Number(a.display_order ?? 0) - Number(b.display_order ?? 0) ||
            String(a.staff_code).localeCompare(String(b.staff_code))
        );

      const staffList: StaffChoice[] = worksiteStaffRecords.map((s) => ({
        id: s.id,
        staff_code: s.staff_code,
        full_name: s.full_name,
        employment_status: s.employment_status,
      }));

      const selectedWindowId =
        winList.find((w) => w.id === sp.windowId)?.id ?? winList[0]?.id ?? null;

      let reqList: ApprovalRequestRow[] = [];
      let concDays: DailyConcentrationSummary[] = [];

      if (selectedWindowId) {
        const usersById = new Map(
          r.all<AppUserRecord>("app_users").map((u) => [u.id, u])
        );

        const decisionsByReqId = new Map<
          string,
          ApprovalRequestRow["decisions"]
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

        const rawReqs = r
          .filter<AvailabilityRequestRecord>(
            "availability_requests",
            (ar) => ar.request_window_id === selectedWindowId && staffById.has(ar.staff_id)
          )
          .sort((a, b) => {
            const rankDiff = getStatusRank(a.status) - getStatusRank(b.status);
            if (rankDiff !== 0) return rankDiff;
            return String(a.target_date).localeCompare(String(b.target_date));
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

        const activeStaffCount = staffList.filter(
          (s) => s.employment_status === "active"
        ).length;
        const daily = computeDailyConcentration(
          rawReqs.map((item) => ({
            target_date: item.target_date,
            request_type: item.request_type as RequestType,
            status: item.status as RequestStatus,
            staff_name: item.staff_name,
          })),
          activeStaffCount
        );
        concDays = daily.filter((d) => d.isConcentrated);
        const concSet = new Set(concDays.map((d) => d.date));

        reqList = rawReqs.map((item) => {
          const rule = rules.find(
            (cr) =>
              cr.staff_id === item.staff_id &&
              String(cr.effective_from) <= item.target_date &&
              (cr.effective_to === null ||
                cr.effective_to === undefined ||
                String(cr.effective_to) >= item.target_date)
          );
          return {
            ...item,
            priority_mode: item.priority_mode as PriorityMode,
            request_type: item.request_type as RequestType,
            status: item.status as RequestStatus,
            conditionConflicts: detectRequestConditionConflicts({
              targetDate: item.target_date,
              requestType: item.request_type as RequestType,
              employmentStatus: item.employment_status,
              workableWeekdays: rule?.workable_weekdays,
              fixedHolidays: rule?.fixed_holidays_json,
              workableTimeWindows: rule?.workable_time_windows_json,
            }),
            isConcentratedDay: concSet.has(item.target_date),
          };
        });
      }

      return {
        windows: winList,
        activeWindowId: selectedWindowId,
        requests: reqList,
        staff: staffList,
        concentratedDays: concDays,
      };
    });

    windows = loaded.windows;
    activeWindowId = loaded.activeWindowId;
    requests = loaded.requests;
    staff = loaded.staff;
    concentratedDays = loaded.concentratedDays;
  }

  return (
    <AppShell
      user={user}
      pageTitle="希望承認"
      pageSubtitle="承認・一部承認・差戻し・却下・強制力設定・矛盾チェック・代理登録"
    >
      <RequestApprovalsClient
        initialWindows={windows}
        initialWindowId={activeWindowId}
        initialRequests={requests}
        staff={staff}
        initialConcentratedDays={concentratedDays}
      />
    </AppShell>
  );
}
