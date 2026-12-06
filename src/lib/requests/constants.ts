export const REQUEST_TYPES = [
  "day_off",
  "unavailable_all_day",
  "prefer_work",
  "prefer_am",
  "prefer_pm",
  "prefer_full",
  "unavailable_am",
  "unavailable_pm",
  "available_time_window_only",
  "paid_leave",
] as const;

export type RequestType = (typeof REQUEST_TYPES)[number];

export const REQUEST_STATUSES = [
  "draft",
  "submitted",
  "approved",
  "partially_approved",
  "returned",
  "rejected",
] as const;

export type RequestStatus = (typeof REQUEST_STATUSES)[number];

export type PriorityMode = "hard_mandatory" | "soft_preferred";

export interface RequestTypeMeta {
  code: RequestType;
  label: string;
  shortLabel: string;
  category: "off" | "work" | "partial";
  requiresTimeWindow: boolean;
  countsTowardDayOffLimit: boolean;
  defaultPriorityMode: PriorityMode;
  badgeClass: string;
}

export const REQUEST_TYPE_CATALOG: RequestTypeMeta[] = [
  {
    code: "day_off",
    label: "休み希望",
    shortLabel: "希休",
    category: "off",
    requiresTimeWindow: false,
    countsTowardDayOffLimit: true,
    defaultPriorityMode: "soft_preferred",
    badgeClass: "bg-pink-100 text-pink-800 border-pink-200",
  },
  {
    code: "unavailable_all_day",
    label: "絶対に勤務できない日",
    shortLabel: "不可",
    category: "off",
    requiresTimeWindow: false,
    countsTowardDayOffLimit: true,
    defaultPriorityMode: "hard_mandatory",
    badgeClass: "bg-rose-100 text-rose-800 border-rose-200",
  },
  {
    code: "paid_leave",
    label: "有給休暇希望",
    shortLabel: "有休",
    category: "off",
    requiresTimeWindow: false,
    countsTowardDayOffLimit: false,
    defaultPriorityMode: "hard_mandatory",
    badgeClass: "bg-emerald-100 text-emerald-800 border-emerald-200",
  },
  {
    code: "prefer_work",
    label: "出勤希望日",
    shortLabel: "出希",
    category: "work",
    requiresTimeWindow: false,
    countsTowardDayOffLimit: false,
    defaultPriorityMode: "soft_preferred",
    badgeClass: "bg-sky-100 text-sky-800 border-sky-200",
  },
  {
    code: "prefer_am",
    label: "AM勤務希望",
    shortLabel: "AM希",
    category: "work",
    requiresTimeWindow: false,
    countsTowardDayOffLimit: false,
    defaultPriorityMode: "soft_preferred",
    badgeClass: "bg-cyan-100 text-cyan-800 border-cyan-200",
  },
  {
    code: "prefer_pm",
    label: "PM勤務希望",
    shortLabel: "PM希",
    category: "work",
    requiresTimeWindow: false,
    countsTowardDayOffLimit: false,
    defaultPriorityMode: "soft_preferred",
    badgeClass: "bg-amber-100 text-amber-800 border-amber-200",
  },
  {
    code: "prefer_full",
    label: "終日勤務希望",
    shortLabel: "終日希",
    category: "work",
    requiresTimeWindow: false,
    countsTowardDayOffLimit: false,
    defaultPriorityMode: "soft_preferred",
    badgeClass: "bg-indigo-100 text-indigo-800 border-indigo-200",
  },
  {
    code: "unavailable_am",
    label: "午前勤務不可",
    shortLabel: "AM不可",
    category: "partial",
    requiresTimeWindow: false,
    countsTowardDayOffLimit: false,
    defaultPriorityMode: "hard_mandatory",
    badgeClass: "bg-orange-100 text-orange-800 border-orange-200",
  },
  {
    code: "unavailable_pm",
    label: "午後勤務不可",
    shortLabel: "PM不可",
    category: "partial",
    requiresTimeWindow: false,
    countsTowardDayOffLimit: false,
    defaultPriorityMode: "hard_mandatory",
    badgeClass: "bg-orange-100 text-orange-800 border-orange-200",
  },
  {
    code: "available_time_window_only",
    label: "指定時間帯のみ勤務可能",
    shortLabel: "時間指定",
    category: "partial",
    requiresTimeWindow: true,
    countsTowardDayOffLimit: false,
    defaultPriorityMode: "hard_mandatory",
    badgeClass: "bg-purple-100 text-purple-800 border-purple-200",
  },
];

export const REQUEST_TYPE_MAP: Record<RequestType, RequestTypeMeta> =
  Object.fromEntries(REQUEST_TYPE_CATALOG.map((m) => [m.code, m])) as Record<
    RequestType,
    RequestTypeMeta
  >;

export const REQUEST_STATUS_META: Record<
  RequestStatus | "unsubmitted",
  { label: string; badgeClass: string }
> = {
  unsubmitted: { label: "未入力", badgeClass: "bg-slate-100 text-slate-600" },
  draft: { label: "下書き保存", badgeClass: "bg-slate-200 text-slate-700" },
  submitted: { label: "提出済み（承認待ち）", badgeClass: "bg-amber-100 text-amber-800" },
  approved: { label: "承認済み", badgeClass: "bg-emerald-100 text-emerald-800" },
  partially_approved: { label: "一部承認", badgeClass: "bg-teal-100 text-teal-800" },
  returned: { label: "差戻し", badgeClass: "bg-orange-100 text-orange-800" },
  rejected: { label: "却下", badgeClass: "bg-rose-100 text-rose-800" },
};

