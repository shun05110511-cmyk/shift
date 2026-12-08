import { getStore } from "../db/store";
import { loadEventsWithConflicts } from "../events/queries";
import {
  evaluateMonthlySchedule,
  getMonthDates,
  type EvalAttendanceType,
  type EvalDailyAssignment,
  type EvalSegment,
  type EvalStaffInfo,
} from "../schedules/evaluator";
import type {
  CalendarExceptionRow,
  CommonHardConstraints,
  StaffingRequirementRow,
} from "../rules/validators";
import type { PriorityMode, RequestStatus, RequestType } from "../requests/constants";
import { diagnoseSolverFeasibility, solveScheduleLocally } from "./local-engine";
import type {
  PreflightReport,
  SolverPayload,
  SolverResult,
  SolverSoftWeights,
  SolverStaffInput,
} from "./types";

const DEFAULT_SOFT_WEIGHTS: SolverSoftWeights = {
  day_off_request_penalty: 1000,
  work_preference_penalty: 400,
  recommended_headcount_shortage_penalty: 300,
  monthly_days_deviation_penalty: 200,
  weekend_fairness_penalty: 150,
  consecutive_work_penalty: 120,
  band_fairness_penalty: 100,
  workload_concentration_penalty: 80,
};

export function getConfiguredSolverMode(): "ortools-cpsat" | "local-cp-exact" {
  return process.env.SOLVER_API_URL?.trim() ? "ortools-cpsat" : "local-cp-exact";
}

