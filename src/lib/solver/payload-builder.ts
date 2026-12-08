import { getDb } from "../db/client";
import { loadEventsWithConflicts } from "../events/queries";
import {
  evaluateMonthlySchedule,
  getMonthDates,
  type EvalAttendanceType,
  type EvalDailyAssignment,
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
  const db = await getDb();
  const dates = getMonthDates(params.year, params.month);
  const monthStart = dates[0];
  const monthEnd = dates[dates.length - 1];
  const monthPrefix = `${params.year}-${String(params.month).padStart(2, "0")}`;

  // 前月最終日の連勤計算用
  const prevYear = params.month === 1 ? params.year - 1 : params.year;
  const prevMonth = params.month === 1 ? 12 : params.month - 1;
  const prevDates = getMonthDates(prevYear, prevMonth);

  const [
    wsRes,
    staffRes,
    empPeriodsRes,
    contractRes,
    attRes,
    reqStaffingRes,
    excRes,
    commonRes,
    winRes,
    allReqRes,
    lockedRes,
    prevAssignRes,
    eventsWithConflicts,
  ] = await Promise.all([
    db.query<{
      slot_interval_minutes: number;
      settings_json: {
        bands?: {
          AM?: { start_minute: number; end_minute: number };
          MID?: { start_minute: number; end_minute: number };
          PM?: { start_minute: number; end_minute: number };
        };
      };
    }>(`SELECT slot_interval_minutes, settings_json FROM worksites WHERE id = $1 LIMIT 1`, [
      params.worksiteId,
    ]),
    db.query<{
      id: string;
      staff_code: string;
      full_name: string;
      display_name: string;
      department: string;
      job_title: string;
      employment_status: string;
      skill_ids: string[];
    }>(
      `SELECT DISTINCT
         s.id, s.staff_code, s.full_name, s.display_name, s.department,
         s.job_title, s.employment_status, s.display_order,
         COALESCE(
           (SELECT array_agg(ss.skill_id) FROM staff_skills ss WHERE ss.staff_id = s.id),
           ARRAY[]::uuid[]
         ) AS skill_ids
       FROM staff s
       WHERE s.worksite_id = $1
         AND EXISTS (
           SELECT 1 FROM staff_employment_periods ep
           WHERE ep.staff_id = s.id
             AND ep.status IN ('active', 'rehired')
             AND ep.start_date <= $3::date
             AND (ep.end_date IS NULL OR ep.end_date >= $2::date)
         )
       ORDER BY s.display_order ASC, s.staff_code ASC`,
      [params.worksiteId, monthStart, monthEnd]
    ),
    db.query<{
      staff_id: string;
      start_date: string;
      end_date: string | null;
      status: string;
    }>(
      `SELECT ep.staff_id, ep.start_date::text AS start_date, ep.end_date::text AS end_date, ep.status
       FROM staff_employment_periods ep
       JOIN staff s ON s.id = ep.staff_id
       WHERE s.worksite_id = $1 AND ep.status IN ('active', 'rehired')`,
      [params.worksiteId]
    ),
    db.query<{
      staff_id: string;
      effective_from: string;
      effective_to: string | null;
      workable_weekdays: number[];
      fixed_holidays_json: number[];
      workable_time_windows_json: Record<string, { mode: string; start_minute?: number; end_minute?: number }>;
      standard_daily_minutes: number;
      monthly_work_days_min: number | null;
      monthly_work_days_target: number | null;
      monthly_work_days_max: number | null;
      monthly_holidays_min: number | null;
      max_consecutive_work_days: number | null;
      max_daily_minutes: number | null;
      max_weekly_minutes: number | null;
      allowed_attendance_type_ids: string[];
    }>(
      `SELECT r.staff_id, r.effective_from::text AS effective_from,
              r.effective_to::text AS effective_to, r.workable_weekdays,
              r.fixed_holidays_json, r.workable_time_windows_json,
              r.standard_daily_minutes, r.monthly_work_days_min,
              r.monthly_work_days_target, r.monthly_work_days_max,
              r.monthly_holidays_min, r.max_consecutive_work_days,
              r.max_daily_minutes, r.max_weekly_minutes,
              r.allowed_attendance_type_ids
       FROM staff_contract_rules r
       JOIN staff s ON s.id = r.staff_id
       WHERE s.worksite_id = $1
       ORDER BY r.effective_from DESC`,
      [params.worksiteId]
    ),
    db.query<EvalAttendanceType>(
      `SELECT id, code, name, excel_symbol, bg_color, text_color,
              default_start_minute, default_end_minute, default_break_minutes,
              work_day_count_mode, work_day_count_value::float AS work_day_count_value,
              work_time_count_mode, counts_onsite, counts_am, counts_pm, counts_mid,
              is_leave_type
       FROM attendance_types
       WHERE worksite_id = $1 AND is_active = TRUE
       ORDER BY display_priority ASC`,
      [params.worksiteId]
    ),
    db.query<StaffingRequirementRow>(
      `SELECT sr.id, sr.scope, sr.day_of_week, sr.target_date::text AS target_date,
              sr.band_code, sr.start_minute, sr.end_minute, sr.min_headcount,
              sr.recommended_headcount, sr.required_skill_id, sk.name AS required_skill_name,
              sr.required_skill_count, sr.is_hard, sr.is_active
       FROM staffing_requirements sr
       LEFT JOIN skills sk ON sk.id = sr.required_skill_id
       WHERE sr.worksite_id = $1 AND sr.is_active = TRUE`,
      [params.worksiteId]
    ),
    db.query<CalendarExceptionRow>(
      `SELECT id, target_date::text AS target_date, exception_type, name, is_closed, notes
       FROM calendar_exceptions
       WHERE worksite_id = $1 AND target_date >= $2::date AND target_date <= $3::date`,
      [params.worksiteId, monthStart, monthEnd]
    ),
    db.query<{
      hard_constraints_json: CommonHardConstraints;
      soft_weights_json: Partial<SolverSoftWeights>;
    }>(
      `SELECT rv.hard_constraints_json, rv.soft_weights_json
       FROM rule_revisions rv
       JOIN rule_sets rs ON rs.id = rv.rule_set_id
       WHERE rs.worksite_id = $1 AND rs.scope = 'common' AND rs.is_active = TRUE
       ORDER BY rv.revision_no DESC LIMIT 1`,
      [params.worksiteId]
    ),
    db.query<{
      id: string;
      target_staff_ids: string[];
      unsubmitted_policy: "warn_and_allow" | "block_generation";
    }>(
      `SELECT id, target_staff_ids, unsubmitted_policy
       FROM request_windows
       WHERE worksite_id = $1 AND target_year = $2 AND target_month = $3
       LIMIT 1`,
      [params.worksiteId, params.year, params.month]
    ),
    db.query<{
      id: string;
      staff_id: string;
      staff_name: string;
      target_date: string;
      request_type: RequestType;
      start_minute: number | null;
      end_minute: number | null;
      priority_mode: PriorityMode;
      status: RequestStatus;
    }>(
      `SELECT ar.id, ar.staff_id, s.full_name AS staff_name,
              ar.target_date::text AS target_date, ar.request_type,
              ar.start_minute, ar.end_minute, ar.priority_mode, ar.status
       FROM availability_requests ar
       JOIN request_windows rw ON rw.id = ar.request_window_id
       JOIN staff s ON s.id = ar.staff_id
       WHERE rw.worksite_id = $1
         AND ar.target_date >= $2::date AND ar.target_date <= $3::date`,
      [params.worksiteId, monthStart, monthEnd]
    ),
    params.baseVersionId
      ? db.query<EvalDailyAssignment>(
          `SELECT da.id, da.staff_id, da.target_date::text AS target_date,
                  da.primary_attendance_type_id, da.display_symbol, da.is_locked,
                  da.source, da.note,
                  COALESCE(
                    (SELECT json_agg(
                       json_build_object(
                         'id', seg.id,
                         'attendance_type_id', seg.attendance_type_id,
                         'event_id', seg.event_id,
                         'start_minute', seg.start_minute,
                         'end_minute', seg.end_minute,
                         'break_minutes', seg.break_minutes,
                         'counts_work_day', seg.counts_work_day,
                         'counts_work_time', seg.counts_work_time,
                         'counts_onsite', seg.counts_onsite,
                         'counts_am', seg.counts_am,
                         'counts_pm', seg.counts_pm,
                         'counts_mid', seg.counts_mid,
                         'is_locked', seg.is_locked
                       ) ORDER BY seg.start_minute ASC
                     )
                     FROM assignment_segments seg
                     WHERE seg.daily_assignment_id = da.id),
                    '[]'::json
                  ) AS segments
           FROM daily_assignments da
           WHERE da.schedule_version_id = $1 AND da.is_locked = TRUE`,
          [params.baseVersionId]
        )
      : Promise.resolve({ rows: [] as EvalDailyAssignment[] }),
    db.query<{ staff_id: string; target_date: string; is_work: boolean }>(
      `SELECT da.staff_id, da.target_date::text AS target_date,
              EXISTS (
                SELECT 1 FROM assignment_segments seg
                WHERE seg.daily_assignment_id = da.id
                  AND (seg.counts_work_day = TRUE OR seg.counts_onsite = TRUE)
              ) AS is_work
       FROM daily_assignments da
       JOIN schedule_versions sv ON sv.id = da.schedule_version_id
       JOIN schedule_months sm ON sm.id = sv.schedule_month_id
       WHERE sm.worksite_id = $1 AND sm.year = $2 AND sm.month = $3
         AND sv.id = (
           SELECT id FROM schedule_versions
           WHERE schedule_month_id = sm.id
           ORDER BY is_finalized DESC, version_no DESC LIMIT 1
         )`,
      [params.worksiteId, prevYear, prevMonth]
    ),
    loadEventsWithConflicts(params.organizationId, params.worksiteId, monthPrefix),
  ]);

  // 前月末の連続勤務日数計算
  const prevWorkSet = new Set(
    prevAssignRes.rows
      .filter((r) => r.is_work)
      .map((r) => `${r.staff_id}|${r.target_date}`)
  );

  const commonHard: CommonHardConstraints =
    commonRes.rows[0]?.hard_constraints_json ?? {};
  const softWeights: SolverSoftWeights = {
    ...DEFAULT_SOFT_WEIGHTS,
    ...(commonRes.rows[0]?.soft_weights_json ?? {}),
  };

  const wsBands = wsRes.rows[0]?.settings_json?.bands;
  const bands = {
    AM: wsBands?.AM ?? { start_minute: 540, end_minute: 720 },
    MID: wsBands?.MID ?? { start_minute: 720, end_minute: 900 },
    PM: wsBands?.PM ?? { start_minute: 900, end_minute: 1080 },
  };

  const solverStaff: SolverStaffInput[] = [];
  const evalStaff: EvalStaffInfo[] = [];

  for (const st of staffRes.rows) {
    const periods = empPeriodsRes.rows.filter((p) => p.staff_id === st.id);
    const activeDates = dates.filter((d) =>
      periods.some((p) => p.start_date <= d && (p.end_date === null || p.end_date >= d))
    );
    const rule = contractRes.rows.find(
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
  const approvedRequests = allReqRes.rows.filter(
    (r) => r.status === "approved" || r.status === "partially_approved"
  );
  const pendingApprovalCount = allReqRes.rows.filter(
    (r) => r.status === "submitted"
  ).length;

  // 希望未提出者チェック
  const submittedStaffIds = new Set(
    allReqRes.rows.filter((r) => r.status !== "draft").map((r) => r.staff_id)
  );
  const win = winRes.rows[0];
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
    slot_interval_minutes: wsRes.rows[0]?.slot_interval_minutes ?? 30,
    bands,
    staff: solverStaff,
    attendance_types: attRes.rows,
    staffing_requirements: reqStaffingRes.rows,
    calendar_exceptions: excRes.rows,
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
    locked_assignments: lockedRes.rows,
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
    lockedCellCount: lockedRes.rows.length,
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
