import { getStore } from "../db/store";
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

function toEvalAttendanceType(r: Record<string, unknown>): EvalAttendanceType {
  return {
    id: String(r.id),
    code: String(r.code),
    name: String(r.name),
    excel_symbol: String(r.excel_symbol),
    bg_color: String(r.bg_color),
    text_color: String(r.text_color),
    default_start_minute:
      r.default_start_minute == null ? null : Number(r.default_start_minute),
    default_end_minute:
      r.default_end_minute == null ? null : Number(r.default_end_minute),
    default_break_minutes: Number(r.default_break_minutes ?? 0),
    work_day_count_mode:
      r.work_day_count_mode as EvalAttendanceType["work_day_count_mode"],
    work_day_count_value: Number(r.work_day_count_value ?? 0),
    work_time_count_mode:
      r.work_time_count_mode as EvalAttendanceType["work_time_count_mode"],
    counts_onsite: Boolean(r.counts_onsite),
    counts_am: Boolean(r.counts_am),
    counts_pm: Boolean(r.counts_pm),
    counts_mid: Boolean(r.counts_mid),
    is_leave_type: Boolean(r.is_leave_type),
  };
}

export async function ensureMonthAndInitialVersion(
  worksiteId: string,
  year: number,
  month: number,
  actorUserId: string
): Promise<{ monthId: string; versionId: string }> {
  const store = await getStore();

  const existing = await store.read((r) => {
    const m = r.find(
      "schedule_months",
      (row) =>
        row.worksite_id === worksiteId &&
        Number(row.year) === year &&
        Number(row.month) === month
    );
    if (!m) return null;
    const versions = r
      .filter("schedule_versions", (sv) => sv.schedule_month_id === m.id)
      .sort((a, b) => Number(b.version_no) - Number(a.version_no));
    if (versions.length === 0) return null;
    return { monthId: m.id, versionId: versions[0].id };
  });

  if (existing) {
    return existing;
  }

  return store.mutate((tx) => {
    let monthRec = tx.find(
      "schedule_months",
      (row) =>
        row.worksite_id === worksiteId &&
        Number(row.year) === year &&
        Number(row.month) === month
    );

    if (!monthRec) {
      monthRec = tx.insert("schedule_months", {
        worksite_id: worksiteId,
        year,
        month,
        status: "drafting",
        published_version_id: null,
        inherited_from_month_id: null,
        lock_version: 1,
      });
    }
    const monthId = monthRec.id;

    const existingVersions = tx
      .filter("schedule_versions", (sv) => sv.schedule_month_id === monthId)
      .sort((a, b) => Number(b.version_no) - Number(a.version_no));
    if (existingVersions.length > 0) {
      return { monthId, versionId: existingVersions[0].id };
    }

    // 初期バージョン（第1案）を作成し、現在の勤務区分と共通ルールリビジョンをスナップショット保存
    const attRows = tx
      .filter("attendance_types", (a) => a.worksite_id === worksiteId)
      .sort(
        (a, b) => Number(a.display_priority ?? 0) - Number(b.display_priority ?? 0)
      )
      .map(toEvalAttendanceType);

    const commonRuleSetIds = new Set(
      tx
        .filter(
          "rule_sets",
          (rs) =>
            rs.worksite_id === worksiteId &&
            rs.scope === "common" &&
            Boolean(rs.is_active)
        )
        .map((rs) => rs.id)
    );
    const latestRev = tx
      .filter("rule_revisions", (rv) =>
        commonRuleSetIds.has(String(rv.rule_set_id))
      )
      .sort((a, b) => Number(b.revision_no) - Number(a.revision_no))[0];

    const vIns = tx.insert("schedule_versions", {
      schedule_month_id: monthId,
      version_no: 1,
      label: "第1案",
      status: "draft",
      parent_version_id: null,
      rule_revision_id: latestRev?.id ?? null,
      attendance_types_snapshot: attRows,
      summary_metrics_json: {},
      is_finalized: false,
      is_published: false,
      finalized_at: null,
      finalized_by_user_id: null,
      created_by_user_id: actorUserId,
      lock_version: 1,
    });

    return { monthId, versionId: vIns.id };
  });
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

  const store = await getStore();

  const data = await store.read((r) => {
    const mRaw = r.byId("schedule_months", monthId)!;
    const scheduleMonth: ScheduleMonthRecord = {
      id: mRaw.id,
      year: Number(mRaw.year),
      month: Number(mRaw.month),
      status: String(mRaw.status),
      published_version_id:
        (mRaw.published_version_id as string | null) ?? null,
      inherited_from_month_id:
        (mRaw.inherited_from_month_id as string | null) ?? null,
    };

    const userNameById = new Map<string, string>(
      r.all("app_users").map((u) => [u.id, String(u.display_name)])
    );

    const versions: ScheduleVersionRecord[] = r
      .filter("schedule_versions", (sv) => sv.schedule_month_id === monthId)
      .sort((a, b) => Number(b.version_no) - Number(a.version_no))
      .map((sv) => ({
        id: sv.id,
        schedule_month_id: String(sv.schedule_month_id),
        version_no: Number(sv.version_no),
        label: String(sv.label),
        status: sv.status as ScheduleVersionRecord["status"],
        parent_version_id: (sv.parent_version_id as string | null) ?? null,
        rule_revision_id: (sv.rule_revision_id as string | null) ?? null,
        attendance_types_snapshot: Array.isArray(sv.attendance_types_snapshot)
          ? (sv.attendance_types_snapshot as EvalAttendanceType[])
          : [],
        summary_metrics_json:
          (sv.summary_metrics_json as Record<string, unknown>) ?? {},
        is_finalized: Boolean(sv.is_finalized),
        is_published: Boolean(sv.is_published),
        finalized_at: (sv.finalized_at as string | null) ?? null,
        lock_version: Number(sv.lock_version ?? 1),
        created_at: String(sv.created_at ?? ""),
        created_by_name: sv.created_by_user_id
          ? userNameById.get(String(sv.created_by_user_id)) ?? null
          : null,
      }));

    const activeVersion =
      versions.find((v) => v.id === params.versionId) ??
      versions.find((v) => v.id === fallbackVersionId) ??
      versions[0];

    // 当該バージョンの割当
    const activeVersionAssignments = r
      .filter(
        "daily_assignments",
        (da) => da.schedule_version_id === activeVersion.id
      )
      .sort((a, b) =>
        String(a.target_date).localeCompare(String(b.target_date))
      );

    const assignedStaffIds = new Set(
      activeVersionAssignments.map((da) => String(da.staff_id))
    );

    // セグメントを daily_assignment_id ごとにまとめる
    const activeDaIds = new Set(activeVersionAssignments.map((da) => da.id));
    const segmentsByDaId = new Map<string, EvalSegment[]>();
    for (const seg of r.filter("assignment_segments", (s) =>
      activeDaIds.has(String(s.daily_assignment_id))
    )) {
      const daId = String(seg.daily_assignment_id);
      const list = segmentsByDaId.get(daId) ?? [];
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
      segmentsByDaId.set(daId, list);
    }
    for (const list of segmentsByDaId.values()) {
      list.sort((a, b) => a.start_minute - b.start_minute);
    }

    const assignments: EvalDailyAssignment[] = activeVersionAssignments.map(
      (da) => ({
        id: da.id,
        staff_id: String(da.staff_id),
        target_date: String(da.target_date),
        primary_attendance_type_id:
          (da.primary_attendance_type_id as string | null) ?? null,
        display_symbol: String(da.display_symbol ?? ""),
        is_locked: Boolean(da.is_locked),
        source: da.source as EvalDailyAssignment["source"],
        note: String(da.note ?? ""),
        segments: segmentsByDaId.get(da.id) ?? [],
      })
    );

    // 対象月の在籍スタッフ（在籍履歴にactive/rehiredが対象月と重なるスタッフ OR 当該バージョンに既に割当があるスタッフ）
    const activePeriodStaffIds = new Set<string>();
    for (const ep of r.all("staff_employment_periods")) {
      if (ep.status !== "active" && ep.status !== "rehired") continue;
      const startDate = String(ep.start_date);
      const endDate = ep.end_date == null ? null : String(ep.end_date);
      if (startDate <= monthEnd && (endDate === null || endDate >= monthStart)) {
        activePeriodStaffIds.add(String(ep.staff_id));
      }
    }

    const skillsByStaffId = new Map<string, string[]>();
    for (const ss of r.all("staff_skills")) {
      const sid = String(ss.staff_id);
      const list = skillsByStaffId.get(sid) ?? [];
      list.push(String(ss.skill_id));
      skillsByStaffId.set(sid, list);
    }

    const worksiteStaffRows = r
      .filter(
        "staff",
        (s) =>
          s.worksite_id === params.worksiteId &&
          (activePeriodStaffIds.has(s.id) || assignedStaffIds.has(s.id))
      )
      .sort(
        (a, b) =>
          Number(a.display_order ?? 0) - Number(b.display_order ?? 0) ||
          String(a.staff_code).localeCompare(String(b.staff_code))
      );

    const worksiteAllStaffIds = new Set(
      r
        .filter("staff", (s) => s.worksite_id === params.worksiteId)
        .map((s) => s.id)
    );

    const contractRules = r
      .filter("staff_contract_rules", (cr) =>
        worksiteAllStaffIds.has(String(cr.staff_id))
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
        standard_daily_minutes: Number(cr.standard_daily_minutes ?? 480),
        monthly_work_days_min:
          cr.monthly_work_days_min == null
            ? null
            : Number(cr.monthly_work_days_min),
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
          cr.max_weekly_minutes == null ? null : Number(cr.max_weekly_minutes),
      }));

    const staff: EvalStaffInfo[] = worksiteStaffRows.map((s) => {
      const rule = contractRules.find(
        (cr) =>
          cr.staff_id === s.id &&
          cr.effective_from <= monthEnd &&
          (cr.effective_to === null || cr.effective_to >= monthStart)
      );
      return {
        id: s.id,
        staff_code: String(s.staff_code),
        full_name: String(s.full_name),
        display_name: String(s.display_name),
        department: String(s.department ?? ""),
        job_title: String(s.job_title ?? ""),
        employment_status: String(s.employment_status),
        skill_ids: skillsByStaffId.get(s.id) ?? [],
        contract_rule: rule ?? null,
      };
    });

    // 勤務区分マスタ
    const allWorksiteAttRows = r.filter(
      "attendance_types",
      (a) => a.worksite_id === params.worksiteId
    );
    const attById = new Map(allWorksiteAttRows.map((a) => [a.id, a]));
    const liveAttTypes = allWorksiteAttRows
      .filter((a) => Boolean(a.is_active))
      .sort(
        (a, b) => Number(a.display_priority ?? 0) - Number(b.display_priority ?? 0)
      )
      .map(toEvalAttendanceType);

    // 確定済みバージョンの場合はスナップショットの勤務区分を優先して過去表示を保全
    const snapshotTypes = Array.isArray(activeVersion.attendance_types_snapshot)
      ? activeVersion.attendance_types_snapshot
      : [];
    const attendanceTypes =
      activeVersion.is_finalized && snapshotTypes.length > 0
        ? snapshotTypes
        : liveAttTypes;

    // 勤務テンプレート
    const allTplSegments = r.all("template_segments");
    const shiftTemplates = r
      .filter(
        "shift_templates",
        (t) => t.worksite_id === params.worksiteId && Boolean(t.is_active)
      )
      .sort((a, b) =>
        String(a.created_at ?? "").localeCompare(String(b.created_at ?? ""))
      )
      .map((t) => {
        const segs = allTplSegments
          .filter((ts) => ts.shift_template_id === t.id)
          .sort((a, b) => Number(a.sort_order ?? 0) - Number(b.sort_order ?? 0))
          .map((ts) => {
            const att = attById.get(String(ts.attendance_type_id));
            if (!att) return null;
            return {
              attendance_type_id: String(ts.attendance_type_id),
              start_minute: Number(ts.start_minute),
              end_minute: Number(ts.end_minute),
              break_minutes: Number(ts.break_minutes ?? 0),
              counts_onsite:
                ts.counts_onsite_override != null
                  ? Boolean(ts.counts_onsite_override)
                  : Boolean(att.counts_onsite),
              counts_am: Boolean(att.counts_am),
              counts_pm: Boolean(att.counts_pm),
              counts_mid: Boolean(att.counts_mid),
            };
          })
          .filter((x): x is NonNullable<typeof x> => x !== null);

        return {
          id: t.id,
          code: String(t.code),
          name: String(t.name),
          primary_attendance_type_id:
            (t.primary_attendance_type_id as string | null) ?? null,
          segments: segs,
        };
      });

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
        day_of_week:
          sr.day_of_week == null ? null : Number(sr.day_of_week),
        target_date:
          sr.target_date == null ? null : String(sr.target_date),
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

    // 共通ルール制約
    let commonHard: CommonHardConstraints | null = null;
    if (activeVersion.rule_revision_id) {
      const rev = r.byId("rule_revisions", activeVersion.rule_revision_id);
      commonHard =
        (rev?.hard_constraints_json as CommonHardConstraints | undefined) ??
        null;
    } else {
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
      const latestRev = r
        .filter("rule_revisions", (rv) =>
          commonRuleSetIds.has(String(rv.rule_set_id))
        )
        .sort((a, b) => Number(b.revision_no) - Number(a.revision_no))[0];
      commonHard =
        (latestRev?.hard_constraints_json as CommonHardConstraints | undefined) ??
        null;
    }

    // 拠点時間帯設定
    const ws = r.byId("worksites", params.worksiteId);
    const wsSettings = ws?.settings_json as
      | {
          bands?: {
            AM?: { start_minute: number; end_minute: number };
            MID?: { start_minute: number; end_minute: number };
            PM?: { start_minute: number; end_minute: number };
          };
        }
      | undefined;

    // 特別予定
    const eventAssignsByEventId = new Map<string, string[]>();
    for (const esa of r.all("event_staff_assignments")) {
      const eid = String(esa.event_id);
      const list = eventAssignsByEventId.get(eid) ?? [];
      list.push(String(esa.staff_id));
      eventAssignsByEventId.set(eid, list);
    }
    const events = r
      .filter(
        "events",
        (e) =>
          e.worksite_id === params.worksiteId &&
          String(e.target_date) >= monthStart &&
          String(e.target_date) <= monthEnd
      )
      .sort(
        (a, b) =>
          String(a.target_date).localeCompare(String(b.target_date)) ||
          Number(a.start_minute) - Number(b.start_minute)
      )
      .map((e) => ({
        id: e.id,
        title: String(e.title),
        target_date: String(e.target_date),
        start_minute: Number(e.start_minute),
        end_minute: Number(e.end_minute),
        attendance_type_id: String(e.attendance_type_id),
        counts_as_attendance: Boolean(e.counts_as_attendance),
        counts_work_time: Boolean(e.counts_work_time),
        counts_onsite: Boolean(e.counts_onsite),
        is_fixed: Boolean(e.is_fixed),
        staff_ids: eventAssignsByEventId.get(e.id) ?? [],
      }));

    // 承認済み希望
    const worksiteWindowIds = new Set(
      r
        .filter("request_windows", (rw) => rw.worksite_id === params.worksiteId)
        .map((rw) => rw.id)
    );
    const approvedRequests: EvalApprovedRequest[] = r
      .filter(
        "availability_requests",
        (ar) =>
          worksiteWindowIds.has(String(ar.request_window_id)) &&
          String(ar.target_date) >= monthStart &&
          String(ar.target_date) <= monthEnd &&
          (ar.status === "approved" || ar.status === "partially_approved")
      )
      .map((ar) => ({
        staff_id: String(ar.staff_id),
        target_date: String(ar.target_date),
        request_type: ar.request_type as EvalApprovedRequest["request_type"],
        priority_mode: ar.priority_mode as EvalApprovedRequest["priority_mode"],
        status: ar.status as EvalApprovedRequest["status"],
      }));

    return {
      scheduleMonth,
      versions,
      activeVersion,
      staff,
      attendanceTypes,
      shiftTemplates,
      assignments,
      events,
      approvedRequests,
      staffingRequirements,
      calendarExceptions,
      commonHard,
      bands: wsSettings?.bands,
    };
  });

  const evaluation = evaluateMonthlySchedule({
    year: params.year,
    month: params.month,
    staff: data.staff,
    assignments: data.assignments,
    attendanceTypes: data.attendanceTypes,
    staffingRequirements: data.staffingRequirements,
    calendarExceptions: data.calendarExceptions,
    commonHard: data.commonHard,
    approvedRequests: data.approvedRequests,
    bands: data.bands,
  });

  return {
    scheduleMonth: data.scheduleMonth,
    versions: data.versions,
    activeVersion: data.activeVersion,
    dates,
    staff: data.staff,
    attendanceTypes: data.attendanceTypes,
    shiftTemplates: data.shiftTemplates,
    assignments: data.assignments,
    events: data.events,
    approvedRequests: data.approvedRequests,
    evaluation,
  };
}
