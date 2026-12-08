import { getDb } from "../db/client";
import {
  evaluateMonthlySchedule,
  getMonthDates,
  type EvalApprovedRequest,
  type EvalAttendanceType,
  type EvalDailyAssignment,
  type EvalSegment,
  type EvalStaffInfo,
  type ScheduleEvaluationResult,
} from "./evaluator";
import type {
  CalendarExceptionRow,
  CommonHardConstraints,
  StaffingRequirementRow,
} from "../rules/validators";

export interface ScheduleMonthRecord {
  id: string;
  year: number;
  month: number;
  status: string;
  published_version_id: string | null;
  inherited_from_month_id: string | null;
}

export interface ScheduleVersionRecord {
  id: string;
  schedule_month_id: string;
  version_no: number;
  label: string;
  status: "draft" | "candidate" | "finalized" | "archived";
  parent_version_id: string | null;
  rule_revision_id: string | null;
  attendance_types_snapshot: EvalAttendanceType[];
  summary_metrics_json: Record<string, unknown>;
  is_finalized: boolean;
  is_published: boolean;
  finalized_at: string | null;
  lock_version: number;
  created_at: string;
  created_by_name: string | null;
}

export interface LoadedMonthWorkspace {
  scheduleMonth: ScheduleMonthRecord;
  versions: ScheduleVersionRecord[];
  activeVersion: ScheduleVersionRecord;
  dates: string[];
  staff: EvalStaffInfo[];
  attendanceTypes: EvalAttendanceType[];
  shiftTemplates: {
    id: string;
    code: string;
    name: string;
    primary_attendance_type_id: string | null;
    segments: {
      attendance_type_id: string;
      start_minute: number;
      end_minute: number;
      break_minutes: number;
      counts_onsite: boolean;
      counts_am: boolean;
      counts_pm: boolean;
      counts_mid: boolean;
    }[];
  }[];
  assignments: EvalDailyAssignment[];
  events: {
    id: string;
    title: string;
    target_date: string;
    start_minute: number;
    end_minute: number;
    attendance_type_id: string;
    counts_as_attendance: boolean;
    counts_work_time: boolean;
    counts_onsite: boolean;
    is_fixed: boolean;
    staff_ids: string[];
  }[];
  approvedRequests: EvalApprovedRequest[];
  evaluation: ScheduleEvaluationResult;
}

export async function ensureMonthAndInitialVersion(
  worksiteId: string,
  year: number,
  month: number,
  actorUserId: string
): Promise<{ monthId: string; versionId: string }> {
  const db = await getDb();

  let monthRes = await db.query<{ id: string }>(
    `SELECT id FROM schedule_months WHERE worksite_id = $1 AND year = $2 AND month = $3 LIMIT 1`,
    [worksiteId, year, month]
  );

  let monthId: string;
  if (monthRes.rows.length === 0) {
    const ins = await db.query<{ id: string }>(
      `INSERT INTO schedule_months (worksite_id, year, month, status)
       VALUES ($1, $2, $3, 'drafting')
       RETURNING id`,
      [worksiteId, year, month]
    );
    monthId = ins.rows[0].id;
  } else {
    monthId = monthRes.rows[0].id;
  }

  const verRes = await db.query<{ id: string }>(
    `SELECT id FROM schedule_versions WHERE schedule_month_id = $1 ORDER BY version_no DESC LIMIT 1`,
    [monthId]
  );
  if (verRes.rows.length > 0) {
    return { monthId, versionId: verRes.rows[0].id };
  }

  // 初期バージョン（第1案）を作成し、現在の勤務区分と共通ルールリビジョンをスナップショット保存
  const [attRes, revRes] = await Promise.all([
    db.query<EvalAttendanceType>(
      `SELECT id, code, name, excel_symbol, bg_color, text_color,
              default_start_minute, default_end_minute, default_break_minutes,
              work_day_count_mode, work_day_count_value::float AS work_day_count_value,
              work_time_count_mode, counts_onsite, counts_am, counts_pm, counts_mid,
              is_leave_type
       FROM attendance_types
       WHERE worksite_id = $1
       ORDER BY display_priority ASC`,
      [worksiteId]
    ),
    db.query<{ id: string }>(
      `SELECT rv.id FROM rule_revisions rv
       JOIN rule_sets rs ON rs.id = rv.rule_set_id
       WHERE rs.worksite_id = $1 AND rs.scope = 'common' AND rs.is_active = TRUE
       ORDER BY rv.revision_no DESC LIMIT 1`,
      [worksiteId]
    ),
  ]);

  const vIns = await db.query<{ id: string }>(
    `INSERT INTO schedule_versions (
       schedule_month_id, version_no, label, status, rule_revision_id,
       attendance_types_snapshot, created_by_user_id
     ) VALUES ($1, 1, '第1案', 'draft', $2, $3::jsonb, $4)
     RETURNING id`,
    [
      monthId,
      revRes.rows[0]?.id ?? null,
      JSON.stringify(attRes.rows),
      actorUserId,
    ]
  );

  return { monthId, versionId: vIns.rows[0].id };
}

