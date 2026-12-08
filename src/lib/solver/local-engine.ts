import {
  formatMinute,
  resolveStaffingForDate,
  type StaffingRequirementRow,
} from "../rules/validators";
import { REQUEST_TYPE_MAP } from "../requests/constants";
import type { EvalDailyAssignment, EvalSegment } from "../schedules/evaluator";
import type {
  InfeasibleDiagnostic,
  SolverPayload,
  SolverRequestInput,
  SolverResult,
  SolverStaffInput,
  UnfulfilledRequestItem,
} from "./types";

interface CandidatePattern {
  kind: "locked" | "off" | "leave" | "event" | "work";
  primaryAttendanceTypeId: string | null;
  displaySymbol: string;
  isLocked: boolean;
  source: "solver" | "manual" | "event" | "leave";
  note: string;
  segments: EvalSegment[];
  isWork: boolean;
  workMinutes: number;
  workDayValue: number;
  countsOnsite: boolean;
  countsAm: boolean;
  countsMid: boolean;
  countsPm: boolean;
}

interface DayRequirementCheck {
  label: string;
  startMinute: number;
  endMinute: number;
  minHeadcount: number;
  recommendedHeadcount: number;
  requiredSkillId: string | null;
  requiredSkillName: string | null;
  requiredSkillCount: number;
  isHard: boolean;
}

