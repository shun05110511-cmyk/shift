import {
  resolveStaffingForDate,
  validateNonOverlappingSegments,
  type CalendarExceptionRow,
  type CommonHardConstraints,
  type StaffingRequirementRow,
} from "../rules/validators";
import { formatMinute } from "../rules/validators";
import type { PriorityMode, RequestStatus, RequestType } from "../requests/constants";

export interface EvalAttendanceType {
  id: string;
  code: string;
  name: string;
  excel_symbol: string;
  bg_color: string;
  text_color: string;
  default_start_minute: number | null;
  default_end_minute: number | null;
  default_break_minutes: number;
  work_day_count_mode: "full" | "half" | "none" | "custom";
  work_day_count_value: number;
  work_time_count_mode: "actual" | "standard" | "none";
  counts_onsite: boolean;
  counts_am: boolean;
  counts_pm: boolean;
  counts_mid: boolean;
  is_leave_type: boolean;
}

export interface EvalSegment {
  id?: string;
  attendance_type_id: string;
  event_id?: string | null;
  start_minute: number;
  end_minute: number;
  break_minutes: number;
  counts_work_day: boolean;
  counts_work_time: boolean;
  counts_onsite: boolean;
  counts_am: boolean;
  counts_pm: boolean;
  counts_mid: boolean;
  is_locked: boolean;
}

export interface EvalDailyAssignment {
  id?: string;
  staff_id: string;
  target_date: string;
  primary_attendance_type_id: string | null;
  display_symbol: string;
  is_locked: boolean;
  source: "solver" | "manual" | "event" | "leave";
  note: string;
  segments: EvalSegment[];
}

export interface EvalStaffInfo {
  id: string;
  staff_code: string;
  full_name: string;
  display_name: string;
  department: string;
  job_title: string;
  employment_status: string;
  skill_ids: string[];
  contract_rule?: {
    workable_weekdays: number[];
    fixed_holidays_json: number[];
    standard_daily_minutes: number;
    monthly_work_days_min: number | null;
    monthly_work_days_max: number | null;
    monthly_holidays_min: number | null;
    max_consecutive_work_days: number | null;
    max_daily_minutes: number | null;
    max_weekly_minutes: number | null;
  } | null;
  prev_month_consecutive_days?: number;
}

export interface EvalApprovedRequest {
  staff_id: string;
  target_date: string;
  request_type: RequestType;
  priority_mode: PriorityMode;
  status: RequestStatus;
}

export interface DailyStaffingRow {
  date: string;
  dayOfWeek: number;
  isClosed: boolean;
  isHoliday: boolean;
  exceptionNames: string[];
  amCount: number;
  midCount: number;
  pmCount: number;
  /** 当日院内勤務の実人数（同一スタッフがAM+PM兼務しても1名） */
  uniqueOnsiteCount: number;
  /** 帯別延べ人数（AM + 中行 + PM） */
  grossBandCount: number;
  requiredMinHeadcount: number;
  requiredRecommendedHeadcount: number;
  shortageCount: number;
  amRequired: number;
  midRequired: number;
  pmRequired: number;
  amShortage: number;
  midShortage: number;
  pmShortage: number;
}

export interface TimeSlotCheckRow {
  date: string;
  label: string;
  startMinute: number;
  endMinute: number;
  requiredHeadcount: number;
  actualOnsiteCount: number;
  shortageCount: number;
  requiredSkillName: string | null;
  requiredSkillCount: number;
  actualSkillCount: number;
  skillShortageCount: number;
  isHard: boolean;
}

export interface StaffMonthlySummary {
  staffId: string;
  staffCode: string;
  fullName: string;
  displayName: string;
  jobTitle: string;
  workDays: number;
  offDays: number;
  paidLeaveDays: number;
  amCount: number;
  midCount: number;
  pmCount: number;
  lectureCount: number;
  deemedWorkDays: number;
  totalWorkMinutes: number;
  onsiteMinutes: number;
  offsiteMinutes: number;
  maxConsecutiveWorkDays: number;
}

export interface ScheduleViolation {
  severity: "error" | "warning";
  code: string;
  date?: string;
  staffId?: string;
  staffName?: string;
  message: string;
}

export interface ScheduleEvaluationResult {
  daysInMonth: number;
  dailyRows: DailyStaffingRow[];
  timeSlotChecks: TimeSlotCheckRow[];
  staffSummaries: StaffMonthlySummary[];
  violations: ScheduleViolation[];
  metrics: {
    totalShortageDays: number;
    totalSkillShortages: number;
    errorCount: number;
    warningCount: number;
    approvedRequestCount: number;
    fulfilledRequestCount: number;
    requestFulfillmentRate: number;
  };
}

