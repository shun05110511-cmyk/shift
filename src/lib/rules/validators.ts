export interface TimeSegmentInput {
  startMinute: number;
  endMinute: number;
  breakMinutes?: number;
  countsOnsite: boolean;
  attendanceTypeCode?: string;
  attendanceTypeName?: string;
}

export interface SegmentSummary {
  totalWorkMinutes: number;
  onsiteMinutes: number;
  offsiteMinutes: number;
  totalBreakMinutes: number;
}

/**
 * 1日内の複数時間帯セグメントに重複がないか検証する。
 * 重複がある場合は日本語エラーメッセージを返す。問題なければ null。
 */
export function validateNonOverlappingSegments(
  segments: Pick<TimeSegmentInput, "startMinute" | "endMinute">[]
): string | null {
  if (segments.length === 0) {
    return "少なくとも1つの時間帯セグメントを設定してください。";
  }

  for (let i = 0; i < segments.length; i++) {
    const s = segments[i];
    if (
      !Number.isInteger(s.startMinute) ||
      !Number.isInteger(s.endMinute) ||
      s.startMinute < 0 ||
      s.endMinute > 1440 ||
      s.startMinute >= s.endMinute
    ) {
      return `時間帯 ${i + 1} の開始時刻と終了時刻の関係が不正です（開始 < 終了、00:00〜24:00）。`;
    }
  }

  const sorted = [...segments].sort((a, b) => a.startMinute - b.startMinute);
  for (let i = 1; i < sorted.length; i++) {
    if (sorted[i].startMinute < sorted[i - 1].endMinute) {
      return `時間帯が重複しています（${formatMinute(sorted[i - 1].startMinute)}〜${formatMinute(
        sorted[i - 1].endMinute
      )} と ${formatMinute(sorted[i].startMinute)}〜${formatMinute(sorted[i].endMinute)}）。重複しないように設定してください。`;
    }
  }
  return null;
}

/**
 * 複数セグメントの勤務時間・院内勤務時間・院外（講座等）時間を分離集計する。
 * 例: 09:00-12:00 院内(3h) + 13:00-16:00 講座(3h) + 16:00-18:00 院内(2h)
 *     -> 勤務扱い 8h / 院内 5h / 院外(講座) 3h
 */
export function summarizeSegments(segments: TimeSegmentInput[]): SegmentSummary {
  let totalWorkMinutes = 0;
  let onsiteMinutes = 0;
  let offsiteMinutes = 0;
  let totalBreakMinutes = 0;

  for (const s of segments) {
    const brk = Math.max(0, s.breakMinutes ?? 0);
    const net = Math.max(0, s.endMinute - s.startMinute - brk);
    totalBreakMinutes += brk;
    totalWorkMinutes += net;
    if (s.countsOnsite) {
      onsiteMinutes += net;
    } else {
      offsiteMinutes += net;
    }
  }

  return {
    totalWorkMinutes,
    onsiteMinutes,
    offsiteMinutes,
    totalBreakMinutes,
  };
}

export function formatMinute(minute: number | null | undefined): string {
  if (minute === null || minute === undefined || Number.isNaN(minute)) {
    return "";
  }
  const hh = String(Math.floor(minute / 60)).padStart(2, "0");
  const mm = String(minute % 60).padStart(2, "0");
  return `${hh}:${mm}`;
}

export function parseTimeToMinute(hhmm: string | null | undefined): number | null {
  if (!hhmm || !hhmm.trim()) return null;
  const match = /^(\d{1,2}):(\d{2})$/.exec(hhmm.trim());
  if (!match) return null;
  const h = Number(match[1]);
  const m = Number(match[2]);
  if (h < 0 || h > 24 || m < 0 || m > 59) return null;
  const total = h * 60 + m;
  if (total > 1440) return null;
  return total;
}

export interface CommonHardConstraints {
  min_daily_headcount?: number;
  recommended_daily_headcount?: number;
  max_daily_minutes?: number;
  max_weekly_minutes?: number;
  monthly_work_days_min?: number;
  monthly_work_days_max?: number;
  monthly_holidays_min?: number;
  max_consecutive_work_days?: number;
  min_rest_interval_minutes?: number;
  treat_regular_day_off_request_as_hard?: boolean;
  weekend_work_policy?: string;
  holiday_work_policy?: string;
  check_prev_month_consecutive?: boolean;
}

export interface StaffContractRuleInput {
  id?: string;
  effective_from: string;
  effective_to: string | null;
  workable_weekdays: number[];
  fixed_holidays_json: number[];
  standard_daily_minutes: number;
  monthly_work_days_min: number | null;
  monthly_work_days_target: number | null;
  monthly_work_days_max: number | null;
  monthly_holidays_min: number | null;
  max_consecutive_work_days: number | null;
  max_daily_minutes: number | null;
  max_weekly_minutes: number | null;
}

export interface RuleConflictWarning {
  severity: "error" | "warning";
  code: string;
  message: string;
}

/**
 * スタッフ個別ルール内の自己矛盾および共通ルールとの矛盾を検知する。
 */
