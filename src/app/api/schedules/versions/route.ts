import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getDb } from "@/lib/db/client";
import { requirePermission } from "@/lib/auth/session";
import { ensureMonthAndInitialVersion } from "@/lib/schedules/queries";
import { getMonthDates } from "@/lib/schedules/evaluator";
import { writeAuditLog } from "@/lib/audit/logger";
import { handleApiError } from "@/lib/api/error";

export const dynamic = "force-dynamic";

const versionActionSchema = z.object({
  action: z.enum([
    "create_blank",
    "clone_version",
    "restore_version",
    "apply_events_and_leaves",
    "inherit_prev_month_rules",
  ]),
  year: z.number().int().min(2020).max(2100),
  month: z.number().int().min(1).max(12),
  sourceVersionId: z.string().uuid().optional(),
  targetVersionId: z.string().uuid().optional(),
  label: z.string().trim().max(80).optional(),
});

async function copyAssignments(
  fromVersionId: string,
  toVersionId: string
): Promise<number> {
  const db = await getDb();
  const srcAssigns = await db.query<{
    id: string;
    staff_id: string;
    target_date: string;
    primary_attendance_type_id: string | null;
    display_symbol: string;
    is_locked: boolean;
    source: string;
    note: string;
  }>(
    `SELECT id, staff_id, target_date::text AS target_date, primary_attendance_type_id,
            display_symbol, is_locked, source, note
     FROM daily_assignments WHERE schedule_version_id = $1`,
    [fromVersionId]
  );

  for (const a of srcAssigns.rows) {
    const ins = await db.query<{ id: string }>(
      `INSERT INTO daily_assignments (
         schedule_version_id, staff_id, target_date, primary_attendance_type_id,
         display_symbol, is_locked, source, note
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
       RETURNING id`,
      [
        toVersionId,
        a.staff_id,
        a.target_date,
        a.primary_attendance_type_id,
        a.display_symbol,
        a.is_locked,
        a.source,
        a.note,
      ]
    );
    const newDailyId = ins.rows[0].id;

    const segs = await db.query<{
      attendance_type_id: string;
      event_id: string | null;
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
    }>(
      `SELECT attendance_type_id, event_id, start_minute, end_minute, break_minutes,
              counts_work_day, counts_work_time, counts_onsite, counts_am, counts_pm,
              counts_mid, is_locked
       FROM assignment_segments WHERE daily_assignment_id = $1`,
      [a.id]
    );

    for (const s of segs.rows) {
      await db.query(
        `INSERT INTO assignment_segments (
           daily_assignment_id, attendance_type_id, event_id, start_minute, end_minute,
           break_minutes, counts_work_day, counts_work_time, counts_onsite,
           counts_am, counts_pm, counts_mid, is_locked
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
        [
          newDailyId,
          s.attendance_type_id,
          s.event_id,
          s.start_minute,
          s.end_minute,
          s.break_minutes,
          s.counts_work_day,
          s.counts_work_time,
          s.counts_onsite,
          s.counts_am,
          s.counts_pm,
          s.counts_mid,
          s.is_locked,
        ]
      );
    }
  }
  return srcAssigns.rows.length;
}

export async function POST(req: NextRequest) {
  try {
    const user = await requirePermission("schedule:edit");
    if (!user.worksiteId) {
      return NextResponse.json({ error: "拠点が未設定です。" }, { status: 400 });
    }
    const parsed = versionActionSchema.parse(await req.json());
    const db = await getDb();

    const { monthId } = await ensureMonthAndInitialVersion(
      user.worksiteId,
      parsed.year,
      parsed.month,
      user.id
    );

    if (parsed.action === "inherit_prev_month_rules") {
      const prevYear = parsed.month === 1 ? parsed.year - 1 : parsed.year;
      const prevMonth = parsed.month === 1 ? 12 : parsed.month - 1;
      const prevRes = await db.query<{ id: string }>(
        `SELECT id FROM schedule_months WHERE worksite_id = $1 AND year = $2 AND month = $3 LIMIT 1`,
        [user.worksiteId, prevYear, prevMonth]
      );
      if (prevRes.rows.length === 0) {
        return NextResponse.json(
          { error: `前月（${prevYear}年${prevMonth}月）のシフト月データが存在しません。` },
          { status: 404 }
        );
      }

      const prevVerRes = await db.query<{ rule_revision_id: string | null }>(
        `SELECT rule_revision_id FROM schedule_versions
         WHERE schedule_month_id = $1
         ORDER BY is_finalized DESC, version_no DESC LIMIT 1`,
        [prevRes.rows[0].id]
      );

      await db.query(
        `UPDATE schedule_months SET inherited_from_month_id = $1, updated_at = NOW() WHERE id = $2`,
        [prevRes.rows[0].id, monthId]
      );

      if (prevVerRes.rows[0]?.rule_revision_id && parsed.targetVersionId) {
        await db.query(
          `UPDATE schedule_versions SET rule_revision_id = $1, updated_at = NOW()
           WHERE id = $2 AND is_finalized = FALSE`,
          [prevVerRes.rows[0].rule_revision_id, parsed.targetVersionId]
        );
      }

      await writeAuditLog({
        organizationId: user.organizationId,
        actorUserId: user.id,
        action: "schedule_month.inherit_prev_rules",
        entityType: "schedule_month",
        entityId: monthId,
        summary: `${parsed.year}年${parsed.month}月へ前月（${prevYear}年${prevMonth}月）の勤務ルールを引き継ぎました`,
      });

      return NextResponse.json({ ok: true, inheritedFromMonthId: prevRes.rows[0].id });
    }

    if (parsed.action === "apply_events_and_leaves") {
      if (!parsed.targetVersionId) {
        return NextResponse.json({ error: "対象バージョンIDを指定してください。" }, { status: 400 });
      }
      const verCheck = await db.query<{ id: string; is_finalized: boolean }>(
        `SELECT id, is_finalized FROM schedule_versions WHERE id = $1 AND schedule_month_id = $2 LIMIT 1`,
        [parsed.targetVersionId, monthId]
      );
      if (verCheck.rows.length === 0) {
        return NextResponse.json({ error: "対象バージョンが見つかりません。" }, { status: 404 });
      }
      if (verCheck.rows[0].is_finalized) {
        return NextResponse.json(
          { error: "確定済みバージョンは直接変更できません。新バージョンを複製してから実行してください。" },
          { status: 400 }
        );
      }

      const dates = getMonthDates(parsed.year, parsed.month);
      const monthStart = dates[0];
      const monthEnd = dates[dates.length - 1];

      // 1. 承認済み有休・確定勤務不可（hard_mandatory）を反映
      const attMapRes = await db.query<{
        id: string;
        code: string;
        excel_symbol: string;
      }>(`SELECT id, code, excel_symbol FROM attendance_types WHERE worksite_id = $1`, [
        user.worksiteId,
      ]);
      const attByCode = new Map(attMapRes.rows.map((a) => [a.code, a]));

      const leavesRes = await db.query<{
        staff_id: string;
        target_date: string;
        request_type: string;
      }>(
        `SELECT ar.staff_id, ar.target_date::text AS target_date, ar.request_type
         FROM availability_requests ar
         JOIN request_windows rw ON rw.id = ar.request_window_id
         WHERE rw.worksite_id = $1
           AND ar.target_date >= $2::date AND ar.target_date <= $3::date
           AND ar.status IN ('approved', 'partially_approved')
           AND (ar.request_type = 'paid_leave' OR (ar.priority_mode = 'hard_mandatory' AND ar.request_type IN ('day_off', 'unavailable_all_day')))`,
        [user.worksiteId, monthStart, monthEnd]
      );

      let appliedLeaves = 0;
      for (const lv of leavesRes.rows) {
        const typeObj =
          lv.request_type === "paid_leave"
            ? attByCode.get("PAID_LEAVE")
            : attByCode.get("REQ_OFF") ?? attByCode.get("OFF");
        if (!typeObj) continue;

        const existing = await db.query<{ id: string }>(
          `SELECT id FROM daily_assignments
           WHERE schedule_version_id = $1 AND staff_id = $2 AND target_date = $3 LIMIT 1`,
          [parsed.targetVersionId, lv.staff_id, lv.target_date]
        );
        if (existing.rows.length > 0) {
          await db.query(`DELETE FROM assignment_segments WHERE daily_assignment_id = $1`, [
            existing.rows[0].id,
          ]);
          await db.query(
            `UPDATE daily_assignments
             SET primary_attendance_type_id = $1, display_symbol = $2,
                 is_locked = TRUE, source = 'leave', note = '確定休暇取り込み', updated_at = NOW()
             WHERE id = $3`,
            [typeObj.id, typeObj.excel_symbol, existing.rows[0].id]
          );
        } else {
          await db.query(
            `INSERT INTO daily_assignments (
               schedule_version_id, staff_id, target_date, primary_attendance_type_id,
               display_symbol, is_locked, source, note
             ) VALUES ($1,$2,$3,$4,$5,TRUE,'leave','確定休暇取り込み')`,
            [
              parsed.targetVersionId,
              lv.staff_id,
              lv.target_date,
              typeObj.id,
              typeObj.excel_symbol,
            ]
          );
        }
        appliedLeaves += 1;
      }

      // 2. 固定特別予定（講座・研修等）を反映
      const eventsRes = await db.query<{
        id: string;
        title: string;
        target_date: string;
        start_minute: number;
        end_minute: number;
        attendance_type_id: string;
        excel_symbol: string;
        counts_as_attendance: boolean;
        counts_work_time: boolean;
        counts_onsite: boolean;
        staff_id: string;
      }>(
        `SELECT e.id, e.title, e.target_date::text AS target_date, e.start_minute, e.end_minute,
                e.attendance_type_id, at.excel_symbol, e.counts_as_attendance,
                e.counts_work_time, e.counts_onsite, esa.staff_id
         FROM events e
         JOIN attendance_types at ON at.id = e.attendance_type_id
         JOIN event_staff_assignments esa ON esa.event_id = e.id
         WHERE e.worksite_id = $1
           AND e.is_fixed = TRUE
           AND e.target_date >= $2::date AND e.target_date <= $3::date`,
        [user.worksiteId, monthStart, monthEnd]
      );

      let appliedEvents = 0;
      for (const ev of eventsRes.rows) {
        const existing = await db.query<{ id: string; source: string }>(
          `SELECT id, source FROM daily_assignments
           WHERE schedule_version_id = $1 AND staff_id = $2 AND target_date = $3 LIMIT 1`,
          [parsed.targetVersionId, ev.staff_id, ev.target_date]
        );
        // 確定休暇が入っているセルは勝手に上書きしない（仕様書第10章: 競合として保護）
        if (existing.rows[0]?.source === "leave") {
          continue;
        }

        let dailyId: string;
        if (existing.rows.length > 0) {
          dailyId = existing.rows[0].id;
          await db.query(
            `UPDATE daily_assignments
             SET primary_attendance_type_id = $1, display_symbol = $2,
                 is_locked = TRUE, source = 'event', note = $3, updated_at = NOW()
             WHERE id = $4`,
            [ev.attendance_type_id, ev.excel_symbol, ev.title, dailyId]
          );
          await db.query(`DELETE FROM assignment_segments WHERE daily_assignment_id = $1`, [
            dailyId,
          ]);
        } else {
          const ins = await db.query<{ id: string }>(
            `INSERT INTO daily_assignments (
               schedule_version_id, staff_id, target_date, primary_attendance_type_id,
               display_symbol, is_locked, source, note
             ) VALUES ($1,$2,$3,$4,$5,TRUE,'event',$6)
             RETURNING id`,
            [
              parsed.targetVersionId,
              ev.staff_id,
              ev.target_date,
              ev.attendance_type_id,
              ev.excel_symbol,
              ev.title,
            ]
          );
          dailyId = ins.rows[0].id;
        }

        await db.query(
          `INSERT INTO assignment_segments (
             daily_assignment_id, attendance_type_id, event_id, start_minute, end_minute,
             break_minutes, counts_work_day, counts_work_time, counts_onsite,
             counts_am, counts_pm, counts_mid, is_locked
           ) VALUES ($1,$2,$3,$4,$5,0,$6,$7,$8,FALSE,FALSE,FALSE,TRUE)`,
          [
            dailyId,
            ev.attendance_type_id,
            ev.id,
            ev.start_minute,
            ev.end_minute,
            ev.counts_as_attendance,
            ev.counts_work_time,
            ev.counts_onsite,
          ]
        );
        appliedEvents += 1;
      }

      await db.query(
        `UPDATE schedule_versions SET lock_version = lock_version + 1, updated_at = NOW() WHERE id = $1`,
        [parsed.targetVersionId]
      );

      await writeAuditLog({
        organizationId: user.organizationId,
        actorUserId: user.id,
        action: "schedule_version.apply_events_and_leaves",
        entityType: "schedule_version",
        entityId: parsed.targetVersionId,
        summary: `確定休暇(${appliedLeaves}件)および固定特別予定(${appliedEvents}件)を取り込みました`,
      });

      return NextResponse.json({ ok: true, appliedLeaves, appliedEvents });
    }

    // 新規バージョン作成（create_blank / clone_version / restore_version）
    const maxRes = await db.query<{ max_no: number }>(
      `SELECT COALESCE(MAX(version_no), 0)::int AS max_no FROM schedule_versions WHERE schedule_month_id = $1`,
      [monthId]
    );
    const nextNo = (maxRes.rows[0]?.max_no ?? 0) + 1;

    const [attRes, revRes] = await Promise.all([
      db.query(
        `SELECT id, code, name, excel_symbol, bg_color, text_color,
                default_start_minute, default_end_minute, default_break_minutes,
                work_day_count_mode, work_day_count_value::float AS work_day_count_value,
                work_time_count_mode, counts_onsite, counts_am, counts_pm, counts_mid,
                is_leave_type
         FROM attendance_types WHERE worksite_id = $1 ORDER BY display_priority ASC`,
        [user.worksiteId]
      ),
      db.query<{ id: string }>(
        `SELECT rv.id FROM rule_revisions rv
         JOIN rule_sets rs ON rs.id = rv.rule_set_id
         WHERE rs.worksite_id = $1 AND rs.scope = 'common' AND rs.is_active = TRUE
         ORDER BY rv.revision_no DESC LIMIT 1`,
        [user.worksiteId]
      ),
    ]);

    const defaultLabel =
      parsed.action === "restore_version"
        ? `第${nextNo}案（過去版から復元）`
        : parsed.action === "clone_version"
          ? `第${nextNo}案（修正版）`
          : `第${nextNo}案`;

    const ins = await db.query<{ id: string }>(
      `INSERT INTO schedule_versions (
         schedule_month_id, version_no, label, status, parent_version_id,
         rule_revision_id, attendance_types_snapshot, created_by_user_id
       ) VALUES ($1,$2,$3,'draft',$4,$5,$6::jsonb,$7)
       RETURNING id`,
      [
        monthId,
        nextNo,
        parsed.label || defaultLabel,
        parsed.sourceVersionId ?? null,
        revRes.rows[0]?.id ?? null,
        JSON.stringify(attRes.rows),
        user.id,
      ]
    );
    const newVersionId = ins.rows[0].id;

    let copiedCount = 0;
    if (
      (parsed.action === "clone_version" || parsed.action === "restore_version") &&
      parsed.sourceVersionId
    ) {
      copiedCount = await copyAssignments(parsed.sourceVersionId, newVersionId);
    }

    await writeAuditLog({
      organizationId: user.organizationId,
      actorUserId: user.id,
      action: `schedule_version.${parsed.action}`,
      entityType: "schedule_version",
      entityId: newVersionId,
      summary: `${parsed.year}年${parsed.month}月 シフト「${parsed.label || defaultLabel}」を作成しました（複製セル: ${copiedCount}件）`,
    });

    return NextResponse.json(
      { id: newVersionId, versionNo: nextNo, label: parsed.label || defaultLabel },
      { status: 201 }
    );
  } catch (err) {
    return handleApiError(err);
  }
}