export async function buildSolverPayloadAndPreflight(params: {
  organizationId: string;
  worksiteId: string;
  year: number;
  month: number;
  baseVersionId?: string | null;
}): Promise<{
  payload: SolverPayload;
  preflight: PreflightReport;
  evalStaff: EvalStaffInfo[];
}> {
  const store = await getStore();
  const dates = getMonthDates(params.year, params.month);
  const monthStart = dates[0];
  const monthEnd = dates[dates.length - 1];
  const monthPrefix = `${params.year}-${String(params.month).padStart(2, "0")}`;

  // 前月最終日の連勤計算用
  const prevYear = params.month === 1 ? params.year - 1 : params.year;
  const prevMonth = params.month === 1 ? 12 : params.month - 1;
  const prevDates = getMonthDates(prevYear, prevMonth);

  const [storeData, eventsWithConflicts] = await Promise.all([
    store.read((r) => {
      const ws = r.byId("worksites", params.worksiteId);
      const slotIntervalMinutes =
        ws?.slot_interval_minutes != null
          ? Number(ws.slot_interval_minutes)
          : 30;
      const wsSettings = ws?.settings_json as
        | {
            bands?: {
              AM?: { start_minute: number; end_minute: number };
              MID?: { start_minute: number; end_minute: number };
              PM?: { start_minute: number; end_minute: number };
            };
          }
        | undefined;

      // 拠点の全スタッフ
      const allWorksiteStaff = r.filter(
        "staff",
        (s) => s.worksite_id === params.worksiteId
      );
      const worksiteStaffById = new Map(allWorksiteStaff.map((s) => [s.id, s]));

      // 在籍期間（active / rehired）
      const empPeriods = r
        .filter(
          "staff_employment_periods",
          (ep) =>
            worksiteStaffById.has(String(ep.staff_id)) &&
            (ep.status === "active" || ep.status === "rehired")
        )
        .map((ep) => ({
          staff_id: String(ep.staff_id),
          start_date: String(ep.start_date),
          end_date: ep.end_date == null ? null : String(ep.end_date),
          status: String(ep.status),
        }));

      const activeInMonthStaffIds = new Set<string>();
      for (const ep of empPeriods) {
        if (
          ep.start_date <= monthEnd &&
          (ep.end_date === null || ep.end_date >= monthStart)
        ) {
          activeInMonthStaffIds.add(ep.staff_id);
        }
      }

      const skillsByStaffId = new Map<string, string[]>();
      for (const ss of r.all("staff_skills")) {
        const sid = String(ss.staff_id);
        const list = skillsByStaffId.get(sid) ?? [];
        list.push(String(ss.skill_id));
        skillsByStaffId.set(sid, list);
      }

      const staffRows = allWorksiteStaff
        .filter((s) => activeInMonthStaffIds.has(s.id))
        .sort(
          (a, b) =>
            Number(a.display_order ?? 0) - Number(b.display_order ?? 0) ||
            String(a.staff_code).localeCompare(String(b.staff_code))
        )
        .map((s) => ({
          id: s.id,
          staff_code: String(s.staff_code),
          full_name: String(s.full_name),
          display_name: String(s.display_name),
          department: String(s.department ?? ""),
          job_title: String(s.job_title ?? ""),
          employment_status: String(s.employment_status),
          skill_ids: skillsByStaffId.get(s.id) ?? [],
        }));

      // 個別契約条件
      const contractRows = r
        .filter("staff_contract_rules", (cr) =>
          worksiteStaffById.has(String(cr.staff_id))
        )
        .sort((a, b) =>
          String(b.effective_from).localeCompare(String(a.effective_from))
        )
        .map((cr) => ({
          staff_id: String(cr.staff_id),
          effective_from: String(cr.effective_from),
          effective_to:
            cr.effective_to == null ? null : String(cr.effective_to),
          workable_weekdays: Array.isArray(cr.workable_weekdays)
            ? (cr.workable_weekdays as number[])
            : [],
          fixed_holidays_json: Array.isArray(cr.fixed_holidays_json)
            ? (cr.fixed_holidays_json as number[])
            : [],
          workable_time_windows_json:
            (cr.workable_time_windows_json as Record<
              string,
              { mode: string; start_minute?: number; end_minute?: number }
            >) ?? {},
          standard_daily_minutes: Number(cr.standard_daily_minutes ?? 480),
          monthly_work_days_min:
            cr.monthly_work_days_min == null
              ? null
              : Number(cr.monthly_work_days_min),
          monthly_work_days_target:
            cr.monthly_work_days_target == null
              ? null
              : Number(cr.monthly_work_days_target),
          monthly_work_days_max:
            cr.monthly_work_days_max == null
              ? null
              : Number(cr.monthly_work_days_max),
          monthly_holidays_min:
            cr.monthly_holidays_min == null
              ? null
              : Number(cr.monthly_holidays_min),
          max_consecutive_work_days:
            cr.max_consecutive_work_days == null
              ? null
              : Number(cr.max_consecutive_work_days),
          max_daily_minutes:
            cr.max_daily_minutes == null ? null : Number(cr.max_daily_minutes),
          max_weekly_minutes:
            cr.max_weekly_minutes == null
              ? null
              : Number(cr.max_weekly_minutes),
          allowed_attendance_type_ids: Array.isArray(
            cr.allowed_attendance_type_ids
          )
            ? (cr.allowed_attendance_type_ids as string[])
            : [],
        }));

      // 有効な勤務区分
      const attendanceTypes: EvalAttendanceType[] = r
        .filter(
          "attendance_types",
          (a) => a.worksite_id === params.worksiteId && Boolean(a.is_active)
        )
        .sort(
          (a, b) =>
            Number(a.display_priority ?? 0) - Number(b.display_priority ?? 0)
        )
        .map((a) => ({
          id: a.id,
          code: String(a.code),
          name: String(a.name),
          excel_symbol: String(a.excel_symbol),
          bg_color: String(a.bg_color),
          text_color: String(a.text_color),
          default_start_minute:
            a.default_start_minute == null
              ? null
              : Number(a.default_start_minute),
          default_end_minute:
            a.default_end_minute == null ? null : Number(a.default_end_minute),
          default_break_minutes: Number(a.default_break_minutes ?? 0),
          work_day_count_mode:
            a.work_day_count_mode as EvalAttendanceType["work_day_count_mode"],
          work_day_count_value: Number(a.work_day_count_value ?? 0),
          work_time_count_mode:
            a.work_time_count_mode as EvalAttendanceType["work_time_count_mode"],
          counts_onsite: Boolean(a.counts_onsite),
          counts_am: Boolean(a.counts_am),
          counts_pm: Boolean(a.counts_pm),
          counts_mid: Boolean(a.counts_mid),
          is_leave_type: Boolean(a.is_leave_type),
        }));

      // 必要人数
      const skillNameById = new Map<string, string>(
        r.all("skills").map((sk) => [sk.id, String(sk.name)])
      );
      const staffingRequirements: StaffingRequirementRow[] = r
        .filter(
          "staffing_requirements",
          (sr) => sr.worksite_id === params.worksiteId && Boolean(sr.is_active)
        )
        .map((sr) => ({
          id: sr.id,
          scope: sr.scope as StaffingRequirementRow["scope"],
          day_of_week: sr.day_of_week == null ? null : Number(sr.day_of_week),
          target_date: sr.target_date == null ? null : String(sr.target_date),
          band_code: sr.band_code as StaffingRequirementRow["band_code"],
          start_minute:
            sr.start_minute == null ? null : Number(sr.start_minute),
          end_minute: sr.end_minute == null ? null : Number(sr.end_minute),
          min_headcount: Number(sr.min_headcount ?? 0),
          recommended_headcount: Number(sr.recommended_headcount ?? 0),
          required_skill_id: (sr.required_skill_id as string | null) ?? null,
          required_skill_name: sr.required_skill_id
            ? skillNameById.get(String(sr.required_skill_id)) ?? null
            : null,
          required_skill_count: Number(sr.required_skill_count ?? 0),
          is_hard: Boolean(sr.is_hard),
          is_active: Boolean(sr.is_active),
        }));

      // カレンダー例外
      const calendarExceptions: CalendarExceptionRow[] = r
        .filter(
          "calendar_exceptions",
          (ce) =>
            ce.worksite_id === params.worksiteId &&
            String(ce.target_date) >= monthStart &&
            String(ce.target_date) <= monthEnd
        )
        .map((ce) => ({
          id: ce.id,
          target_date: String(ce.target_date),
          exception_type:
            ce.exception_type as CalendarExceptionRow["exception_type"],
          name: String(ce.name),
          is_closed: Boolean(ce.is_closed),
          notes: String(ce.notes ?? ""),
        }));

      // 共通ルール
      const commonRuleSetIds = new Set(
        r
          .filter(
            "rule_sets",
            (rs) =>
              rs.worksite_id === params.worksiteId &&
              rs.scope === "common" &&
              Boolean(rs.is_active)
          )
          .map((rs) => rs.id)
      );
      const latestCommonRev = r
        .filter("rule_revisions", (rv) =>
          commonRuleSetIds.has(String(rv.rule_set_id))
        )
        .sort((a, b) => Number(b.revision_no) - Number(a.revision_no))[0];

      // 希望受付ウィンドウ
      const worksiteWindows = r.filter(
        "request_windows",
        (rw) => rw.worksite_id === params.worksiteId
      );
      const worksiteWindowIds = new Set(worksiteWindows.map((rw) => rw.id));
      const winRaw = worksiteWindows.find(
        (rw) =>
          Number(rw.target_year) === params.year &&
          Number(rw.target_month) === params.month
      );
      const win = winRaw
        ? {
            id: winRaw.id,
            target_staff_ids: Array.isArray(winRaw.target_staff_ids)
              ? (winRaw.target_staff_ids as string[])
              : [],
            unsubmitted_policy: winRaw.unsubmitted_policy as
              | "warn_and_allow"
              | "block_generation",
          }
        : undefined;

      // 対象月の希望
      const allRequests = r
        .filter(
          "availability_requests",
          (ar) =>
            worksiteWindowIds.has(String(ar.request_window_id)) &&
            worksiteStaffById.has(String(ar.staff_id)) &&
            String(ar.target_date) >= monthStart &&
            String(ar.target_date) <= monthEnd
        )
        .map((ar) => {
          const st = worksiteStaffById.get(String(ar.staff_id))!;
          return {
            id: ar.id,
            staff_id: String(ar.staff_id),
            staff_name: String(st.full_name),
            target_date: String(ar.target_date),
            request_type: ar.request_type as RequestType,
            start_minute:
              ar.start_minute == null ? null : Number(ar.start_minute),
            end_minute: ar.end_minute == null ? null : Number(ar.end_minute),
            priority_mode: ar.priority_mode as PriorityMode,
            status: ar.status as RequestStatus,
          };
        });

      // 基準バージョンの固定セル
      let lockedAssignments: EvalDailyAssignment[] = [];
      if (params.baseVersionId) {
        const lockedDas = r.filter(
          "daily_assignments",
          (da) =>
            da.schedule_version_id === params.baseVersionId &&
            Boolean(da.is_locked)
        );
        const lockedDaIds = new Set(lockedDas.map((da) => da.id));
        const segsByDaId = new Map<string, EvalSegment[]>();
        for (const seg of r.filter("assignment_segments", (s) =>
          lockedDaIds.has(String(s.daily_assignment_id))
        )) {
          const daId = String(seg.daily_assignment_id);
          const list = segsByDaId.get(daId) ?? [];
          list.push({
            id: seg.id,
            attendance_type_id: String(seg.attendance_type_id),
            event_id: (seg.event_id as string | null) ?? null,
            start_minute: Number(seg.start_minute),
            end_minute: Number(seg.end_minute),
            break_minutes: Number(seg.break_minutes ?? 0),
            counts_work_day: Boolean(seg.counts_work_day),
            counts_work_time: Boolean(seg.counts_work_time),
            counts_onsite: Boolean(seg.counts_onsite),
            counts_am: Boolean(seg.counts_am),
            counts_pm: Boolean(seg.counts_pm),
            counts_mid: Boolean(seg.counts_mid),
            is_locked: Boolean(seg.is_locked),
          });
          segsByDaId.set(daId, list);
        }
        for (const list of segsByDaId.values()) {
          list.sort((a, b) => a.start_minute - b.start_minute);
        }
        lockedAssignments = lockedDas.map((da) => ({
          id: da.id,
          staff_id: String(da.staff_id),
          target_date: String(da.target_date),
          primary_attendance_type_id:
            (da.primary_attendance_type_id as string | null) ?? null,
          display_symbol: String(da.display_symbol ?? ""),
          is_locked: Boolean(da.is_locked),
          source: da.source as EvalDailyAssignment["source"],
          note: String(da.note ?? ""),
          segments: segsByDaId.get(da.id) ?? [],
        }));
      }

      // 前月最終版からの勤務日抽出
      const prevWorkList: { staff_id: string; target_date: string }[] = [];
      const prevScheduleMonth = r.find(
        "schedule_months",
        (sm) =>
          sm.worksite_id === params.worksiteId &&
          Number(sm.year) === prevYear &&
          Number(sm.month) === prevMonth
      );
      if (prevScheduleMonth) {
        const bestPrevVer = r
          .filter(
            "schedule_versions",
            (sv) => sv.schedule_month_id === prevScheduleMonth.id
          )
          .sort(
            (a, b) =>
              (Boolean(b.is_finalized) ? 1 : 0) -
                (Boolean(a.is_finalized) ? 1 : 0) ||
              Number(b.version_no) - Number(a.version_no)
          )[0];
        if (bestPrevVer) {
          const prevDas = r.filter(
            "daily_assignments",
            (da) => da.schedule_version_id === bestPrevVer.id
          );
          const prevDaIds = new Set(prevDas.map((da) => da.id));
          const workDaIds = new Set<string>();
          for (const seg of r.filter("assignment_segments", (s) =>
            prevDaIds.has(String(s.daily_assignment_id))
          )) {
            if (Boolean(seg.counts_work_day) || Boolean(seg.counts_onsite)) {
              workDaIds.add(String(seg.daily_assignment_id));
            }
          }
          for (const da of prevDas) {
            if (workDaIds.has(da.id)) {
              prevWorkList.push({
                staff_id: String(da.staff_id),
                target_date: String(da.target_date),
              });
            }
          }
        }
      }

      return {
        slotIntervalMinutes,
        wsBands: wsSettings?.bands,
        staffRows,
        empPeriods,
        contractRows,
        attendanceTypes,
        staffingRequirements,
        calendarExceptions,
        commonHard:
          (latestCommonRev?.hard_constraints_json as
            | CommonHardConstraints
            | undefined) ?? {},
        softWeightsOverride:
          (latestCommonRev?.soft_weights_json as
            | Partial<SolverSoftWeights>
            | undefined) ?? {},
        win,
        allRequests,
        lockedAssignments,
        prevWorkList,
      };
    }),
    loadEventsWithConflicts(params.organizationId, params.worksiteId, monthPrefix),
  ]);

  // 前月末の連続勤務日数計算
  const prevWorkSet = new Set(
    storeData.prevWorkList.map((r) => `${r.staff_id}|${r.target_date}`)
  );

  const commonHard: CommonHardConstraints = storeData.commonHard;
  const softWeights: SolverSoftWeights = {
    ...DEFAULT_SOFT_WEIGHTS,
    ...storeData.softWeightsOverride,
  };

  const wsBands = storeData.wsBands;
  const bands = {
    AM: wsBands?.AM ?? { start_minute: 540, end_minute: 720 },
    MID: wsBands?.MID ?? { start_minute: 720, end_minute: 900 },
    PM: wsBands?.PM ?? { start_minute: 900, end_minute: 1080 },
  };

  const solverStaff: SolverStaffInput[] = [];
  const evalStaff: EvalStaffInfo[] = [];

  for (const st of storeData.staffRows) {
    const periods = storeData.empPeriods.filter((p) => p.staff_id === st.id);
    const activeDates = dates.filter((d) =>
      periods.some((p) => p.start_date <= d && (p.end_date === null || p.end_date >= d))
    );
    const rule = storeData.contractRows.find(
      (cr) =>
        cr.staff_id === st.id &&
        cr.effective_from <= monthEnd &&
        (cr.effective_to === null || cr.effective_to >= monthStart)
    );

    // 前月末からの連続勤務日数
    let prevConsec = 0;
    if (commonHard.check_prev_month_consecutive !== false) {
      for (let i = prevDates.length - 1; i >= 0; i--) {
        if (prevWorkSet.has(`${st.id}|${prevDates[i]}`)) prevConsec += 1;
        else break;
      }
    }

    solverStaff.push({
      id: st.id,
      staff_code: st.staff_code,
      full_name: st.full_name,
      display_name: st.display_name,
      skill_ids: Array.isArray(st.skill_ids) ? st.skill_ids : [],
      workable_weekdays: rule?.workable_weekdays ?? [0, 1, 2, 3, 4, 5, 6],
      fixed_holidays: rule?.fixed_holidays_json ?? [],
      workable_time_windows: rule?.workable_time_windows_json ?? {},
      standard_daily_minutes: rule?.standard_daily_minutes ?? 480,
      monthly_work_days_min: rule?.monthly_work_days_min ?? null,
      monthly_work_days_target: rule?.monthly_work_days_target ?? null,
      monthly_work_days_max: rule?.monthly_work_days_max ?? null,
      monthly_holidays_min: rule?.monthly_holidays_min ?? null,
      max_consecutive_work_days: rule?.max_consecutive_work_days ?? null,
      max_daily_minutes: rule?.max_daily_minutes ?? null,
      max_weekly_minutes: rule?.max_weekly_minutes ?? null,
      allowed_attendance_type_ids: rule?.allowed_attendance_type_ids ?? [],
      prev_month_consecutive_days: prevConsec,
      active_dates: activeDates,
    });

    evalStaff.push({
      id: st.id,
      staff_code: st.staff_code,
      full_name: st.full_name,
      display_name: st.display_name,
      department: st.department,
      job_title: st.job_title,
      employment_status: st.employment_status,
      skill_ids: Array.isArray(st.skill_ids) ? st.skill_ids : [],
      contract_rule: rule ?? null,
      prev_month_consecutive_days: prevConsec,
    });
  }

  // 未承認希望を除外し、承認済み／一部承認のみをソルバーへ渡す（必須テスト#5）
  const approvedRequests = storeData.allRequests.filter(
    (r) => r.status === "approved" || r.status === "partially_approved"
  );
  const pendingApprovalCount = storeData.allRequests.filter(
    (r) => r.status === "submitted"
  ).length;

  // 希望未提出者チェック
  const submittedStaffIds = new Set(
    storeData.allRequests.filter((r) => r.status !== "draft").map((r) => r.staff_id)
  );
  const win = storeData.win;
  const targetStaffIds =
    win && Array.isArray(win.target_staff_ids) && win.target_staff_ids.length > 0
      ? new Set(win.target_staff_ids)
      : null;

  const unsubmittedStaff = solverStaff
    .filter((st) => (!targetStaffIds || targetStaffIds.has(st.id)) && !submittedStaffIds.has(st.id))
    .map((st) => ({
      staffId: st.id,
      staffCode: st.staff_code,
      fullName: st.full_name,
    }));

  const payload: SolverPayload = {
    year: params.year,
    month: params.month,
    dates,
    slot_interval_minutes: storeData.slotIntervalMinutes,
    bands,
    staff: solverStaff,
    attendance_types: storeData.attendanceTypes,
    staffing_requirements: storeData.staffingRequirements,
    calendar_exceptions: storeData.calendarExceptions,
    common_hard: commonHard,
    soft_weights: softWeights,
    approved_requests: approvedRequests,
    events: eventsWithConflicts.events.map((ev) => ({
      id: ev.id,
      title: ev.title,
      target_date: ev.target_date,
      start_minute: ev.start_minute,
      end_minute: ev.end_minute,
      attendance_type_id: ev.attendance_type_id,
      counts_as_attendance: ev.counts_as_attendance,
      counts_work_time: ev.counts_work_time,
      counts_onsite: ev.counts_onsite,
      is_fixed: ev.is_fixed,
      staff_ids: ev.assignees.map((a) => a.staffId),
    })),
    locked_assignments: storeData.lockedAssignments,
    time_limit_seconds: 15,
  };

  const feasibilityIssues = diagnoseSolverFeasibility(payload);
  const fixedEventConflicts = eventsWithConflicts.events.flatMap((ev) =>
    ev.conflicts
      .filter((c) => c.severity === "error")
      .map((c) => ({ eventTitle: ev.title, date: ev.target_date, message: c.message }))
  );

  const blockedByUnsubmitted =
    win?.unsubmitted_policy === "block_generation" && unsubmittedStaff.length > 0;

  const preflight: PreflightReport = {
    canProceed: !blockedByUnsubmitted,
    blockedReason: blockedByUnsubmitted
      ? `未提出スタッフ（${unsubmittedStaff.length}名）が残っているため、受付設定により自動作成がブロックされています。`
      : null,
    unsubmittedStaff,
    pendingApprovalCount,
    fixedEventConflicts,
    feasibilityIssues,
    lockedCellCount: storeData.lockedAssignments.length,
    solverEngineMode: getConfiguredSolverMode(),
  };

  return { payload, preflight, evalStaff };
}