/**
 * 対象月に在籍しているスタッフを抽出する（退職スタッフも過去月では在籍期間に応じて表示）。
 */
export async function loadScheduleMonthWorkspace(params: {
  organizationId: string;
  worksiteId: string;
  year: number;
  month: number;
  versionId?: string | null;
  actorUserId: string;
}): Promise<LoadedMonthWorkspace> {
  const db = await getDb();
  const { monthId, versionId: fallbackVersionId } =
    await ensureMonthAndInitialVersion(
      params.worksiteId,
      params.year,
      params.month,
      params.actorUserId
    );

  const dates = getMonthDates(params.year, params.month);
  const monthStart = dates[0];
  const monthEnd = dates[dates.length - 1];

  const [monthRes, versionsRes] = await Promise.all([
    db.query<ScheduleMonthRecord>(
      `SELECT id, year, month, status, published_version_id, inherited_from_month_id
       FROM schedule_months WHERE id = $1 LIMIT 1`,
      [monthId]
    ),
    db.query<ScheduleVersionRecord>(
      `SELECT sv.id, sv.schedule_month_id, sv.version_no, sv.label, sv.status,
              sv.parent_version_id, sv.rule_revision_id, sv.attendance_types_snapshot,
              sv.summary_metrics_json, sv.is_finalized, sv.is_published,
              sv.finalized_at::text AS finalized_at, sv.lock_version,
              sv.created_at::text AS created_at, u.display_name AS created_by_name
       FROM schedule_versions sv
       LEFT JOIN app_users u ON u.id = sv.created_by_user_id
       WHERE sv.schedule_month_id = $1
       ORDER BY sv.version_no DESC`,
      [monthId]
    ),
  ]);

  const scheduleMonth = monthRes.rows[0];
  const versions = versionsRes.rows;
  const activeVersion =
    versions.find((v) => v.id === params.versionId) ??
    versions.find((v) => v.id === fallbackVersionId) ??
    versions[0];

  // 対象月の在籍スタッフ（在籍履歴にactive/rehiredが対象月と重なるスタッフ OR 当該バージョンに既に割当があるスタッフ）
  const [
    staffRes,
    liveAttRes,
    tplRes,
    assignRes,
    reqStaffingRes,
    excRes,
    commonRes,
    wsRes,
    eventsRes,
    approvedReqRes,
    contractRulesRes,
  ] = await Promise.all([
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
         AND (
           EXISTS (
             SELECT 1 FROM staff_employment_periods ep
             WHERE ep.staff_id = s.id
               AND ep.status IN ('active', 'rehired')
               AND ep.start_date <= $3::date
               AND (ep.end_date IS NULL OR ep.end_date >= $2::date)
           )
           OR EXISTS (
             SELECT 1 FROM daily_assignments da
             WHERE da.schedule_version_id = $4 AND da.staff_id = s.id
           )
         )
       ORDER BY s.display_order ASC, s.staff_code ASC`,
      [params.worksiteId, monthStart, monthEnd, activeVersion.id]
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
    db.query<{
      id: string;
      code: string;
      name: string;
      primary_attendance_type_id: string | null;
      segments: {
        attendance_type_id: string;
        start_minute: number;
        end_minute: number;
        break_minutes: number;
        counts_onsite: boolean;
        counts_am: boolean;
        counts_pm: boolean;
        counts_mid: boolean;
      }[];
    }>(
      `SELECT t.id, t.code, t.name, t.primary_attendance_type_id,
              COALESCE(
                (SELECT json_agg(
                   json_build_object(
                     'attendance_type_id', ts.attendance_type_id,
                     'start_minute', ts.start_minute,
                     'end_minute', ts.end_minute,
                     'break_minutes', ts.break_minutes,
                     'counts_onsite', COALESCE(ts.counts_onsite_override, at.counts_onsite),
                     'counts_am', at.counts_am,
                     'counts_pm', at.counts_pm,
                     'counts_mid', at.counts_mid
                   ) ORDER BY ts.sort_order ASC
                 )
                 FROM template_segments ts
                 JOIN attendance_types at ON at.id = ts.attendance_type_id
                 WHERE ts.shift_template_id = t.id),
                '[]'::json
              ) AS segments
       FROM shift_templates t
       WHERE t.worksite_id = $1 AND t.is_active = TRUE
       ORDER BY t.created_at ASC`,
      [params.worksiteId]
    ),
    db.query<{
      id: string;
      staff_id: string;
      target_date: string;
      primary_attendance_type_id: string | null;
      display_symbol: string;
      is_locked: boolean;
      source: "solver" | "manual" | "event" | "leave";
      note: string;
      segments: EvalSegment[];
    }>(
      `SELECT
         da.id, da.staff_id, da.target_date::text AS target_date,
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
       WHERE da.schedule_version_id = $1
       ORDER BY da.target_date ASC`,
      [activeVersion.id]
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
    activeVersion.rule_revision_id
      ? db.query<{ hard_constraints_json: CommonHardConstraints }>(
          `SELECT hard_constraints_json FROM rule_revisions WHERE id = $1 LIMIT 1`,
          [activeVersion.rule_revision_id]
        )
      : db.query<{ hard_constraints_json: CommonHardConstraints }>(
          `SELECT rv.hard_constraints_json
           FROM rule_revisions rv
           JOIN rule_sets rs ON rs.id = rv.rule_set_id
           WHERE rs.worksite_id = $1 AND rs.scope = 'common' AND rs.is_active = TRUE
           ORDER BY rv.revision_no DESC LIMIT 1`,
          [params.worksiteId]
        ),
    db.query<{
      settings_json: {
        bands?: {
          AM?: { start_minute: number; end_minute: number };
          MID?: { start_minute: number; end_minute: number };
          PM?: { start_minute: number; end_minute: number };
        };
      };
    }>(`SELECT settings_json FROM worksites WHERE id = $1 LIMIT 1`, [params.worksiteId]),
    db.query<{
      id: string;
      title: string;
      target_date: string;
      start_minute: number;
      end_minute: number;
      attendance_type_id: string;
      counts_as_attendance: boolean;
      counts_work_time: boolean;
      counts_onsite: boolean;
      is_fixed: boolean;
      staff_ids: string[];
    }>(
      `SELECT e.id, e.title, e.target_date::text AS target_date,
              e.start_minute, e.end_minute, e.attendance_type_id,
              e.counts_as_attendance, e.counts_work_time, e.counts_onsite, e.is_fixed,
              COALESCE(
                (SELECT array_agg(esa.staff_id) FROM event_staff_assignments esa WHERE esa.event_id = e.id),
                ARRAY[]::uuid[]
              ) AS staff_ids
       FROM events e
       WHERE e.worksite_id = $1 AND e.target_date >= $2::date AND e.target_date <= $3::date
       ORDER BY e.target_date ASC, e.start_minute ASC`,
      [params.worksiteId, monthStart, monthEnd]
    ),
    db.query<EvalApprovedRequest>(
      `SELECT ar.staff_id, ar.target_date::text AS target_date,
              ar.request_type, ar.priority_mode, ar.status
       FROM availability_requests ar
       JOIN request_windows rw ON rw.id = ar.request_window_id
       WHERE rw.worksite_id = $1
         AND ar.target_date >= $2::date AND ar.target_date <= $3::date
         AND ar.status IN ('approved', 'partially_approved')`,
      [params.worksiteId, monthStart, monthEnd]
    ),
    db.query<{
      staff_id: string;
      effective_from: string;
      effective_to: string | null;
      workable_weekdays: number[];
      fixed_holidays_json: number[];
      standard_daily_minutes: number;
      monthly_work_days_min: number | null;
      monthly_work_days_max: number | null;
      monthly_holidays_min: number | null;
      max_consecutive_work_days: number | null;
      max_daily_minutes: number | null;
      max_weekly_minutes: number | null;
    }>(
      `SELECT r.staff_id, r.effective_from::text AS effective_from,
              r.effective_to::text AS effective_to, r.workable_weekdays,
              r.fixed_holidays_json, r.standard_daily_minutes,
              r.monthly_work_days_min, r.monthly_work_days_max,
              r.monthly_holidays_min, r.max_consecutive_work_days,
              r.max_daily_minutes, r.max_weekly_minutes
       FROM staff_contract_rules r
       JOIN staff s ON s.id = r.staff_id
       WHERE s.worksite_id = $1
       ORDER BY r.effective_from DESC`,
      [params.worksiteId]
    ),
  ]);

  // 確定済みバージョンの場合はスナップショットの勤務区分を優先して過去表示を保全
  const snapshotTypes = Array.isArray(activeVersion.attendance_types_snapshot)
    ? activeVersion.attendance_types_snapshot
    : [];
  const attendanceTypes =
    activeVersion.is_finalized && snapshotTypes.length > 0
      ? snapshotTypes
      : liveAttRes.rows;

  const staff: EvalStaffInfo[] = staffRes.rows.map((s) => {
    const rule = contractRulesRes.rows.find(
      (cr) =>
        cr.staff_id === s.id &&
        cr.effective_from <= monthEnd &&
        (cr.effective_to === null || cr.effective_to >= monthStart)
    );
    return {
      ...s,
      skill_ids: Array.isArray(s.skill_ids) ? s.skill_ids : [],
      contract_rule: rule ?? null,
    };
  });

  const evaluation = evaluateMonthlySchedule({
    year: params.year,
    month: params.month,
    staff,
    assignments: assignRes.rows,
    attendanceTypes,
    staffingRequirements: reqStaffingRes.rows,
    calendarExceptions: excRes.rows,
    commonHard: commonRes.rows[0]?.hard_constraints_json ?? null,
    approvedRequests: approvedReqRes.rows,
    bands: wsRes.rows[0]?.settings_json?.bands,
  });

  return {
    scheduleMonth,
    versions,
    activeVersion,
    dates,
    staff,
    attendanceTypes,
    shiftTemplates: tplRes.rows,
    assignments: assignRes.rows,
    events: eventsRes.rows,
    approvedRequests: approvedReqRes.rows,
    evaluation,
  };
}