function getDow(dateStr: string): number {
  const [y, m, d] = dateStr.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

function overlaps(aStart: number, aEnd: number, bStart: number, bEnd: number): boolean {
  return aStart < bEnd && bStart < aEnd;
}

function patternCoversSlot(pat: CandidatePattern, startMin: number, endMin: number): boolean {
  return pat.segments.some(
    (seg) => seg.counts_onsite && overlaps(seg.start_minute, seg.end_minute, startMin, endMin)
  );
}

function buildDayChecks(
  dateStr: string,
  payload: SolverPayload
): { isClosed: boolean; checks: DayRequirementCheck[] } {
  const resolved = resolveStaffingForDate(
    dateStr,
    payload.staffing_requirements,
    payload.calendar_exceptions
  );
  if (resolved.isClosed) return { isClosed: true, checks: [] };

  const checks: DayRequirementCheck[] = [];
  const pushReq = (label: string, startMinute: number, endMinute: number, r: StaffingRequirementRow) => {
    checks.push({
      label,
      startMinute,
      endMinute,
      minHeadcount: r.min_headcount,
      recommendedHeadcount: r.recommended_headcount,
      requiredSkillId: r.required_skill_id,
      requiredSkillName: r.required_skill_name ?? null,
      requiredSkillCount: r.required_skill_count,
      isHard: r.is_hard,
    });
  };

  for (const r of resolved.effectiveRequirements) {
    if (r.band_code === "AM") {
      pushReq("AM", payload.bands.AM.start_minute, payload.bands.AM.end_minute, r);
    } else if (r.band_code === "MID") {
      pushReq("中行", payload.bands.MID.start_minute, payload.bands.MID.end_minute, r);
    } else if (r.band_code === "PM") {
      pushReq("PM", payload.bands.PM.start_minute, payload.bands.PM.end_minute, r);
    } else {
      pushReq("終日", 0, 1440, r);
    }
  }

  for (const r of resolved.timeSlotRequirements) {
    if (r.start_minute !== null && r.end_minute !== null) {
      pushReq(
        `${formatMinute(r.start_minute)}〜${formatMinute(r.end_minute)}`,
        r.start_minute,
        r.end_minute,
        r
      );
    }
  }

  return { isClosed: false, checks };
}

function buildDomainsAndDiagnostics(payload: SolverPayload): {
  domains: Map<string, CandidatePattern[]>; // key = `${staffId}|${date}`
  reqMap: Map<string, SolverRequestInput[]>;
  dayChecksMap: Map<string, { isClosed: boolean; checks: DayRequirementCheck[] }>;
  diagnostics: InfeasibleDiagnostic[];
} {
  const attByCode = new Map(payload.attendance_types.map((a) => [a.code, a]));
  const attById = new Map(payload.attendance_types.map((a) => [a.id, a]));
  const offType =
    attByCode.get("OFF") ?? payload.attendance_types.find((a) => a.is_leave_type);
  const paidLeaveType = attByCode.get("PAID_LEAVE") ?? offType;
  const reqOffType = attByCode.get("REQ_OFF") ?? offType;

  const workTypes = payload.attendance_types.filter(
    (a) =>
      !a.is_leave_type &&
      a.counts_onsite &&
      a.default_start_minute !== null &&
      a.default_end_minute !== null
  );

  const lockedMap = new Map<string, EvalDailyAssignment>();
  for (const a of payload.locked_assignments) {
    if (a.is_locked) lockedMap.set(`${a.staff_id}|${a.target_date}`, a);
  }

  const reqMap = new Map<string, SolverRequestInput[]>();
  for (const r of payload.approved_requests) {
    if (r.status !== "approved" && r.status !== "partially_approved") continue;
    const key = `${r.staff_id}|${r.target_date}`;
    const arr = reqMap.get(key) ?? [];
    arr.push(r);
    reqMap.set(key, arr);
  }

  const eventMap = new Map<string, SolverPayload["events"]>();
  for (const ev of payload.events) {
    if (!ev.is_fixed) continue;
    for (const sid of ev.staff_ids) {
      const key = `${sid}|${ev.target_date}`;
      const arr = eventMap.get(key) ?? [];
      arr.push(ev);
      eventMap.set(key, arr);
    }
  }

  const dayChecksMap = new Map<string, { isClosed: boolean; checks: DayRequirementCheck[] }>();
  for (const dateStr of payload.dates) {
    dayChecksMap.set(dateStr, buildDayChecks(dateStr, payload));
  }

  const treatRegOffHard = Boolean(
    payload.common_hard.treat_regular_day_off_request_as_hard
  );
  const amEnd = payload.bands.AM.end_minute;
  const pmStart = payload.bands.PM.start_minute;

  const domains = new Map<string, CandidatePattern[]>();
  const diagnostics: InfeasibleDiagnostic[] = [];

  if (!offType) {
    diagnostics.push({
      code: "MISSING_OFF_TYPE",
      message: "休み用の勤務区分が設定されていません。",
      suggestion: "勤務区分設定画面で休み区分を有効にしてください。",
    });
    return { domains, reqMap, dayChecksMap, diagnostics };
  }

  for (const st of payload.staff) {
    const activeSet = new Set(st.active_dates);
    const allowedSet = new Set(st.allowed_attendance_type_ids);
    const maxDaily =
      st.max_daily_minutes ?? payload.common_hard.max_daily_minutes ?? 1440;

    for (const dateStr of payload.dates) {
      const key = `${st.id}|${dateStr}`;
      const dow = getDow(dateStr);
      const dayReqs = reqMap.get(key) ?? [];
      const dayEvents = eventMap.get(key) ?? [];
      const locked = lockedMap.get(key);
      const { isClosed } = dayChecksMap.get(dateStr)!;

      // H5: 手動固定セルを厳密に維持（必須テスト#20）
      if (locked) {
        const segs = locked.segments ?? [];
        const workMin = segs.reduce(
          (acc, s) =>
            s.counts_work_time
              ? acc + Math.max(0, s.end_minute - s.start_minute - s.break_minutes)
              : acc,
          0
        );
        const isWork = segs.some((s) => s.counts_work_day || s.counts_onsite);
        domains.set(key, [
          {
            kind: "locked",
            primaryAttendanceTypeId: locked.primary_attendance_type_id,
            displaySymbol: locked.display_symbol,
            isLocked: true,
            source: locked.source,
            note: locked.note,
            segments: segs,
            isWork,
            workMinutes: workMin,
            workDayValue: isWork ? 1 : 0,
            countsOnsite: segs.some((s) => s.counts_onsite),
            countsAm: segs.some((s) => s.counts_onsite && s.counts_am),
            countsMid: segs.some((s) => s.counts_onsite && s.counts_mid),
            countsPm: segs.some((s) => s.counts_onsite && s.counts_pm),
          },
        ]);
        continue;
      }

      // H2: 在籍期間外
      if (!activeSet.has(dateStr)) {
        domains.set(key, [
          {
            kind: "off",
            primaryAttendanceTypeId: offType.id,
            displaySymbol: offType.excel_symbol,
            isLocked: false,
            source: "solver",
            note: "在籍期間外",
            segments: [],
            isWork: false,
            workMinutes: 0,
            workDayValue: 0,
            countsOnsite: false,
            countsAm: false,
            countsMid: false,
            countsPm: false,
          },
        ]);
        continue;
      }

      // H3: 確定有給休暇・確定勤務不可
      const hardLeave = dayReqs.find(
        (r) =>
          r.request_type === "paid_leave" ||
          (r.request_type === "unavailable_all_day" &&
            r.priority_mode === "hard_mandatory") ||
          (r.request_type === "day_off" &&
            (r.priority_mode === "hard_mandatory" || treatRegOffHard))
      );

      if (hardLeave && dayEvents.length > 0) {
        diagnostics.push({
          date: dateStr,
          code: "EVENT_LEAVE_CONFLICT",
          message: `${dateStr} ${st.full_name}：固定特別予定「${dayEvents[0].title}」と確定済み「${
            REQUEST_TYPE_MAP[hardLeave.request_type].label
          }」が競合しています。`,
          suggestion:
            "特別予定の担当スタッフを変更するか、該当日の休暇申請を調整してください。",
        });
      }

      if (hardLeave) {
        const lt =
          hardLeave.request_type === "paid_leave" ? paidLeaveType! : reqOffType!;
        domains.set(key, [
          {
            kind: "leave",
            primaryAttendanceTypeId: lt.id,
            displaySymbol: lt.excel_symbol,
            isLocked: true,
            source: "leave",
            note: REQUEST_TYPE_MAP[hardLeave.request_type].label,
            segments: [],
            isWork: false,
            workMinutes: 0,
            workDayValue: 0,
            countsOnsite: false,
            countsAm: false,
            countsMid: false,
            countsPm: false,
          },
        ]);
        continue;
      }

      // H6: 固定特別予定（講座・研修等）
      if (dayEvents.length > 0) {
        // 同日複数イベント同士の時間重複チェック
        const sortedEvs = [...dayEvents].sort((a, b) => a.start_minute - b.start_minute);
        for (let i = 1; i < sortedEvs.length; i++) {
          if (sortedEvs[i].start_minute < sortedEvs[i - 1].end_minute) {
            diagnostics.push({
              date: dateStr,
              code: "EVENT_OVERLAP",
              message: `${dateStr} ${st.full_name}：固定予定「${sortedEvs[i - 1].title}」と「${sortedEvs[i].title}」の時間帯が重複しています。`,
              suggestion: "特別予定管理画面で時間帯または担当スタッフを調整してください。",
            });
          }
        }

        const evSegs: EvalSegment[] = sortedEvs.map((ev) => ({
          attendance_type_id: ev.attendance_type_id,
          event_id: ev.id,
          start_minute: ev.start_minute,
          end_minute: ev.end_minute,
          break_minutes: 0,
          counts_work_day: ev.counts_as_attendance,
          counts_work_time: ev.counts_work_time,
          counts_onsite: ev.counts_onsite,
          counts_am: false,
          counts_pm: false,
          counts_mid: false,
          is_locked: true,
        }));
        const evAtt = attById.get(sortedEvs[0].attendance_type_id) ?? offType;
        const evWorkMin = evSegs.reduce(
          (acc, s) => (s.counts_work_time ? acc + (s.end_minute - s.start_minute) : acc),
          0
        );

        const cands: CandidatePattern[] = [
          {
            kind: "event",
            primaryAttendanceTypeId: sortedEvs[0].attendance_type_id,
            displaySymbol: evAtt.excel_symbol,
            isLocked: true,
            source: "event",
            note: sortedEvs.map((e) => e.title).join(" / "),
            segments: evSegs,
            isWork: evSegs.some((s) => s.counts_work_day || s.counts_onsite),
            workMinutes: evWorkMin,
            workDayValue: evSegs.some((s) => s.counts_work_day) ? 1 : 0,
            countsOnsite: evSegs.some((s) => s.counts_onsite),
            countsAm: false,
            countsMid: false,
            countsPm: false,
          },
        ];

        // 講座等と重複しない院内勤務枠（例: 午前AM勤務＋午後講座）も候補に追加
        const isFixedHoliday = st.fixed_holidays.includes(dow);
        const isWorkableDow = st.workable_weekdays.includes(dow);
        if (!isClosed && !isFixedHoliday && isWorkableDow) {
          for (const wt of workTypes) {
            if (allowedSet.size > 0 && !allowedSet.has(wt.id)) continue;
            const ws = wt.default_start_minute!;
            const we = wt.default_end_minute!;
            const conflictWithEv = evSegs.some((es) =>
              overlaps(ws, we, es.start_minute, es.end_minute)
            );
            if (conflictWithEv) continue;
            const addMin = Math.max(0, we - ws - wt.default_break_minutes);
            if (evWorkMin + addMin > maxDaily) continue;

            const combinedSegs: EvalSegment[] = [
              ...evSegs,
              {
                attendance_type_id: wt.id,
                event_id: null,
                start_minute: ws,
                end_minute: we,
                break_minutes: wt.default_break_minutes,
                counts_work_day: wt.work_day_count_value > 0,
                counts_work_time: wt.work_time_count_mode !== "none",
                counts_onsite: wt.counts_onsite,
                counts_am: wt.counts_am,
                counts_pm: wt.counts_pm,
                counts_mid: wt.counts_mid,
                is_locked: false,
              },
            ].sort((a, b) => a.start_minute - b.start_minute);

            cands.push({
              kind: "event",
              primaryAttendanceTypeId: sortedEvs[0].attendance_type_id,
              displaySymbol: `${wt.excel_symbol}/${evAtt.excel_symbol}`,
              isLocked: false,
              source: "event",
              note: sortedEvs.map((e) => e.title).join(" / "),
              segments: combinedSegs,
              isWork: true,
              workMinutes: evWorkMin + addMin,
              workDayValue: 1,
              countsOnsite: true,
              countsAm: wt.counts_am,
              countsMid: wt.counts_mid,
              countsPm: wt.counts_pm,
            });
          }
        }

        domains.set(key, cands);
        continue;
      }

      // 通常日：休み候補＋勤務可能区分候補
      const hasSoftOff = dayReqs.some((r) => r.request_type === "day_off");
      const offChoice = hasSoftOff ? reqOffType! : offType;
      const cands: CandidatePattern[] = [
        {
          kind: "off",
          primaryAttendanceTypeId: offChoice.id,
          displaySymbol: offChoice.excel_symbol,
          isLocked: false,
          source: "solver",
          note: "",
          segments: [],
          isWork: false,
          workMinutes: 0,
          workDayValue: 0,
          countsOnsite: false,
          countsAm: false,
          countsMid: false,
          countsPm: false,
        },
      ];

      const isFixedHoliday = st.fixed_holidays.includes(dow);
      const isWorkableDow = st.workable_weekdays.includes(dow);
      const twMode = st.workable_time_windows?.[String(dow)]?.mode ?? "all";

      if (!isClosed && !isFixedHoliday && isWorkableDow) {
        for (const wt of workTypes) {
          if (allowedSet.size > 0 && !allowedSet.has(wt.id)) continue;
          const ws = wt.default_start_minute!;
          const we = wt.default_end_minute!;
          const netMin = Math.max(0, we - ws - wt.default_break_minutes);
          if (netMin > maxDaily) continue;
          if (twMode === "am_only" && we > amEnd) continue;
          if (twMode === "pm_only" && ws < pmStart) continue;

          let blockedByReq = false;
          for (const r of dayReqs) {
            if (r.request_type === "unavailable_am" && overlaps(ws, we, 0, amEnd)) {
              blockedByReq = true;
            }
            if (r.request_type === "unavailable_pm" && overlaps(ws, we, amEnd, 1440)) {
              blockedByReq = true;
            }
            if (
              r.request_type === "available_time_window_only" &&
              r.start_minute !== null &&
              r.end_minute !== null &&
              (ws < r.start_minute || we > r.end_minute)
            ) {
              blockedByReq = true;
            }
          }
          if (blockedByReq) continue;

          cands.push({
            kind: "work",
            primaryAttendanceTypeId: wt.id,
            displaySymbol: wt.excel_symbol,
            isLocked: false,
            source: "solver",
            note: "",
            segments: [
              {
                attendance_type_id: wt.id,
                event_id: null,
                start_minute: ws,
                end_minute: we,
                break_minutes: wt.default_break_minutes,
                counts_work_day: wt.work_day_count_value > 0,
                counts_work_time: wt.work_time_count_mode !== "none",
                counts_onsite: wt.counts_onsite,
                counts_am: wt.counts_am,
                counts_pm: wt.counts_pm,
                counts_mid: wt.counts_mid,
                is_locked: false,
              },
            ],
            isWork: true,
            workMinutes: netMin,
            workDayValue: wt.work_day_count_value,
            countsOnsite: wt.counts_onsite,
            countsAm: wt.counts_am,
            countsMid: wt.counts_mid,
            countsPm: wt.counts_pm,
          });
        }
      }

      domains.set(key, cands);
    }
  }

  // 事前実行可能性診断（各日・各帯・各時間帯・各資格の最大配置可能人数 vs 必須最低人数）
  for (const dateStr of payload.dates) {
    const { isClosed, checks } = dayChecksMap.get(dateStr)!;
    if (isClosed) continue;

    for (const chk of checks) {
      if (!chk.isHard) continue;
      let maxAvail = 0;
      let maxSkilledAvail = 0;
      let fixedHolCnt = 0;
      let leaveCnt = 0;
      let eventOffsiteCnt = 0;

      for (const st of payload.staff) {
        const cands = domains.get(`${st.id}|${dateStr}`) ?? [];
        const canCover = cands.some((p) =>
          patternCoversSlot(p, chk.startMinute, chk.endMinute)
        );
        if (canCover) {
          maxAvail += 1;
          if (chk.requiredSkillId && st.skill_ids.includes(chk.requiredSkillId)) {
            maxSkilledAvail += 1;
          }
        } else {
          if (cands.length === 1 && cands[0].kind === "leave") leaveCnt += 1;
          else if (cands.some((c) => c.kind === "event")) eventOffsiteCnt += 1;
          else if (st.fixed_holidays.includes(getDow(dateStr))) fixedHolCnt += 1;
        }
      }

      if (chk.minHeadcount > maxAvail) {
        const shortage = chk.minHeadcount - maxAvail;
        const causes: string[] = [];
        if (fixedHolCnt > 0) causes.push(`固定休${fixedHolCnt}名`);
        if (leaveCnt > 0) causes.push(`確定休暇${leaveCnt}名`);
        if (eventOffsiteCnt > 0) causes.push(`講座等${eventOffsiteCnt}名`);
        const causeText = causes.length > 0 ? `（${causes.join("，")}）` : "";

        diagnostics.push({
          date: dateStr,
          bandOrSlot: chk.label,
          requiredCount: chk.minHeadcount,
          availableCount: maxAvail,
          shortageCount: shortage,
          code: "INSUFFICIENT_HEADCOUNT",
          message: `${dateStr} ${chk.label}：必要人数${chk.minHeadcount}名，配置可能人数${maxAvail}名，不足${shortage}名${causeText}`,
          suggestion:
            "必要人数の見直し、スタッフの個別固定休・勤務可能時間の調整、または確定休暇／固定予定の調整が必要です。",
        });
      }

      if (
        chk.requiredSkillId &&
        chk.requiredSkillCount > 0 &&
        chk.requiredSkillCount > maxSkilledAvail
      ) {
        const shortage = chk.requiredSkillCount - maxSkilledAvail;
        diagnostics.push({
          date: dateStr,
          bandOrSlot: chk.label,
          requiredCount: chk.requiredSkillCount,
          availableCount: maxSkilledAvail,
          shortageCount: shortage,
          code: "INSUFFICIENT_SKILL",
          message: `${dateStr} ${chk.label}：必要資格「${chk.requiredSkillName || "資格者"}」${chk.requiredSkillCount}名，配置可能人数${maxSkilledAvail}名，不足${shortage}名`,
          suggestion:
            "対象資格を持つスタッフの勤務可能設定または必要資格者数の設定を見直してください。",
        });
      }
    }
  }

  return { domains, reqMap, dayChecksMap, diagnostics };
}

/**
 * 作成前チェック用：実行可能性診断のみを実行して返す
 */
export function diagnoseSolverFeasibility(
  payload: SolverPayload
): InfeasibleDiagnostic[] {
  return buildDomainsAndDiagnostics(payload).diagnostics;
}

/**
 * ローカル決定論的制約充足・最適化エンジン（生成AI不使用・ハード制約厳守）
 * - ハード制約を1つでも満たせない場合は無断緩和せず status = 'infeasible' を返す。
 */
export function solveScheduleLocally(payload: SolverPayload): SolverResult {
  const t0 = Date.now();
  const { domains, reqMap, dayChecksMap, diagnostics } =
    buildDomainsAndDiagnostics(payload);

  if (diagnostics.length > 0) {
    return {
      status: "infeasible",
      engine: "local-cp-exact",
      durationMs: Date.now() - t0,
      objectiveScore: null,
      assignments: [],
      infeasibleDiagnostics: diagnostics,
      unfulfilledRequests: [],
    };
  }

  const numDays = payload.dates.length;
  const numStaff = payload.staff.length;
  const chosen: (CandidatePattern | null)[][] = Array.from({ length: numStaff }, () =>
    Array.from({ length: numDays }, () => null)
  );

  // スタッフごとの動的カウンタ
  const workDaysUsed = new Array<number>(numStaff).fill(0);
  const weekendWorkUsed = new Array<number>(numStaff).fill(0);
  const amUsed = new Array<number>(numStaff).fill(0);
  const pmUsed = new Array<number>(numStaff).fill(0);
  const weekMinutesUsed: number[][] = Array.from({ length: numStaff }, () =>
    Array.from({ length: 6 }, () => 0)
  );

  // 1. まず候補が1つしかないセル（固定セル・確定休暇・在籍外・固定休・休診日）を確定反映
  for (let s = 0; s < numStaff; s++) {
    const st = payload.staff[s];
    for (let d = 0; d < numDays; d++) {
      const dateStr = payload.dates[d];
      const cands = domains.get(`${st.id}|${dateStr}`) ?? [];
      if (cands.length === 1) {
        const pat = cands[0];
        chosen[s][d] = pat;
        if (pat.isWork) {
          workDaysUsed[s] += 1;
          if ([0, 6].includes(getDow(dateStr))) weekendWorkUsed[s] += 1;
          if (pat.countsAm) amUsed[s] += 1;
          if (pat.countsPm) pmUsed[s] += 1;
          weekMinutesUsed[s][Math.floor(d / 7)] += pat.workMinutes;
        }
      }
    }
  }

  function violatesConsecutive(sIdx: number, dIdx: number): boolean {
    const st = payload.staff[sIdx];
    const limit =
      st.max_consecutive_work_days ?? payload.common_hard.max_consecutive_work_days;
    if (!limit) return false;
    // 左方向連続数
    let left = 0;
    for (let k = dIdx - 1; k >= 0; k--) {
      if (chosen[sIdx][k]?.isWork) left += 1;
      else break;
    }
    if (dIdx - left === 0) {
      left += st.prev_month_consecutive_days ?? 0;
    }
    // 右方向連続数
    let right = 0;
    for (let k = dIdx + 1; k < numDays; k++) {
      if (chosen[sIdx][k]?.isWork) right += 1;
      else break;
    }
    return left + 1 + right > limit;
  }

  function canStaffTakePattern(
    sIdx: number,
    dIdx: number,
    pat: CandidatePattern
  ): boolean {
    if (!pat.isWork) return true;
    const st = payload.staff[sIdx];
    const maxDays =
      st.monthly_work_days_max ?? payload.common_hard.monthly_work_days_max;
    if (maxDays !== null && maxDays !== undefined && workDaysUsed[sIdx] + 1 > maxDays) {
      return false;
    }
    const minHol =
      st.monthly_holidays_min ?? payload.common_hard.monthly_holidays_min;
    if (
      minHol !== null &&
      minHol !== undefined &&
      numDays - (workDaysUsed[sIdx] + 1) < minHol
    ) {
      return false;
    }
    const maxWeekly =
      st.max_weekly_minutes ?? payload.common_hard.max_weekly_minutes;
    const wIdx = Math.floor(dIdx / 7);
    if (
      maxWeekly !== null &&
      maxWeekly !== undefined &&
      weekMinutesUsed[sIdx][wIdx] + pat.workMinutes > maxWeekly
    ) {
      return false;
    }
    if (violatesConsecutive(sIdx, dIdx)) return false;
    return true;
  }

  function patternSoftCost(
    sIdx: number,
    dIdx: number,
    pat: CandidatePattern
  ): number {
    const st = payload.staff[sIdx];
    const dateStr = payload.dates[dIdx];
    const w = payload.soft_weights;
    let cost = 0;

    const dayReqs = reqMap.get(`${st.id}|${dateStr}`) ?? [];
    for (const r of dayReqs) {
      if (r.request_type === "day_off" && pat.isWork) {
        cost += w.day_off_request_penalty;
      } else if (r.request_type === "prefer_work" && !pat.isWork) {
        cost += w.work_preference_penalty;
      } else if (r.request_type === "prefer_am" && !pat.countsAm) {
        cost += w.work_preference_penalty;
      } else if (r.request_type === "prefer_pm" && !pat.countsPm) {
        cost += w.work_preference_penalty;
      } else if (
        r.request_type === "prefer_full" &&
        !(pat.countsAm && pat.countsPm)
      ) {
        cost += w.work_preference_penalty;
      }
    }

    if (pat.isWork) {
      // 目標日数超過・公平性ペナルティ
      const target = st.monthly_work_days_target ?? 18;
      if (workDaysUsed[sIdx] >= target) {
        cost += w.monthly_days_deviation_penalty * (workDaysUsed[sIdx] - target + 1);
      } else {
        // 目標未達のスタッフを優先的に起用して均等化
        cost -= Math.min(80, (target - workDaysUsed[sIdx]) * 8);
      }
      if ([0, 6].includes(getDow(dateStr))) {
        cost += weekendWorkUsed[sIdx] * w.weekend_fairness_penalty;
      }
      if (pat.countsAm && !pat.countsPm) {
        cost += amUsed[sIdx] * Math.floor(w.band_fairness_penalty / 4);
      }
      if (pat.countsPm && !pat.countsAm) {
        cost += pmUsed[sIdx] * Math.floor(w.band_fairness_penalty / 4);
      }
      // 連勤抑制（前日が勤務なら少しペナルティ）
      if (dIdx > 0 && chosen[sIdx][dIdx - 1]?.isWork) {
        cost += Math.floor(w.consecutive_work_penalty / 3);
      }
    }
    return cost;
  }

  function applyChoice(sIdx: number, dIdx: number, pat: CandidatePattern) {
    const prev = chosen[sIdx][dIdx];
    const dateStr = payload.dates[dIdx];
    const wIdx = Math.floor(dIdx / 7);
    if (prev?.isWork) {
      workDaysUsed[sIdx] -= 1;
      if ([0, 6].includes(getDow(dateStr))) weekendWorkUsed[sIdx] -= 1;
      if (prev.countsAm) amUsed[sIdx] -= 1;
      if (prev.countsPm) pmUsed[sIdx] -= 1;
      weekMinutesUsed[sIdx][wIdx] -= prev.workMinutes;
    }
    chosen[sIdx][dIdx] = pat;
    if (pat.isWork) {
      workDaysUsed[sIdx] += 1;
      if ([0, 6].includes(getDow(dateStr))) weekendWorkUsed[sIdx] += 1;
      if (pat.countsAm) amUsed[sIdx] += 1;
      if (pat.countsPm) pmUsed[sIdx] += 1;
      weekMinutesUsed[sIdx][wIdx] += pat.workMinutes;
    }
  }

  // 2. 日別処理順を MRV（必要人数に対して配置余裕が少ない日優先）で決定
  const dayOrder = payload.dates
    .map((dateStr, dIdx) => {
      const { isClosed, checks } = dayChecksMap.get(dateStr)!;
      if (isClosed || checks.length === 0) return { dIdx, slack: 999 };
      let minSlack = 999;
      for (const chk of checks) {
        if (!chk.isHard) continue;
        let avail = 0;
        for (let s = 0; s < numStaff; s++) {
          const cands = domains.get(`${payload.staff[s].id}|${dateStr}`) ?? [];
          if (cands.some((p) => patternCoversSlot(p, chk.startMinute, chk.endMinute))) {
            avail += 1;
          }
        }
        minSlack = Math.min(minSlack, avail - chk.minHeadcount);
      }
      return { dIdx, slack: minSlack };
    })
    .sort((a, b) => a.slack - b.slack)
    .map((x) => x.dIdx);

  const runtimeInfeasible: InfeasibleDiagnostic[] = [];

  for (const dIdx of dayOrder) {
    const dateStr = payload.dates[dIdx];
    const { isClosed, checks } = dayChecksMap.get(dateStr)!;

    // まず未確定スタッフには仮で最安候補（通常は休み、出勤希望があれば希望候補）を設定せず、
    // 必要人数・資格者数を満たす最小コスト割当を構築する
    const hardChecks = isClosed ? [] : checks.filter((c) => c.isHard);

    // 必要資格チェックを先に充足させ、続いて必要人数チェックを充足させる
    const orderedChecks = [...hardChecks].sort(
      (a, b) => (b.requiredSkillCount > 0 ? 1 : 0) - (a.requiredSkillCount > 0 ? 1 : 0)
    );

    for (const chk of orderedChecks) {
      // (A) 必要資格者数の充足
      if (chk.requiredSkillId && chk.requiredSkillCount > 0) {
        while (true) {
          let curSkilled = 0;
          for (let s = 0; s < numStaff; s++) {
            const p = chosen[s][dIdx];
            if (
              p &&
              payload.staff[s].skill_ids.includes(chk.requiredSkillId) &&
              patternCoversSlot(p, chk.startMinute, chk.endMinute)
            ) {
              curSkilled += 1;
            }
          }
          if (curSkilled >= chk.requiredSkillCount) break;

          // 未決定またはアップグレード可能（例: AM -> 終日）な有資格スタッフから最小コストの1名を選択
          let best: { sIdx: number; pat: CandidatePattern; cost: number } | null = null;
          for (let s = 0; s < numStaff; s++) {
            const st = payload.staff[s];
            if (!st.skill_ids.includes(chk.requiredSkillId)) continue;
            const cur = chosen[s][dIdx];
            if (cur?.isLocked) continue;
            if (cur && patternCoversSlot(cur, chk.startMinute, chk.endMinute)) continue;

            const cands = domains.get(`${st.id}|${dateStr}`) ?? [];
            for (const pat of cands) {
              if (!patternCoversSlot(pat, chk.startMinute, chk.endMinute)) continue;
              // 既に充足中の別チェックを壊さないこと
              if (cur && cur.isWork) {
                const keepsPrev = orderedChecks.every(
                  (oc) =>
                    !patternCoversSlot(cur, oc.startMinute, oc.endMinute) ||
                    patternCoversSlot(pat, oc.startMinute, oc.endMinute)
                );
                if (!keepsPrev) continue;
              }
              const wasWorking = Boolean(cur?.isWork);
              if (!wasWorking && !canStaffTakePattern(s, dIdx, pat)) continue;
              const c = patternSoftCost(s, dIdx, pat);
              if (!best || c < best.cost) best = { sIdx: s, pat, cost: c };
            }
          }

          if (!best) {
            runtimeInfeasible.push({
              date: dateStr,
              bandOrSlot: chk.label,
              requiredCount: chk.requiredSkillCount,
              availableCount: curSkilled,
              shortageCount: chk.requiredSkillCount - curSkilled,
              code: "SKILL_SHORTAGE_RUNTIME",
              message: `${dateStr} ${chk.label}：必要資格「${chk.requiredSkillName || "資格者"}」${chk.requiredSkillCount}名，割当可能${curSkilled}名，不足${chk.requiredSkillCount - curSkilled}名（連勤上限・週時間上限・月間日数上限により配置不可）`,
              suggestion:
                "資格保有スタッフの連勤上限・月間勤務日数上限・固定休、または必要資格者数を見直してください。",
            });
            break;
          }
          applyChoice(best.sIdx, dIdx, best.pat);
        }
      }

      // (B) 必要最低人数の充足
      while (true) {
        let curCount = 0;
        for (let s = 0; s < numStaff; s++) {
          const p = chosen[s][dIdx];
          if (p && patternCoversSlot(p, chk.startMinute, chk.endMinute)) {
            curCount += 1;
          }
        }
        if (curCount >= chk.minHeadcount) break;

        let best: { sIdx: number; pat: CandidatePattern; cost: number } | null = null;
        for (let s = 0; s < numStaff; s++) {
          const st = payload.staff[s];
          const cur = chosen[s][dIdx];
          if (cur?.isLocked) continue;
          if (cur && patternCoversSlot(cur, chk.startMinute, chk.endMinute)) continue;

          const cands = domains.get(`${st.id}|${dateStr}`) ?? [];
          for (const pat of cands) {
            if (!patternCoversSlot(pat, chk.startMinute, chk.endMinute)) continue;
            if (cur && cur.isWork) {
              const keepsPrev = orderedChecks.every(
                (oc) =>
                  !patternCoversSlot(cur, oc.startMinute, oc.endMinute) ||
                  patternCoversSlot(pat, oc.startMinute, oc.endMinute)
              );
              if (!keepsPrev) continue;
            }
            const wasWorking = Boolean(cur?.isWork);
            if (!wasWorking && !canStaffTakePattern(s, dIdx, pat)) continue;
            // 複数帯の不足を同時にカバーできるパターン（例: 終日）にボーナス
            const multiCoverBonus =
              orderedChecks.filter((oc) =>
                patternCoversSlot(pat, oc.startMinute, oc.endMinute)
              ).length * -15;
            const c = patternSoftCost(s, dIdx, pat) + multiCoverBonus;
            if (!best || c < best.cost) best = { sIdx: s, pat, cost: c };
          }
        }

        if (!best) {
          runtimeInfeasible.push({
            date: dateStr,
            bandOrSlot: chk.label,
            requiredCount: chk.minHeadcount,
            availableCount: curCount,
            shortageCount: chk.minHeadcount - curCount,
            code: "HEADCOUNT_SHORTAGE_RUNTIME",
            message: `${dateStr} ${chk.label}：必要人数${chk.minHeadcount}名，割当可能${curCount}名，不足${chk.minHeadcount - curCount}名（連勤上限・週最大時間・月間勤務上限・固定休により不足）`,
            suggestion:
              "必要人数の調整、スタッフの月間勤務日数上限／連勤上限の緩和、または固定セルの見直しを行ってください。",
          });
          break;
        }
        applyChoice(best.sIdx, dIdx, best.pat);
      }
    }

    // まだ未割当のスタッフに対して：出勤希望や推奨人数不足があれば反映し、それ以外は休み
    for (let s = 0; s < numStaff; s++) {
      if (chosen[s][dIdx] !== null) continue;
      const st = payload.staff[s];
      const cands = domains.get(`${st.id}|${dateStr}`) ?? [];
      const dayReqs = reqMap.get(`${st.id}|${dateStr}`) ?? [];
      const prefersWork = dayReqs.some(
        (r) =>
          r.request_type === "prefer_work" ||
          r.request_type === "prefer_am" ||
          r.request_type === "prefer_pm" ||
          r.request_type === "prefer_full"
      );

      let best = cands[0]; // off
      let bestCost = patternSoftCost(s, dIdx, best);

      if (prefersWork && !isClosed) {
        for (const pat of cands) {
          if (!pat.isWork) continue;
          if (!canStaffTakePattern(s, dIdx, pat)) continue;
          const c = patternSoftCost(s, dIdx, pat);
          if (c < bestCost) {
            best = pat;
            bestCost = c;
          }
        }
      }
      applyChoice(s, dIdx, best);
    }
  }

  // 必須条件を1つでも満たせなかった場合は「解なし」として返却（絶対に正常終了にしない）
  if (runtimeInfeasible.length > 0) {
    return {
      status: "infeasible",
      engine: "local-cp-exact",
      durationMs: Date.now() - t0,
      objectiveScore: null,
      assignments: [],
      infeasibleDiagnostics: runtimeInfeasible,
      unfulfilledRequests: [],
    };
  }

  // 出力整形＆未反映希望リスト・目的関数スコア集計
  const assignments: EvalDailyAssignment[] = [];
  const unfulfilledRequests: UnfulfilledRequestItem[] = [];
  let totalPenalty = 0;

  for (let s = 0; s < numStaff; s++) {
    const st = payload.staff[s];
    for (let d = 0; d < numDays; d++) {
      const dateStr = payload.dates[d];
      const pat = chosen[s][d]!;
      totalPenalty += Math.max(0, patternSoftCost(s, d, pat));

      assignments.push({
        staff_id: st.id,
        target_date: dateStr,
        primary_attendance_type_id: pat.primaryAttendanceTypeId,
        display_symbol: pat.displaySymbol,
        is_locked: pat.isLocked,
        source: pat.source,
        note: pat.note,
        segments: pat.segments,
      });

      const dayReqs = reqMap.get(`${st.id}|${dateStr}`) ?? [];
      for (const r of dayReqs) {
        const meta = REQUEST_TYPE_MAP[r.request_type];
        if (r.request_type === "day_off" && pat.isWork) {
          unfulfilledRequests.push({
            staffId: st.id,
            staffName: st.full_name,
            date: dateStr,
            requestType: r.request_type,
            requestLabel: meta.label,
            assignedSymbol: pat.displaySymbol,
          });
        } else if (r.request_type === "prefer_work" && !pat.isWork) {
          unfulfilledRequests.push({
            staffId: st.id,
            staffName: st.full_name,
            date: dateStr,
            requestType: r.request_type,
            requestLabel: meta.label,
            assignedSymbol: pat.displaySymbol,
          });
        } else if (r.request_type === "prefer_am" && !pat.countsAm) {
          unfulfilledRequests.push({
            staffId: st.id,
            staffName: st.full_name,
            date: dateStr,
            requestType: r.request_type,
            requestLabel: meta.label,
            assignedSymbol: pat.displaySymbol,
          });
        } else if (r.request_type === "prefer_pm" && !pat.countsPm) {
          unfulfilledRequests.push({
            staffId: st.id,
            staffName: st.full_name,
            date: dateStr,
            requestType: r.request_type,
            requestLabel: meta.label,
            assignedSymbol: pat.displaySymbol,
          });
        }
      }
    }
  }

  return {
    status: "feasible",
    engine: "local-cp-exact",
    durationMs: Date.now() - t0,
    objectiveScore: totalPenalty,
    assignments,
    infeasibleDiagnostics: [],
    unfulfilledRequests,
  };
}
