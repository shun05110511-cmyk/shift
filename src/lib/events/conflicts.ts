import { formatMinute } from "../rules/validators";
import { REQUEST_TYPE_MAP, type PriorityMode, type RequestStatus, type RequestType } from "../requests/constants";

export interface EventConflictItem {
  severity: "error" | "warning";
  code:
    | "EVENT_TIME_OVERLAP"
    | "APPROVED_LEAVE_CONFLICT"
    | "REQUEST_CONFLICT"
    | "STAFF_CONTRACT_CONFLICT"
    | "STAFF_STATUS_CONFLICT"
    | "CLOSED_DAY_NOTICE";
  staffId?: string;
  staffName?: string;
  message: string;
}

export interface EventForConflictCheck {
  id?: string;
  title: string;
  target_date: string;
  start_minute: number;
  end_minute: number;
  staffIds: string[];
}

export interface ExistingEventPeer {
  id: string;
  title: string;
  target_date: string;
  start_minute: number;
  end_minute: number;
  staff_id: string;
}

export interface AvailabilityRequestPeer {
  id: string;
  staff_id: string;
  target_date: string;
  request_type: RequestType;
  start_minute: number | null;
  end_minute: number | null;
  priority_mode: PriorityMode;
  status: RequestStatus;
}

export interface StaffRulePeer {
  staff_id: string;
  staff_name: string;
  employment_status: string;
  effective_from?: string;
  effective_to?: string | null;
  workable_weekdays?: number[];
  fixed_holidays_json?: number[];
}

export interface ClosedExceptionPeer {
  target_date: string;
  name: string;
  is_closed: boolean;
}

export function timeRangesOverlap(
  aStart: number,
  aEnd: number,
  bStart: number,
  bEnd: number
): boolean {
  return aStart < bEnd && bStart < aEnd;
}

/**
 * 特別予定（講座・研修・学会・出勤扱い等）と、
 * 他イベント・希望休/確定休暇・個別ルール・休業日との競合を検知する。
 * 仕様書第10章: 競合が発生しても勝手に予定や希望を削除せず、競合一覧として表示する。
 */
export function detectEventConflicts(
  event: EventForConflictCheck,
  context: {
    otherEvents: ExistingEventPeer[];
    requests: AvailabilityRequestPeer[];
    staffById: Map<string, StaffRulePeer>;
    closedExceptions?: ClosedExceptionPeer[];
    amEndMinute?: number;
    pmStartMinute?: number;
  }
): EventConflictItem[] {
  const conflicts: EventConflictItem[] = [];
  const amEnd = context.amEndMinute ?? 720; // 12:00
  const pmStart = context.pmStartMinute ?? 720; // 12:00 (午後不可判定の基準)

  const [y, m, d] = event.target_date.split("-").map(Number);
  const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  const dowNames = ["日", "月", "火", "水", "木", "金", "土"];

  // 1. 臨時休業日チェック
  for (const ex of context.closedExceptions ?? []) {
    if (ex.target_date === event.target_date && ex.is_closed) {
      conflicts.push({
        severity: "warning",
        code: "CLOSED_DAY_NOTICE",
        message: `${event.target_date} は休業日設定「${ex.name}」と重なっています（院外講座・出勤扱い等の場合は問題ないか確認してください）。`,
      });
    }
  }

  for (const staffId of event.staffIds) {
    const staffInfo = context.staffById.get(staffId);
    const staffName = staffInfo?.staff_name ?? "不明なスタッフ";

    // 2. 在籍状況（休職・退職）チェック
    if (staffInfo) {
      if (staffInfo.employment_status === "retired") {
        conflicts.push({
          severity: "error",
          code: "STAFF_STATUS_CONFLICT",
          staffId,
          staffName,
          message: `${staffName} は退職済みステータスです。在籍期間を確認してください。`,
        });
      } else if (staffInfo.employment_status === "leave") {
        conflicts.push({
          severity: "warning",
          code: "STAFF_STATUS_CONFLICT",
          staffId,
          staffName,
          message: `${staffName} は現在休職中です。予定担当として適切か確認してください。`,
        });
      }

      // 3. 個別ルール（固定休・勤務不可曜日）チェック
      if (staffInfo.fixed_holidays_json?.includes(dow)) {
        conflicts.push({
          severity: "warning",
          code: "STAFF_CONTRACT_CONFLICT",
          staffId,
          staffName,
          message: `${staffName} の固定休日（${dowNames[dow]}曜）と予定が重なっています。`,
        });
      } else if (
        staffInfo.workable_weekdays &&
        staffInfo.workable_weekdays.length > 0 &&
        !staffInfo.workable_weekdays.includes(dow)
      ) {
        conflicts.push({
          severity: "warning",
          code: "STAFF_CONTRACT_CONFLICT",
          staffId,
          staffName,
          message: `${staffName} の勤務不可曜日（${dowNames[dow]}曜）と予定が重なっています。`,
        });
      }
    }

    // 4. 同一スタッフ・同時間帯の他イベントとの重複（二重割当防止）
    for (const peer of context.otherEvents) {
      if (event.id && peer.id === event.id) continue;
      if (peer.staff_id !== staffId || peer.target_date !== event.target_date) continue;
      if (
        timeRangesOverlap(
          event.start_minute,
          event.end_minute,
          peer.start_minute,
          peer.end_minute
        )
      ) {
        conflicts.push({
          severity: "error",
          code: "EVENT_TIME_OVERLAP",
          staffId,
          staffName,
          message: `${staffName} は別予定「${peer.title}」（${formatMinute(
            peer.start_minute
          )}〜${formatMinute(peer.end_minute)}）と時間帯が重複しています。`,
        });
      }
    }

    // 5. 希望申請・確定休暇との競合チェック
    for (const req of context.requests) {
      if (req.staff_id !== staffId || req.target_date !== event.target_date) continue;
      if (req.status === "draft" || req.status === "rejected") continue;

      const meta = REQUEST_TYPE_MAP[req.request_type];
      let overlaps = false;

      if (
        req.request_type === "day_off" ||
        req.request_type === "unavailable_all_day" ||
        req.request_type === "paid_leave"
      ) {
        overlaps = true;
      } else if (req.request_type === "unavailable_am") {
        overlaps = timeRangesOverlap(event.start_minute, event.end_minute, 0, amEnd);
      } else if (req.request_type === "unavailable_pm") {
        overlaps = timeRangesOverlap(event.start_minute, event.end_minute, pmStart, 1440);
      } else if (
        req.request_type === "available_time_window_only" &&
        req.start_minute !== null &&
        req.end_minute !== null
      ) {
        // 指定可能時間帯の外にはみ出している場合
        overlaps =
          event.start_minute < req.start_minute || event.end_minute > req.end_minute;
      }

      if (!overlaps) continue;

      const isApproved =
        req.status === "approved" || req.status === "partially_approved";
      const isHard =
        isApproved &&
        (req.request_type === "paid_leave" || req.priority_mode === "hard_mandatory");

      if (isHard) {
        conflicts.push({
          severity: "error",
          code: "APPROVED_LEAVE_CONFLICT",
          staffId,
          staffName,
          message: `${staffName} の確定済み「${meta.label}」と時間帯が競合しています（予定・休暇ともに自動削除せず保留中）。`,
        });
      } else {
        conflicts.push({
          severity: "warning",
          code: "REQUEST_CONFLICT",
          staffId,
          staffName,
          message: `${staffName} の「${meta.label}」（状態: ${
            isApproved ? "承認済み・優先希望" : "申請中・未承認"
          }）と時間帯が重なっています。`,
        });
      }
    }
  }

  return conflicts;
}