export async function executeAutoSolver(
  payload: SolverPayload,
  evalStaff: EvalStaffInfo[]
): Promise<SolverResult> {
  const solverUrl = process.env.SOLVER_API_URL?.trim();
  let result: SolverResult;

  if (solverUrl) {
    try {
      const res = await fetch(`${solverUrl.replace(/\/$/, "")}/solve`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (!res.ok) {
        return {
          status: "error",
          engine: "ortools-cpsat",
          durationMs: 0,
          objectiveScore: null,
          assignments: [],
          infeasibleDiagnostics: [],
          unfulfilledRequests: [],
          errorMessage: `OR-Tools ソルバーAPIがHTTP ${res.status} を返しました。`,
        };
      }
      result = (await res.json()) as SolverResult;
    } catch (err) {
      return {
        status: "error",
        engine: "ortools-cpsat",
        durationMs: 0,
        objectiveScore: null,
        assignments: [],
        infeasibleDiagnostics: [],
        unfulfilledRequests: [],
        errorMessage: `OR-Tools ソルバーサービス（${solverUrl}）へ接続できませんでした: ${
          err instanceof Error ? err.message : String(err)
        }`,
      };
    }
  } else {
    result = solveScheduleLocally(payload);
  }

  // 生成解を評価エンジンで独立再検証
  if (result.status === "optimal" || result.status === "feasible") {
    result.evaluation = evaluateMonthlySchedule({
      year: payload.year,
      month: payload.month,
      staff: evalStaff,
      assignments: result.assignments,
      attendanceTypes: payload.attendance_types,
      staffingRequirements: payload.staffing_requirements,
      calendarExceptions: payload.calendar_exceptions,
      commonHard: payload.common_hard,
      approvedRequests: payload.approved_requests,
      bands: payload.bands,
    });
  }

  return result;
}