export function detectStaffRuleConflicts(
  staffRule: StaffContractRuleInput,
  commonHard: CommonHardConstraints | null,
  siblingRules: Pick<StaffContractRuleInput, "id" | "effective_from" | "effective_to">[] = []
): RuleConflictWarning[] {
  const warnings: RuleConflictWarning[] = [];

  // 1. 勤務可能曜日と固定休の重複
  const fixedSet = new Set(staffRule.fixed_holidays_json);
  const overlapDays = staffRule.workable_weekdays.filter((d) => fixedSet.has(d));
  if (overlapDays.length > 0) {
    const names = ["日", "月", "火", "水", "木", "金", "土"];
    warnings.push({
      severity: "error",
      code: "WEEKDAY_FIXED_HOLIDAY_OVERLAP",
      message: `勤務可能曜日と固定休日が重複しています（${overlapDays.map((d) => names[d]).join("・")}曜）。`,
    });
  }

  // 2. 個別ルール内の月間勤務日数上下限の逆転
  if (
    staffRule.monthly_work_days_min !== null &&
    staffRule.monthly_work_days_max !== null &&
    staffRule.monthly_work_days_min > staffRule.monthly_work_days_max
  ) {
    warnings.push({
      severity: "error",
      code: "MONTHLY_DAYS_RANGE_INVALID",
      message: `月間勤務日数の下限（${staffRule.monthly_work_days_min}日）が上限（${staffRule.monthly_work_days_max}日）を超えています。`,
    });
  }

  if (
    staffRule.monthly_work_days_target !== null &&
    staffRule.monthly_work_days_max !== null &&
    staffRule.monthly_work_days_target > staffRule.monthly_work_days_max
  ) {
    warnings.push({
      severity: "warning",
      code: "MONTHLY_TARGET_EXCEEDS_MAX",
      message: `月間勤務日数の目標（${staffRule.monthly_work_days_target}日）が上限（${staffRule.monthly_work_days_max}日）を超えています。`,
    });
  }

  // 3. 同一スタッフの別ルールとの適用期間重複
  for (const other of siblingRules) {
    if (staffRule.id && other.id === staffRule.id) continue;
    const aStart = staffRule.effective_from;
    const aEnd = staffRule.effective_to || "9999-12-31";
    const bStart = other.effective_from;
    const bEnd = other.effective_to || "9999-12-31";
    if (aStart <= bEnd && bStart <= aEnd) {
      warnings.push({
        severity: "warning",
        code: "EFFECTIVE_PERIOD_OVERLAP",
        message: `他の個別条件（${other.effective_from}〜${other.effective_to ?? "終了日なし"}）と適用期間が重複しています。`,
      });
    }
  }

  // 4. 共通ルールとの競合・矛盾チェック
  if (commonHard) {
    if (
      commonHard.max_daily_minutes !== undefined &&
      staffRule.max_daily_minutes !== null &&
      staffRule.max_daily_minutes > commonHard.max_daily_minutes
    ) {
      warnings.push({
        severity: "warning",
        code: "EXCEEDS_COMMON_MAX_DAILY_MINUTES",
        message: `個別の1日最大勤務時間（${staffRule.max_daily_minutes}分）が共通ルール上限（${commonHard.max_daily_minutes}分）を超えています。`,
      });
    }

    if (
      commonHard.max_weekly_minutes !== undefined &&
      staffRule.max_weekly_minutes !== null &&
      staffRule.max_weekly_minutes > commonHard.max_weekly_minutes
    ) {
      warnings.push({
        severity: "warning",
        code: "EXCEEDS_COMMON_MAX_WEEKLY_MINUTES",
        message: `個別の週最大勤務時間（${staffRule.max_weekly_minutes}分）が共通ルール上限（${commonHard.max_weekly_minutes}分）を超えています。`,
      });
    }

    if (
      commonHard.max_consecutive_work_days !== undefined &&
      staffRule.max_consecutive_work_days !== null &&
      staffRule.max_consecutive_work_days > commonHard.max_consecutive_work_days
    ) {
      warnings.push({
        severity: "warning",
        code: "EXCEEDS_COMMON_MAX_CONSECUTIVE",
        message: `個別の最大連続勤務日数（${staffRule.max_consecutive_work_days}日）が共通ルール上限（${commonHard.max_consecutive_work_days}日）を超えています。`,
      });
    }

    if (
      commonHard.monthly_work_days_min !== undefined &&
      staffRule.monthly_work_days_max !== null &&
      staffRule.monthly_work_days_max < commonHard.monthly_work_days_min
    ) {
      warnings.push({
        severity: "warning",
        code: "BELOW_COMMON_MIN_WORK_DAYS",
        message: `個別の月間勤務上限（${staffRule.monthly_work_days_max}日）が共通ルールの最低勤務日数（${commonHard.monthly_work_days_min}日）を下回っています（非常勤等の意図的な設定か確認してください）。`,
      });
    }

    if (
      commonHard.monthly_holidays_min !== undefined &&
      staffRule.monthly_holidays_min !== null &&
      staffRule.monthly_holidays_min < commonHard.monthly_holidays_min
    ) {
      warnings.push({
        severity: "warning",
        code: "BELOW_COMMON_MIN_HOLIDAYS",
        message: `個別の最低休日数（${staffRule.monthly_holidays_min}日）が共通ルール基準（${commonHard.monthly_holidays_min}日）を下回っています。`,
      });
    }
  }

  return warnings;
}

