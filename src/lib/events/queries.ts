import { getDb } from "../db/client";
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
  const db = await getDb();

  const dateParams: unknown[] = [worksiteId];
  let dateClause = "";
  if (monthFilter && /^\d{4}-\d{2}$/.test(monthFilter)) {
    const [y, m] = monthFilter.split("-").map(Number);
    const startDate = `${y}-${String(m).padStart(2, "0")}-01`;
    const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
    const endDate = `${y}-${String(m).padStart(2, "0")}-${String(lastDay).padStart(2, "0")}`;
    dateParams.push(startDate, endDate);
    dateClause = `AND e.target_date >= $2::date AND e.target_date <= $3::date`;
  }

  const [eventsRes, staffRes, attRes, reqRes, rulesRes, excRes, wsRes] =
    await Promise.all([
      db.query<Omit<EventListRow, "conflicts">>(
        `SELECT
           e.id, e.title, e.target_date::text AS target_date,
           e.start_minute, e.end_minute, e.location,
           e.attendance_type_id,
           at.code AS attendance_type_code,
           at.name AS attendance_type_name,
           at.excel_symbol, at.bg_color, at.text_color,
           e.counts_as_attendance, e.counts_work_time, e.counts_onsite,
           e.is_fixed, e.notes, e.lock_version,
           COALESCE(
             (SELECT json_agg(
                json_build_object(
                  'staffId', esa.staff_id,
                  'staffCode', s.staff_code,
                  'staffName', s.full_name,
                  'roleNote', esa.role_note,
                  'isFixed', esa.is_fixed
                ) ORDER BY s.display_order ASC
              )
              FROM event_staff_assignments esa
              JOIN staff s ON s.id = esa.staff_id
              WHERE esa.event_id = e.id),
             '[]'::json
           ) AS assignees
         FROM events e
         JOIN attendance_types at ON at.id = e.attendance_type_id
         WHERE e.worksite_id = $1 ${dateClause}
         ORDER BY e.target_date ASC, e.start_minute ASC, e.created_at ASC`,
        dateParams
      ),
      db.query<{
        id: string;
        staff_code: string;
        full_name: string;
        display_name: string;
        job_title: string;
        employment_status: string;
      }>(
        `SELECT id, staff_code, full_name, display_name, job_title, employment_status
         FROM staff
         WHERE organization_id = $1
         ORDER BY display_order ASC, staff_code ASC`,
        [organizationId]
      ),
      db.query<{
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
      }>(
        `SELECT id, code, name, excel_symbol, bg_color, text_color,
                default_start_minute, default_end_minute, counts_onsite,
                work_day_count_value::float AS work_day_count_value
         FROM attendance_types
         WHERE worksite_id = $1 AND is_active = TRUE
         ORDER BY display_priority ASC`,
        [worksiteId]
      ),
      db.query<AvailabilityRequestPeer>(
        `SELECT ar.id, ar.staff_id, ar.target_date::text AS target_date,
                ar.request_type, ar.start_minute, ar.end_minute,
                ar.priority_mode, ar.status
         FROM availability_requests ar
         JOIN request_windows rw ON rw.id = ar.request_window_id
         WHERE rw.worksite_id = $1 AND ar.status NOT IN ('draft', 'rejected')`,
        [worksiteId]
      ),
      db.query<{
        staff_id: string;
        effective_from: string;
        effective_to: string | null;
        workable_weekdays: number[];
        fixed_holidays_json: number[];
      }>(
        `SELECT r.staff_id, r.effective_from::text AS effective_from,
                r.effective_to::text AS effective_to,
                r.workable_weekdays, r.fixed_holidays_json
         FROM staff_contract_rules r
         JOIN staff s ON s.id = r.staff_id
         WHERE s.organization_id = $1
         ORDER BY r.effective_from DESC`,
        [organizationId]
      ),
      db.query<ClosedExceptionPeer>(
        `SELECT target_date::text AS target_date, name, is_closed
         FROM calendar_exceptions
         WHERE worksite_id = $1 AND is_closed = TRUE`,
        [worksiteId]
      ),
      db.query<{
        settings_json: {
          bands?: { AM?: { end_minute?: number }; PM?: { start_minute?: number } };
        };
      }>(`SELECT settings_json FROM worksites WHERE id = $1 LIMIT 1`, [worksiteId]),
    ]);

  // 全イベントの担当一覧（同一日・重複時間帯チェック用）
  const allEventPeersRes = await db.query<ExistingEventPeer>(
    `SELECT e.id, e.title, e.target_date::text AS target_date,
            e.start_minute, e.end_minute, esa.staff_id
     FROM events e
     JOIN event_staff_assignments esa ON esa.event_id = e.id
     WHERE e.worksite_id = $1`,
    [worksiteId]
  );

  const amEndMinute = wsRes.rows[0]?.settings_json?.bands?.AM?.end_minute ?? 720;
  const pmStartMinute = amEndMinute;

  const events: EventListRow[] = eventsRes.rows.map((ev) => {
    const staffById = new Map<string, StaffRulePeer>();
    for (const st of staffRes.rows) {
      const rule = rulesRes.rows.find(
        (r) =>
          r.staff_id === st.id &&
          r.effective_from <= ev.target_date &&
          (r.effective_to === null || r.effective_to >= ev.target_date)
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
        otherEvents: allEventPeersRes.rows,
        requests: reqRes.rows,
        staffById,
        closedExceptions: excRes.rows,
        amEndMinute,
        pmStartMinute,
      }
    );

    return { ...ev, conflicts };
  });

  return {
    events,
    staff: staffRes.rows,
    attendanceTypes: attRes.rows,
  };
}