export function getMonthDates(year: number, month: number): string[] {
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const dates: string[] = [];
  for (let d = 1; d <= daysInMonth; d++) {
    dates.push(
      `${year}-${String(month).padStart(2, "0")}-${String(d).padStart(2, "0")}`
    );
  }
  return dates;
}

export function evaluateMonthlySchedule(input: {
  year: number;
  month: number;
  staff: EvalStaffInfo[];
  assignments: EvalDailyAssignment[];
  attendanceTypes: EvalAttendanceType[];
  staffingRequirements: StaffingRequirementRow[];
  calendarExceptions: CalendarExceptionRow[];
  commonHard: CommonHardConstraints | null;
  approvedRequests?: EvalApprovedRequest[];
  bands?: {
    AM?: { start_minute: number; end_minute: number };
    MID?: { start_minute: number; end_minute: number };
    PM?: { start_minute: number; end_minute: number };
  };
}): ScheduleEvaluationResult {
  const dates = getMonthDates(input.year, input.month);
  const attById = new Map(input.attendanceTypes.map((a) => [a.id, a]));
  const staffById = new Map(input.staff.map((s) => [s.id, s]));

  // Map: `${staffId}|${date}` -> assignment
  const assignMap = new Map<string, EvalDailyAssignment>();
  for (const a of input.assignments) {
    assignMap.set(`${a.staff_id}|${a.target_date}`, a);
  }

  const dailyRows: DailyStaffingRow[] = [];
  const timeSlotChecks: TimeSlotCheckRow[] = [];
  const violations: ScheduleViolation[] = [];

  const bandBounds = {
    AM: input.bands?.AM ?? { start_minute: 540, end_minute: 720 },
    MID: input.bands?.MID ?? { start_minute: 720, end_minute: 900 },
    PM: input.bands?.PM ?? { start_minute: 900, end_minute: 1080 },
  };

  // 日別集計・時間帯別チェック
  for (const date of dates) {
    const resolved = resolveStaffingForDate(
      date,
      input.staffingRequirements,
      input.calendarExceptions
    );
    const isHoliday = resolved.exceptions.some((e) => e.exception_type === "holiday");

    const amStaffSet = new Set<string>();
    const midStaffSet = new Set<string>();
    const pmStaffSet = new Set<string>();
    const onsiteStaffSet = new Set<string>();

    // 各スタッフの当日セグメントを収集（時間帯チェック用）
    const onsiteStaffSegments: { staff: EvalStaffInfo; segments: EvalSegment[] }[] = [];

    for (const st of input.staff) {
      const a = assignMap.get(`${st.id}|${date}`);
      if (!a) continue;

      // セグメント重複検証（必須テスト#15: 同一スタッフ同時間帯二重割当防止）
      if (a.segments.length > 1) {
        const overlapErr = validateNonOverlappingSegments(
          a.segments.map((s) => ({
            startMinute: s.start_minute,
            endMinute: s.end_minute,
          }))
        );
        if (overlapErr) {
          violations.push({
            severity: "error",
            code: "SEGMENT_TIME_OVERLAP",
            date,
            staffId: st.id,
            staffName: st.full_name,
            message: `${date} ${st.full_name}: ${overlapErr}`,
          });
        }
      }

      const onsiteSegs = a.segments.filter((s) => s.counts_onsite);
      if (onsiteSegs.length > 0) {
        // 同一スタッフがAM+PM兼務しても Set により 1名として集計（必須テスト#17）
        onsiteStaffSet.add(st.id);
        onsiteStaffSegments.push({ staff: st, segments: onsiteSegs });
      }
      for (const s of a.segments) {
        if (s.counts_onsite && s.counts_am) amStaffSet.add(st.id);
        if (s.counts_onsite && s.counts_mid) midStaffSet.add(st.id);
        if (s.counts_onsite && s.counts_pm) pmStaffSet.add(st.id);
      }

      // 1日最大勤務時間チェック
      const dailyWorkMin = a.segments.reduce((acc, s) => {
        if (!s.counts_work_time) return acc;
        return acc + Math.max(0, s.end_minute - s.start_minute - s.break_minutes);
      }, 0);
      const maxDailyLimit =
        st.contract_rule?.max_daily_minutes ?? input.commonHard?.max_daily_minutes ?? null;
      if (maxDailyLimit !== null && dailyWorkMin > maxDailyLimit) {
        violations.push({
          severity: "error",
          code: "DAILY_MAX_MINUTES_EXCEEDED",
          date,
          staffId: st.id,
          staffName: st.full_name,
          message: `${date} ${st.full_name}: 1日勤務時間（${dailyWorkMin}分）が上限（${maxDailyLimit}分）を超過しています。`,
        });
      }

      // 固定休日への勤務割当チェック
      const isWorkingToday = a.segments.some((s) => s.counts_work_day || s.counts_onsite);
      if (isWorkingToday && st.contract_rule?.fixed_holidays_json?.includes(resolved.dayOfWeek)) {
        violations.push({
          severity: "warning",
          code: "FIXED_HOLIDAY_VIOLATION",
          date,
          staffId: st.id,
          staffName: st.full_name,
          message: `${date} ${st.full_name}: 個別ルールの固定休日に勤務が割り当てられています。`,
        });
      }
    }

    // 必要人数集計（帯別・終日）
    let amReq = 0;
    let midReq = 0;
    let pmReq = 0;
    let allReqMin = 0;
    let allReqRec = 0;

    if (!resolved.isClosed) {
      let hasExplicitAll = false;
      for (const r of resolved.effectiveRequirements) {
        if (r.band_code === "AM") amReq = Math.max(amReq, r.min_headcount);
        if (r.band_code === "MID") midReq = Math.max(midReq, r.min_headcount);
        if (r.band_code === "PM") pmReq = Math.max(pmReq, r.min_headcount);
        if (r.band_code === "ALL") {
          hasExplicitAll = true;
          allReqMin = Math.max(allReqMin, r.min_headcount);
          allReqRec = Math.max(allReqRec, r.recommended_headcount);
        }
      }
      if (resolved.effectiveRequirements.length > 0) {
        // 特定日・祝日・曜日別・共通の明示設定がある場合はそれを優先（日曜0名等を共通最低人数で上書きしない）
        allReqMin = Math.max(allReqMin, amReq, midReq, pmReq);
        if (!hasExplicitAll) {
          allReqRec = Math.max(
            allReqMin,
            ...resolved.effectiveRequirements.map((r) => r.recommended_headcount)
          );
        } else {
          allReqRec = Math.max(allReqMin, allReqRec);
        }
      } else {
        allReqMin = input.commonHard?.min_daily_headcount ?? 0;
        allReqRec = Math.max(
          allReqMin,
          input.commonHard?.recommended_daily_headcount ?? allReqMin
        );
      }

      // 帯別＆時間帯別同時配置・資格者数チェック（必須テスト#14, #16）
      const checksToRun: {
        label: string;
        startMinute: number;
        endMinute: number;
        req: StaffingRequirementRow;
      }[] = [];

      for (const r of resolved.effectiveRequirements) {
        if (r.band_code === "AM") {
          checksToRun.push({
            label: `AM (${formatMinute(bandBounds.AM.start_minute)}〜${formatMinute(bandBounds.AM.end_minute)})`,
            startMinute: bandBounds.AM.start_minute,
            endMinute: bandBounds.AM.end_minute,
            req: r,
          });
        } else if (r.band_code === "MID") {
          checksToRun.push({
            label: `中行 (${formatMinute(bandBounds.MID.start_minute)}〜${formatMinute(bandBounds.MID.end_minute)})`,
            startMinute: bandBounds.MID.start_minute,
            endMinute: bandBounds.MID.end_minute,
            req: r,
          });
        } else if (r.band_code === "PM") {
          checksToRun.push({
            label: `PM (${formatMinute(bandBounds.PM.start_minute)}〜${formatMinute(bandBounds.PM.end_minute)})`,
            startMinute: bandBounds.PM.start_minute,
            endMinute: bandBounds.PM.end_minute,
            req: r,
          });
        }
      }

      for (const r of resolved.timeSlotRequirements) {
        if (r.start_minute !== null && r.end_minute !== null) {
          checksToRun.push({
            label: `${formatMinute(r.start_minute)}〜${formatMinute(r.end_minute)}`,
            startMinute: r.start_minute,
            endMinute: r.end_minute,
            req: r,
          });
        }
      }

      for (const chk of checksToRun) {
        let actualOnsite = 0;
        let actualSkill = 0;
        for (const item of onsiteStaffSegments) {
          // 時間帯と重なる院内勤務セグメントが1つ以上あるか
          const covers = item.segments.some(
            (s) => s.start_minute < chk.endMinute && chk.startMinute < s.end_minute
          );
          if (!covers) continue;
          actualOnsite += 1;
          if (
            chk.req.required_skill_id &&
            item.staff.skill_ids.includes(chk.req.required_skill_id)
          ) {
            actualSkill += 1;
          }
        }
        const shortage = Math.max(0, chk.req.min_headcount - actualOnsite);
        const skillShortage =
          chk.req.required_skill_id && chk.req.required_skill_count > 0
            ? Math.max(0, chk.req.required_skill_count - actualSkill)
            : 0;

        timeSlotChecks.push({
          date,
          label: chk.label,
          startMinute: chk.startMinute,
          endMinute: chk.endMinute,
          requiredHeadcount: chk.req.min_headcount,
          actualOnsiteCount: actualOnsite,
          shortageCount: shortage,
          requiredSkillName: chk.req.required_skill_name ?? null,
          requiredSkillCount: chk.req.required_skill_count,
          actualSkillCount: actualSkill,
          skillShortageCount: skillShortage,
          isHard: chk.req.is_hard,
        });

        if (shortage > 0) {
          violations.push({
            severity: chk.req.is_hard ? "error" : "warning",
            code: "HEADCOUNT_SHORTAGE",
            date,
            message: `${date} ${chk.label}: 必要人数 ${chk.req.min_headcount}名，配置人数 ${actualOnsite}名，不足 ${shortage}名`,
          });
        }
        if (skillShortage > 0) {
          violations.push({
            severity: chk.req.is_hard ? "error" : "warning",
            code: "SKILL_SHORTAGE",
            date,
            message: `${date} ${chk.label}: 必要資格「${chk.req.required_skill_name || "資格者"}」${chk.req.required_skill_count}名，配置 ${actualSkill}名，不足 ${skillShortage}名`,
          });
        }
      }
    }

    const amCount = amStaffSet.size;
    const midCount = midStaffSet.size;
    const pmCount = pmStaffSet.size;
    const uniqueOnsiteCount = onsiteStaffSet.size;
    const grossBandCount = amCount + midCount + pmCount;

    const amShortage = resolved.isClosed ? 0 : Math.max(0, amReq - amCount);
    const midShortage = resolved.isClosed ? 0 : Math.max(0, midReq - midCount);
    const pmShortage = resolved.isClosed ? 0 : Math.max(0, pmReq - pmCount);
    const shortageCount = resolved.isClosed
      ? 0
      : Math.max(0, allReqMin - uniqueOnsiteCount);

    dailyRows.push({
      date,
      dayOfWeek: resolved.dayOfWeek,
      isClosed: resolved.isClosed,
      isHoliday,
      exceptionNames: resolved.exceptions.map((e) => e.name),
      amCount,
      midCount,
      pmCount,
      uniqueOnsiteCount,
      grossBandCount,
      requiredMinHeadcount: resolved.isClosed ? 0 : allReqMin,
      requiredRecommendedHeadcount: resolved.isClosed ? 0 : allReqRec,
      shortageCount,
      amRequired: amReq,
      midRequired: midReq,
      pmRequired: pmReq,
      amShortage,
      midShortage,
      pmShortage,
    });
  }

  // スタッフ別月間集計 & 連続勤務チェック
  const staffSummaries: StaffMonthlySummary[] = [];
  for (const st of input.staff) {
    let workDays = 0;
    let offDays = 0;
    let paidLeaveDays = 0;
    let amCount = 0;
    let midCount = 0;
    let pmCount = 0;
    let lectureCount = 0;
    let deemedWorkDays = 0;
    let totalWorkMinutes = 0;
    let onsiteMinutes = 0;
    let offsiteMinutes = 0;
    let curConsec = st.prev_month_consecutive_days ?? 0;
    let maxConsec = curConsec;

    const maxConsecLimit =
      st.contract_rule?.max_consecutive_work_days ??
      input.commonHard?.max_consecutive_work_days ??
      null;

    for (const date of dates) {
      const a = assignMap.get(`${st.id}|${date}`);
      const primaryType = a?.primary_attendance_type_id
        ? attById.get(a.primary_attendance_type_id)
        : undefined;

      if (!a || (!primaryType && a.segments.length === 0)) {
        curConsec = 0;
        continue;
      }

      const isLeave =
        primaryType?.is_leave_type === true &&
        a.segments.every((s) => !s.counts_work_day && !s.counts_onsite);

      if (primaryType?.code === "PAID_LEAVE") {
        paidLeaveDays += 1;
        offDays += 1;
        curConsec = 0;
        continue;
      }

      if (isLeave) {
        offDays += 1;
        curConsec = 0;
        continue;
      }

      // 勤務日カウント
      const dayVal = primaryType ? primaryType.work_day_count_value : 1;
      const hasWorkSeg = a.segments.some((s) => s.counts_work_day || s.counts_onsite);
      if (hasWorkSeg || dayVal > 0) {
        workDays += dayVal > 0 ? dayVal : 1;
        curConsec += 1;
        if (curConsec > maxConsec) maxConsec = curConsec;
      } else {
        curConsec = 0;
      }

      if (a.segments.some((s) => s.counts_onsite && s.counts_am)) amCount += 1;
      if (a.segments.some((s) => s.counts_onsite && s.counts_mid)) midCount += 1;
      if (a.segments.some((s) => s.counts_onsite && s.counts_pm)) pmCount += 1;

      if (
        primaryType?.code === "LECTURE" ||
        a.segments.some((s) => attById.get(s.attendance_type_id)?.code === "LECTURE")
      ) {
        lectureCount += 1;
      }
      if (
        primaryType?.code === "DEEMED_WORK" ||
        a.segments.some((s) => attById.get(s.attendance_type_id)?.code === "DEEMED_WORK")
      ) {
        deemedWorkDays += 1;
      }

      for (const s of a.segments) {
        if (!s.counts_work_time) continue;
        const net = Math.max(0, s.end_minute - s.start_minute - s.break_minutes);
        totalWorkMinutes += net;
        if (s.counts_onsite) onsiteMinutes += net;
        else offsiteMinutes += net;
      }
    }

    if (maxConsecLimit !== null && maxConsec > maxConsecLimit) {
      violations.push({
        severity: "error",
        code: "MAX_CONSECUTIVE_DAYS_EXCEEDED",
        staffId: st.id,
        staffName: st.full_name,
        message: `${st.full_name}: 最大連続勤務日数（${maxConsec}日）が上限（${maxConsecLimit}日）を超過しています。`,
      });
    }

    staffSummaries.push({
      staffId: st.id,
      staffCode: st.staff_code,
      fullName: st.full_name,
      displayName: st.display_name,
      jobTitle: st.job_title,
      workDays: Number(workDays.toFixed(2)),
      offDays,
      paidLeaveDays,
      amCount,
      midCount,
      pmCount,
      lectureCount,
      deemedWorkDays,
      totalWorkMinutes,
      onsiteMinutes,
      offsiteMinutes,
      maxConsecutiveWorkDays: maxConsec,
    });
  }

  // 承認済み希望休・確定休暇との照合（未承認は対象外）
  let approvedRequestCount = 0;
  let fulfilledRequestCount = 0;
  for (const req of input.approvedRequests ?? []) {
    if (req.status !== "approved" && req.status !== "partially_approved") continue;
    const st = staffById.get(req.staff_id);
    if (!st) continue;
    approvedRequestCount += 1;
    const a = assignMap.get(`${req.staff_id}|${req.target_date}`);
    const primaryType = a?.primary_attendance_type_id
      ? attById.get(a.primary_attendance_type_id)
      : undefined;
    const isWorking =
      Boolean(a) &&
      (a!.segments.some((s) => s.counts_work_day || s.counts_onsite) ||
        (primaryType && !primaryType.is_leave_type));

    const isOffReq =
      req.request_type === "day_off" ||
      req.request_type === "unavailable_all_day" ||
      req.request_type === "paid_leave";

    if (isOffReq) {
      if (!isWorking) {
        fulfilledRequestCount += 1;
      } else {
        const isHard =
          req.request_type === "paid_leave" || req.priority_mode === "hard_mandatory";
        violations.push({
          severity: isHard ? "error" : "warning",
          code: isHard ? "APPROVED_LEAVE_VIOLATION" : "REQUEST_UNFULFILLED",
          date: req.target_date,
          staffId: st.id,
          staffName: st.full_name,
          message: isHard
            ? `${req.target_date} ${st.full_name}: 確定済み休暇・勤務不可日に勤務が割り当てられています。`
            : `${req.target_date} ${st.full_name}: 希望休が未反映です。`,
        });
      }
    } else {
      fulfilledRequestCount += 1;
    }
  }

  const totalShortageDays = dailyRows.filter(
    (d) => d.shortageCount > 0 || d.amShortage > 0 || d.midShortage > 0 || d.pmShortage > 0
  ).length;
  const totalSkillShortages = timeSlotChecks.filter((t) => t.skillShortageCount > 0).length;

  return {
    daysInMonth: dates.length,
    dailyRows,
    timeSlotChecks,
    staffSummaries,
    violations,
    metrics: {
      totalShortageDays,
      totalSkillShortages,
      errorCount: violations.filter((v) => v.severity === "error").length,
      warningCount: violations.filter((v) => v.severity === "warning").length,
      approvedRequestCount,
      fulfilledRequestCount,
      requestFulfillmentRate:
        approvedRequestCount > 0
          ? Math.round((fulfilledRequestCount / approvedRequestCount) * 100)
          : 100,
    },
  };
}