export interface StaffingRequirementRow {
  id: string;
  scope: "common" | "weekday" | "time_slot" | "holiday" | "specific_date";
  day_of_week: number | null;
  target_date: string | null;
  band_code: "ALL" | "AM" | "MID" | "PM" | "CUSTOM";
  start_minute: number | null;
  end_minute: number | null;
  min_headcount: number;
  recommended_headcount: number;
  required_skill_id: string | null;
  required_skill_name?: string | null;
  required_skill_count: number;
  is_hard: boolean;
  is_active: boolean;
}

export interface CalendarExceptionRow {
  id: string;
  target_date: string;
  exception_type:
    | "holiday"
    | "closed"
    | "special_open"
    | "lecture_day"
    | "school_event"
    | "custom_staffing";
  name: string;
  is_closed: boolean;
  notes: string;
}

export interface ResolvedDateRules {
  targetDate: string;
  dayOfWeek: number;
  isClosed: boolean;
  exceptions: CalendarExceptionRow[];
  winningScope: "closed" | "specific_date" | "holiday" | "weekday" | "common" | "none";
  effectiveRequirements: StaffingRequirementRow[];
  timeSlotRequirements: StaffingRequirementRow[];
}

/**
 * 特定日付に適用される必要人数ルールを優先順位に従って解決する。
 * 優先順位: 1.特定日設定 > 2.祝日・特別営業日設定 > 3.曜日別設定 > 4.共通設定
 * ※ スタッフ個別の確定勤務不可等の独立必須条件はここでは上書きしない。
 */
export function resolveStaffingForDate(
  targetDate: string,
  requirements: StaffingRequirementRow[],
  exceptions: CalendarExceptionRow[]
): ResolvedDateRules {
  const [y, m, d] = targetDate.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  const dayOfWeek = dt.getUTCDay();

  const activeReqs = requirements.filter((r) => r.is_active);
  const dateExceptions = exceptions.filter((e) => e.target_date === targetDate);
  const isClosed = dateExceptions.some((e) => e.is_closed || e.exception_type === "closed");

  if (isClosed) {
    return {
      targetDate,
      dayOfWeek,
      isClosed: true,
      exceptions: dateExceptions,
      winningScope: "closed",
      effectiveRequirements: [],
      timeSlotRequirements: [],
    };
  }

  const isHolidayOrSpecial = dateExceptions.some(
    (e) => e.exception_type === "holiday" || e.exception_type === "special_open"
  );

  const specificReqs = activeReqs.filter(
    (r) => r.scope === "specific_date" && r.target_date === targetDate
  );
  const holidayReqs = isHolidayOrSpecial
    ? activeReqs.filter((r) => r.scope === "holiday")
    : [];
  const weekdayReqs = activeReqs.filter(
    (r) => r.scope === "weekday" && r.day_of_week === dayOfWeek
  );
  const commonReqs = activeReqs.filter((r) => r.scope === "common");

  // 時間帯別設定（該当曜日指定または全曜日共通）
  const timeSlotRequirements = activeReqs.filter(
    (r) =>
      r.scope === "time_slot" &&
      (r.target_date === targetDate ||
        (r.target_date === null && (r.day_of_week === null || r.day_of_week === dayOfWeek)))
  );

  if (specificReqs.length > 0) {
    return {
      targetDate,
      dayOfWeek,
      isClosed: false,
      exceptions: dateExceptions,
      winningScope: "specific_date",
      effectiveRequirements: specificReqs,
      timeSlotRequirements,
    };
  }
  if (holidayReqs.length > 0) {
    return {
      targetDate,
      dayOfWeek,
      isClosed: false,
      exceptions: dateExceptions,
      winningScope: "holiday",
      effectiveRequirements: holidayReqs,
      timeSlotRequirements,
    };
  }
  if (weekdayReqs.length > 0) {
    return {
      targetDate,
      dayOfWeek,
      isClosed: false,
      exceptions: dateExceptions,
      winningScope: "weekday",
      effectiveRequirements: weekdayReqs,
      timeSlotRequirements,
    };
  }
  if (commonReqs.length > 0) {
    return {
      targetDate,
      dayOfWeek,
      isClosed: false,
      exceptions: dateExceptions,
      winningScope: "common",
      effectiveRequirements: commonReqs,
      timeSlotRequirements,
    };
  }

  return {
    targetDate,
    dayOfWeek,
    isClosed: false,
    exceptions: dateExceptions,
    winningScope: "none",
    effectiveRequirements: [],
    timeSlotRequirements,
  };
}
