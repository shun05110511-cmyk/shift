import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getDb } from "@/lib/db/client";
import { requirePermission } from "@/lib/auth/session";
import { validateNonOverlappingSegments } from "@/lib/rules/validators";
import { loadScheduleMonthWorkspace } from "@/lib/schedules/queries";
import { writeAuditLog } from "@/lib/audit/logger";
import { handleApiError } from "@/lib/api/error";

export const dynamic = "force-dynamic";

const segmentInputSchema = z.object({
  attendanceTypeId: z.string().uuid(),
  eventId: z.string().uuid().nullable().optional().default(null),
  startMinute: z.number().int().min(0).max(1439),
  endMinute: z.number().int().min(1).max(1440),
  breakMinutes: z.number().int().min(0).max(360).default(0),
  countsWorkDay: z.boolean().default(true),
  countsWorkTime: z.boolean().default(true),
  countsOnsite: z.boolean().default(true),
  countsAm: z.boolean().default(false),
  countsPm: z.boolean().default(false),
  countsMid: z.boolean().default(false),
  isLocked: z.boolean().default(false),
});

const cellInputSchema = z.object({
  staffId: z.string().uuid(),
  targetDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  primaryAttendanceTypeId: z.string().uuid().nullable(),
  displaySymbol: z.string().max(24).optional().default(""),
  isLocked: z.boolean().default(false),
  source: z.enum(["solver", "manual", "event", "leave"]).default("manual"),
  note: z.string().max(300).optional().default(""),
  segments: z.array(segmentInputSchema).optional().default([]),
});

const saveAssignmentsSchema = z.object({
  lockVersion: z.number().int().min(1),
  cells: z.array(cellInputSchema).min(1, "更新対象のセルを指定してください。"),
});