export const PRIORITY_MODE_META: Record<
  PriorityMode,
  { label: string; badgeClass: string }
> = {
  hard_mandatory: {
    label: "必ず守る条件（必須）",
    badgeClass: "bg-rose-100 text-rose-800 border-rose-200",
  },
  soft_preferred: {
    label: "可能な限り優先",
    badgeClass: "bg-sky-100 text-sky-800 border-sky-200",
  },
};

/**
 * 希望がシフト自動作成エンジンでどう扱われるかを厳密に判定する。
 * 重要（必須テスト#5）: 未承認（draft / submitted / returned / rejected）は絶対に確定休暇扱いとしない。
 */
export function classifyRequestForScheduling(req: {
  status: RequestStatus;
  requestType: RequestType;
  priorityMode: PriorityMode;
  treatRegularDayOffAsHard?: boolean;
}): "ignored_unapproved" | "hard_mandatory" | "soft_preferred" {
  if (req.status !== "approved" && req.status !== "partially_approved") {
    return "ignored_unapproved";
  }

  // 承認済み有給休暇・確定勤務不可（hard_mandatory指定）は必ず守る
  if (req.requestType === "paid_leave") {
    return "hard_mandatory";
  }
  if (req.priorityMode === "hard_mandatory") {
    return "hard_mandatory";
  }
  if (req.requestType === "day_off" && req.treatRegularDayOffAsHard) {
    return "hard_mandatory";
  }
  return "soft_preferred";
}

export interface RequestConditionContext {
  targetDate: string;
  requestType: RequestType;
  employmentStatus: string;
  workableWeekdays?: number[];
  fixedHolidays?: number[];
  workableTimeWindows?: Record<string, { mode: string }>;
}

/**
 * 希望内容とスタッフの個別勤務条件との矛盾を検知する。
 */
export function detectRequestConditionConflicts(
  ctx: RequestConditionContext
): string[] {
  const conflicts: string[] = [];
  const [y, m, d] = ctx.targetDate.split("-").map(Number);
  const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  const dowNames = ["日", "月", "火", "水", "木", "金", "土"];
  const meta = REQUEST_TYPE_MAP[ctx.requestType];

  if (ctx.employmentStatus === "retired") {
    conflicts.push("退職済みスタッフの希望です。在籍期間を確認してください。");
  } else if (ctx.employmentStatus === "leave" && meta.category === "work") {
    conflicts.push("休職中スタッフから出勤希望が申請されています。");
  }

  if (meta.category === "work") {
    if (ctx.fixedHolidays && ctx.fixedHolidays.includes(dow)) {
      conflicts.push(
        `個別条件の固定休日（${dowNames[dow]}曜）に対して「${meta.label}」が申請されています。`
      );
    } else if (ctx.workableWeekdays && !ctx.workableWeekdays.includes(dow)) {
      conflicts.push(
        `個別条件の勤務不可曜日（${dowNames[dow]}曜）に対して「${meta.label}」が申請されています。`
      );
    }

    const tw = ctx.workableTimeWindows?.[String(dow)];
    if (tw?.mode === "am_only" && (ctx.requestType === "prefer_pm" || ctx.requestType === "prefer_full")) {
      conflicts.push(
        `${dowNames[dow]}曜は個別条件で「AMのみ勤務可能」ですが「${meta.label}」が申請されています。`
      );
    }
    if (tw?.mode === "pm_only" && (ctx.requestType === "prefer_am" || ctx.requestType === "prefer_full")) {
      conflicts.push(
        `${dowNames[dow]}曜は個別条件で「PMのみ勤務可能」ですが「${meta.label}」が申請されています。`
      );
    }
  }

  return conflicts;
}

export interface DailyConcentrationSummary {
  date: string;
  offCount: number;
  workPreferCount: number;
  partialCount: number;
  totalCount: number;
  isConcentrated: boolean;
  offStaffNames: string[];
}

/**
 * 日付別の希望人数および「希望休が集中している日」を集計する。
 * 下書き・却下は除外し、提出済み・承認済み・一部承認を対象とする。
 */
export function computeDailyConcentration(
  requests: {
    target_date: string;
    request_type: RequestType;
    status: RequestStatus;
    staff_name: string;
  }[],
  activeStaffCount: number
): DailyConcentrationSummary[] {
  const byDate = new Map<string, DailyConcentrationSummary>();
  const threshold = Math.max(2, Math.floor(activeStaffCount * 0.3));

  for (const r of requests) {
    if (r.status === "draft" || r.status === "rejected") continue;
    const meta = REQUEST_TYPE_MAP[r.request_type];
    if (!meta) continue;

    let item = byDate.get(r.target_date);
    if (!item) {
      item = {
        date: r.target_date,
        offCount: 0,
        workPreferCount: 0,
        partialCount: 0,
        totalCount: 0,
        isConcentrated: false,
        offStaffNames: [],
      };
      byDate.set(r.target_date, item);
    }
    item.totalCount += 1;
    if (meta.category === "off") {
      item.offCount += 1;
      if (!item.offStaffNames.includes(r.staff_name)) {
        item.offStaffNames.push(r.staff_name);
      }
    } else if (meta.category === "work") {
      item.workPreferCount += 1;
    } else {
      item.partialCount += 1;
    }
    item.isConcentrated = item.offCount >= threshold;
  }

  return Array.from(byDate.values()).sort((a, b) => a.date.localeCompare(b.date));
}
