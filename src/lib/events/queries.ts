import { getStore } from "../db/store";
import {
  detectEventConflicts,
  type AvailabilityRequestPeer,
  type ClosedExceptionPeer,
  type EventConflictItem,
  type ExistingEventPeer,
  type StaffRulePeer,
} from "./conflicts";

export interface EventStaffAssignmentItem {
  staffId: string;
  staffCode: string;
  staffName: string;
  roleNote: string;
  isFixed: boolean;
}

export interface EventListRow {
  id: string;
  title: string;
  target_date: string;
  start_minute: number;
  end_minute: number;
  location: string;
  attendance_type_id: string;
  attendance_type_code: string;
  attendance_type_name: string;
  excel_symbol: string;
  bg_color: string;
  text_color: string;
  counts_as_attendance: boolean;
  counts_work_time: boolean;
  counts_onsite: boolean;
  is_fixed: boolean;
  notes: string;
  lock_version: number;
  assignees: EventStaffAssignmentItem[];
  conflicts: EventConflictItem[];
}

interface EventRecord {
  id: string;
  worksite_id: string;
  title: string;
  target_date: string;
  start_minute: number;
  end_minute: number;
  location: string;
  attendance_type_id: string;
  counts_as_attendance: boolean;
  counts_work_time: boolean;
  counts_onsite: boolean;
  is_fixed: boolean;
  notes: string;
  lock_version: number;
  created_at?: string;
}

interface EventStaffAssignmentRecord {
  id: string;
  event_id: string;
  staff_id: string;
  role_note: string;
  is_fixed: boolean;
}

interface StaffRecord {
  id: string;
  organization_id: string;
  staff_code: string;
  full_name: string;
  display_name: string;
  job_title: string;
  employment_status: string;
  display_order: number;
}

interface AttendanceTypeRecord {
  id: string;
  worksite_id: string;
  code: string;
  name: string;
  excel_symbol: string;
  bg_color: string;
  text_color: string;
  default_start_minute: number | null;
  default_end_minute: number | null;
  counts_onsite: boolean;
  work_day_count_value: number;
  display_priority: number;
  is_active: boolean;
}

interface RequestWindowRecord {
  id: string;
  worksite_id: string;
}

interface AvailabilityRequestRecord extends AvailabilityRequestPeer {
  request_window_id: string;
}

interface StaffContractRuleRecord {
  staff_id: string;
  effective_from: string;
  effective_to: string | null;
  workable_weekdays: number[];
  fixed_holidays_json: number[];
}

interface CalendarExceptionRecord {
  worksite_id: string;
  target_date: string;
  name: string;
  is_closed: boolean;
}

interface WorksiteRecord {
  id: string;
  settings_json?: {
    bands?: { AM?: { end_minute?: number }; PM?: { start_minute?: number } };
  };
}