export async function PUT(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const user = await requirePermission("schedule:edit");
    if (!user.worksiteId) {
      return NextResponse.json({ error: "拠点が未設定です。" }, { status: 400 });
    }
    const { id: versionId } = await context.params;
    const parsed = saveAssignmentsSchema.parse(await req.json());
    const db = await getDb();

    // バージョン存在＆確定・楽観的ロック確認
    const verRes = await db.query<{
      id: string;
      year: number;
      month: number;
      label: string;
      is_finalized: boolean;
      lock_version: number;
    }>(
      `SELECT sv.id, sm.year, sm.month, sv.label, sv.is_finalized, sv.lock_version
       FROM schedule_versions sv
       JOIN schedule_months sm ON sm.id = sv.schedule_month_id
       WHERE sv.id = $1 AND sm.worksite_id = $2
       LIMIT 1`,
      [versionId, user.worksiteId]
    );
    const ver = verRes.rows[0];
    if (!ver) {
      return NextResponse.json({ error: "対象のシフトバージョンが見つかりません。" }, { status: 404 });
    }
    if (ver.is_finalized) {
      return NextResponse.json(
        {
          error:
            "確定済みバージョンは直接上書きできません。「履歴・確定」画面または「修正版を複製」から新しいバージョンを作成して編集してください。",
        },
        { status: 400 }
      );
    }
    if (ver.lock_version !== parsed.lockVersion) {
      return NextResponse.json(
        {
          error:
            "他のユーザーが先にこのシフトを保存しました（同時編集競合）。変更が失われないよう最新データを再読み込みしてから再度保存してください。",
          code: "OPTIMISTIC_LOCK_CONFLICT",
        },
        { status: 409 }
      );
    }

    // 勤務区分マスタ読込（セグメント省略時の自動展開用）
    const attRes = await db.query<{
      id: string;
      excel_symbol: string;
      default_start_minute: number | null;
      default_end_minute: number | null;
      default_break_minutes: number;
      work_day_count_value: number;
      work_time_count_mode: string;
      counts_onsite: boolean;
      counts_am: boolean;
      counts_pm: boolean;
      counts_mid: boolean;
      is_leave_type: boolean;
    }>(
      `SELECT id, excel_symbol, default_start_minute, default_end_minute,
              default_break_minutes, work_day_count_value::float AS work_day_count_value,
              work_time_count_mode, counts_onsite, counts_am, counts_pm, counts_mid, is_leave_type
       FROM attendance_types WHERE worksite_id = $1`,
      [user.worksiteId]
    );
    const attById = new Map(attRes.rows.map((a) => [a.id, a]));

    // 全セルのセグメント重複事前チェック（必須テスト#15）
    for (const cell of parsed.cells) {
      if (cell.segments.length > 1) {
        const overlapErr = validateNonOverlappingSegments(
          cell.segments.map((s) => ({
            startMinute: s.startMinute,
            endMinute: s.endMinute,
          }))
        );
        if (overlapErr) {
          return NextResponse.json(
            { error: `${cell.targetDate}: ${overlapErr}` },
            { status: 400 }
          );
        }
      }
    }

    // 楽観的ロック付きでバージョン番号インクリメント
    const lockUpd = await db.query<{ lock_version: number }>(
      `UPDATE schedule_versions
       SET lock_version = lock_version + 1, updated_at = NOW()
       WHERE id = $1 AND lock_version = $2
       RETURNING lock_version`,
      [versionId, parsed.lockVersion]
    );
    if (lockUpd.rows.length === 0) {
      return NextResponse.json(
        { error: "同時編集が競合しました。最新データを再読み込みしてください。" },
        { status: 409 }
      );
    }
    const nextLockVersion = lockUpd.rows[0].lock_version;

    // 各セルを保存
    for (const cell of parsed.cells) {
      // クリア（未割当に戻す）
      if (!cell.primaryAttendanceTypeId && cell.segments.length === 0) {
        await db.query(
          `DELETE FROM daily_assignments
           WHERE schedule_version_id = $1 AND staff_id = $2 AND target_date = $3`,
          [versionId, cell.staffId, cell.targetDate]
        );
        continue;
      }

      const primaryAtt = cell.primaryAttendanceTypeId
        ? attById.get(cell.primaryAttendanceTypeId)
        : undefined;

      // セグメント配列が空で単一勤務区分が指定された場合、区分の標準時刻から自動生成
      let segmentsToSave = cell.segments;
      if (
        segmentsToSave.length === 0 &&
        primaryAtt &&
        !primaryAtt.is_leave_type &&
        primaryAtt.default_start_minute !== null &&
        primaryAtt.default_end_minute !== null
      ) {
        segmentsToSave = [
          {
            attendanceTypeId: primaryAtt.id,
            eventId: null,
            startMinute: primaryAtt.default_start_minute,
            endMinute: primaryAtt.default_end_minute,
            breakMinutes: primaryAtt.default_break_minutes,
            countsWorkDay: primaryAtt.work_day_count_value > 0,
            countsWorkTime: primaryAtt.work_time_count_mode !== "none",
            countsOnsite: primaryAtt.counts_onsite,
            countsAm: primaryAtt.counts_am,
            countsPm: primaryAtt.counts_pm,
            countsMid: primaryAtt.counts_mid,
            isLocked: cell.isLocked,
          },
        ];
      }

      const displaySymbol =
        cell.displaySymbol ||
        (segmentsToSave.length > 1
          ? segmentsToSave
              .map((s) => attById.get(s.attendanceTypeId)?.excel_symbol || "")
              .filter(Boolean)
              .slice(0, 2)
              .join("/")
          : primaryAtt?.excel_symbol || "");

      const existing = await db.query<{ id: string }>(
        `SELECT id FROM daily_assignments
         WHERE schedule_version_id = $1 AND staff_id = $2 AND target_date = $3 LIMIT 1`,
        [versionId, cell.staffId, cell.targetDate]
      );

      let dailyId: string;
      if (existing.rows.length > 0) {
        dailyId = existing.rows[0].id;
        await db.query(
          `UPDATE daily_assignments
           SET primary_attendance_type_id = $1,
               display_symbol = $2,
               is_locked = $3,
               source = $4,
               note = $5,
               lock_version = lock_version + 1,
               updated_at = NOW()
           WHERE id = $6`,
          [
            cell.primaryAttendanceTypeId,
            displaySymbol,
            cell.isLocked,
            cell.source,
            cell.note,
            dailyId,
          ]
        );
        await db.query(`DELETE FROM assignment_segments WHERE daily_assignment_id = $1`, [
          dailyId,
        ]);
      } else {
        const ins = await db.query<{ id: string }>(
          `INSERT INTO daily_assignments (
             schedule_version_id, staff_id, target_date, primary_attendance_type_id,
             display_symbol, is_locked, source, note
           ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
           RETURNING id`,
          [
            versionId,
            cell.staffId,
            cell.targetDate,
            cell.primaryAttendanceTypeId,
            displaySymbol,
            cell.isLocked,
            cell.source,
            cell.note,
          ]
        );
        dailyId = ins.rows[0].id;
      }

      for (const seg of segmentsToSave) {
        await db.query(
          `INSERT INTO assignment_segments (
             daily_assignment_id, attendance_type_id, event_id, start_minute, end_minute,
             break_minutes, counts_work_day, counts_work_time, counts_onsite,
             counts_am, counts_pm, counts_mid, is_locked
           ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
          [
            dailyId,
            seg.attendanceTypeId,
            seg.eventId,
            seg.startMinute,
            seg.endMinute,
            seg.breakMinutes,
            seg.countsWorkDay,
            seg.countsWorkTime,
            seg.countsOnsite,
            seg.countsAm,
            seg.countsPm,
            seg.countsMid,
            seg.isLocked,
          ]
        );
      }
    }

    // 再評価してメトリクス保存
    const workspace = await loadScheduleMonthWorkspace({
      organizationId: user.organizationId,
      worksiteId: user.worksiteId,
      year: ver.year,
      month: ver.month,
      versionId,
      actorUserId: user.id,
    });

    await db.query(
      `UPDATE schedule_versions SET summary_metrics_json = $1::jsonb WHERE id = $2`,
      [JSON.stringify(workspace.evaluation.metrics), versionId]
    );

    await writeAuditLog({
      organizationId: user.organizationId,
      actorUserId: user.id,
      action: "schedule_version.save_assignments",
      entityType: "schedule_version",
      entityId: versionId,
      summary: `${ver.year}年${ver.month}月「${ver.label}」のシフトセル ${parsed.cells.length} 件を保存しました`,
    });

    return NextResponse.json({
      ok: true,
      lockVersion: nextLockVersion,
      evaluation: workspace.evaluation,
      assignments: workspace.assignments,
    });
  } catch (err) {
    return handleApiError(err);
  }
}