export async function loadEventsWithConflicts(
  organizationId: string,
  worksiteId: string,
  monthFilter?: string // 'YYYY-MM'
): Promise<{
  events: EventListRow[];
  staff: {
    id: string;
    staff_code: string;
    full_name: string;
    display_name: string;
    job_title: string;
    employment_status: string;
  }[];
  attendanceTypes: {
    id: string;
    code: string;
    name: string;
    excel_symbol: string;
    bg_color: string;
    text_color: string;
    default_start_minute: number | null;
    default_end_minute: number | null;
    counts_onsite: boolean;
    work_day_count_value: number;
  }[];
}> {
  const store = await getStore();

  let startDate: string | null = null;
  let endDate: string | null = null;
  if (monthFilter && /^\d{4}-\d{2}$/.test(monthFilter)) {
    const [y, m] = monthFilter.split("-").map(Number);
    startDate = `${y}-${String(m).padStart(2, "0")}-01`;
    const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
    endDate = `${y}-${String(m).padStart(2, "0")}-${String(lastDay).padStart(2, "0")}`;
  }

  return store.read((r) => {
    const allStaff = r.all<StaffRecord>("staff");
    const staffByIdRaw = new Map(allStaff.map((s) => [s.id, s]));

    const orgStaffRecords = allStaff
      .filter((s) => s.organization_id === organizationId)
      .sort(
        (a, b) =>
          Number(a.display_order ?? 0) - Number(b.display_order ?? 0) ||
          String(a.staff_code).localeCompare(String(b.staff_code))
      );

    const staff = orgStaffRecords.map((s) => ({
      id: s.id,
      staff_code: s.staff_code,
      full_name: s.full_name,
      display_name: s.display_name,
      job_title: s.job_title,
      employment_status: s.employment_status,
    }));

    const allAttendanceTypes = r.all<AttendanceTypeRecord>("attendance_types");
    const attById = new Map(allAttendanceTypes.map((a) => [a.id, a]));

    const attendanceTypes = allAttendanceTypes
      .filter((a) => a.worksite_id === worksiteId && Boolean(a.is_active))
      .sort((a, b) => Number(a.display_priority ?? 0) - Number(b.display_priority ?? 0))
      .map((a) => ({
        id: a.id,
        code: a.code,
        name: a.name,
        excel_symbol: a.excel_symbol,
        bg_color: a.bg_color,
        text_color: a.text_color,
        default_start_minute: a.default_start_minute ?? null,
        default_end_minute: a.default_end_minute ?? null,
        counts_onsite: Boolean(a.counts_onsite),
        work_day_count_value: Number(a.work_day_count_value),
      }));

    const allWorksiteEvents = r.filter<EventRecord>(
      "events",
      (e) => e.worksite_id === worksiteId
    );

    const allAssignments = r.all<EventStaffAssignmentRecord>("event_staff_assignments");
    const assignmentsByEventId = new Map<string, EventStaffAssignmentRecord[]>();
    for (const esa of allAssignments) {
      const list = assignmentsByEventId.get(esa.event_id) ?? [];
      list.push(esa);
      assignmentsByEventId.set(esa.event_id, list);
    }

    const filteredEvents = allWorksiteEvents
      .filter((e) => {
        if (!attById.has(e.attendance_type_id)) return false;
        if (startDate && endDate) {
          const td = String(e.target_date);
          if (td < startDate || td > endDate) return false;
        }
        return true;
      })
      .sort(
        (a, b) =>
          String(a.target_date).localeCompare(String(b.target_date)) ||
          Number(a.start_minute) - Number(b.start_minute) ||
          String(a.created_at ?? "").localeCompare(String(b.created_at ?? ""))
      )
      .map((e): Omit<EventListRow, "conflicts"> => {
        const at = attById.get(e.attendance_type_id)!;
        const assignees = (assignmentsByEventId.get(e.id) ?? [])
          .filter((esa) => staffByIdRaw.has(esa.staff_id))
          .sort((a, b) => {
            const sa = staffByIdRaw.get(a.staff_id)!;
            const sb = staffByIdRaw.get(b.staff_id)!;
            return Number(sa.display_order ?? 0) - Number(sb.display_order ?? 0);
          })
          .map((esa) => {
            const st = staffByIdRaw.get(esa.staff_id)!;
            return {
              staffId: esa.staff_id,
              staffCode: st.staff_code,
              staffName: st.full_name,
              roleNote: esa.role_note ?? "",
              isFixed: Boolean(esa.is_fixed),
            };
          });

        return {
          id: e.id,
          title: e.title,
          target_date: String(e.target_date),
          start_minute: Number(e.start_minute),
          end_minute: Number(e.end_minute),
          location: e.location ?? "",
          attendance_type_id: e.attendance_type_id,
          attendance_type_code: at.code,
          attendance_type_name: at.name,
          excel_symbol: at.excel_symbol,
          bg_color: at.bg_color,
          text_color: at.text_color,
          counts_as_attendance: Boolean(e.counts_as_attendance),
          counts_work_time: Boolean(e.counts_work_time),
          counts_onsite: Boolean(e.counts_onsite),
          is_fixed: Boolean(e.is_fixed),
          notes: e.notes ?? "",
          lock_version: Number(e.lock_version ?? 1),
          assignees,
        };
      });

    const worksiteWindowIds = new Set(
      r
        .filter<RequestWindowRecord>(
          "request_windows",
          (rw) => rw.worksite_id === worksiteId
        )
        .map((rw) => rw.id)
    );

    const requests: AvailabilityRequestPeer[] = r
      .filter<AvailabilityRequestRecord>(
        "availability_requests",
        (ar) =>
          worksiteWindowIds.has(ar.request_window_id) &&
          ar.status !== "draft" &&
          ar.status !== "rejected"
      )
      .map((ar) => ({
        id: ar.id,
        staff_id: ar.staff_id,
        target_date: String(ar.target_date),
        request_type: ar.request_type,
        start_minute: ar.start_minute ?? null,
        end_minute: ar.end_minute ?? null,
        priority_mode: ar.priority_mode,
        status: ar.status,
      }));

    const orgStaffIds = new Set(orgStaffRecords.map((s) => s.id));
    const rules = r
      .filter<StaffContractRuleRecord>(
        "staff_contract_rules",
        (cr) => orgStaffIds.has(cr.staff_id)
      )
      .sort((a, b) =>
        String(b.effective_from).localeCompare(String(a.effective_from))
      );

    const closedExceptions: ClosedExceptionPeer[] = r
      .filter<CalendarExceptionRecord>(
        "calendar_exceptions",
        (ex) => ex.worksite_id === worksiteId && Boolean(ex.is_closed)
      )
      .map((ex) => ({
        target_date: String(ex.target_date),
        name: ex.name,
        is_closed: Boolean(ex.is_closed),
      }));

    const ws = r.byId<WorksiteRecord>("worksites", worksiteId);
    const amEndMinute = ws?.settings_json?.bands?.AM?.end_minute ?? 720;
    const pmStartMinute = amEndMinute;

    // 全イベントの担当一覧（同一日・重複時間帯チェック用）
    const allEventPeers: ExistingEventPeer[] = [];
    for (const e of allWorksiteEvents) {
      for (const esa of assignmentsByEventId.get(e.id) ?? []) {
        allEventPeers.push({
          id: e.id,
          title: e.title,
          target_date: String(e.target_date),
          start_minute: Number(e.start_minute),
          end_minute: Number(e.end_minute),
          staff_id: esa.staff_id,
        });
      }
    }

    const events: EventListRow[] = filteredEvents.map((ev) => {
      const staffById = new Map<string, StaffRulePeer>();
      for (const st of staff) {
        const rule = rules.find(
          (cr) =>
            cr.staff_id === st.id &&
            String(cr.effective_from) <= ev.target_date &&
            (cr.effective_to === null ||
              cr.effective_to === undefined ||
              String(cr.effective_to) >= ev.target_date)
        );
        staffById.set(st.id, {
          staff_id: st.id,
          staff_name: st.full_name,
          employment_status: st.employment_status,
          workable_weekdays: rule?.workable_weekdays,
          fixed_holidays_json: rule?.fixed_holidays_json,
        });
      }

      const conflicts = detectEventConflicts(
        {
          id: ev.id,
          title: ev.title,
          target_date: ev.target_date,
          start_minute: ev.start_minute,
          end_minute: ev.end_minute,
          staffIds: ev.assignees.map((a) => a.staffId),
        },
        {
          otherEvents: allEventPeers,
          requests,
          staffById,
          closedExceptions,
          amEndMinute,
          pmStartMinute,
        }
      );

      return { ...ev, conflicts };
    });

    return {
      events,
      staff,
      attendanceTypes,
    };
  });
}
