import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getStore } from "@/lib/db/store";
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

    const store = await getStore();

    const saveResult = await store.mutate((tx) => {
      // バージョン存在＆確定・楽観的ロック確認
      const sv = tx.byId("schedule_versions", versionId);
      const sm = sv
        ? tx.byId("schedule_months", String(sv.schedule_month_id))
        : undefined;
      if (!sv || !sm || sm.worksite_id !== user.worksiteId) {
        return { status: "not_found" as const };
      }
      if (Boolean(sv.is_finalized)) {
        return { status: "finalized" as const };
      }
      if (Number(sv.lock_version ?? 1) !== parsed.lockVersion) {
        return { status: "conflict" as const };
      }

      // 楽観的ロック付きでバージョン番号インクリメント
      const updatedVer = tx.update(
        "schedule_versions",
        versionId,
        {},
        parsed.lockVersion
      );
      if (!updatedVer) {
        return { status: "conflict" as const };
      }
      const nextLockVersion = Number(updatedVer.lock_version);

      // 勤務区分マスタ読込（セグメント省略時の自動展開用）
      const attById = new Map(
        tx
          .filter("attendance_types", (a) => a.worksite_id === user.worksiteId)
          .map((a) => [
            a.id,
            {
              id: a.id,
              excel_symbol: String(a.excel_symbol),
              default_start_minute:
                a.default_start_minute == null
                  ? null
                  : Number(a.default_start_minute),
              default_end_minute:
                a.default_end_minute == null
                  ? null
                  : Number(a.default_end_minute),
              default_break_minutes: Number(a.default_break_minutes ?? 0),
              work_day_count_value: Number(a.work_day_count_value ?? 0),
              work_time_count_mode: String(a.work_time_count_mode),
              counts_onsite: Boolean(a.counts_onsite),
              counts_am: Boolean(a.counts_am),
              counts_pm: Boolean(a.counts_pm),
              counts_mid: Boolean(a.counts_mid),
              is_leave_type: Boolean(a.is_leave_type),
            },
          ])
      );

      // 各セルを保存
      for (const cell of parsed.cells) {
        // クリア（未割当に戻す）
        if (!cell.primaryAttendanceTypeId && cell.segments.length === 0) {
          tx.deleteWhere(
            "daily_assignments",
            (da) =>
              da.schedule_version_id === versionId &&
              da.staff_id === cell.staffId &&
              da.target_date === cell.targetDate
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

        const existing = tx.find(
          "daily_assignments",
          (da) =>
            da.schedule_version_id === versionId &&
            da.staff_id === cell.staffId &&
            da.target_date === cell.targetDate
        );

        let dailyId: string;
        if (existing) {
          dailyId = existing.id;
          tx.update("daily_assignments", dailyId, {
            primary_attendance_type_id: cell.primaryAttendanceTypeId,
            display_symbol: displaySymbol,
            is_locked: cell.isLocked,
            source: cell.source,
            note: cell.note,
            lock_version: Number(existing.lock_version ?? 1) + 1,
          });
          tx.deleteWhere(
            "assignment_segments",
            (seg) => seg.daily_assignment_id === dailyId
          );
        } else {
          const ins = tx.insert("daily_assignments", {
            schedule_version_id: versionId,
            staff_id: cell.staffId,
            target_date: cell.targetDate,
            primary_attendance_type_id: cell.primaryAttendanceTypeId,
            display_symbol: displaySymbol,
            is_locked: cell.isLocked,
            source: cell.source,
            note: cell.note,
            lock_version: 1,
          });
          dailyId = ins.id;
        }

        for (const seg of segmentsToSave) {
          tx.insert("assignment_segments", {
            daily_assignment_id: dailyId,
            attendance_type_id: seg.attendanceTypeId,
            event_id: seg.eventId,
            start_minute: seg.startMinute,
            end_minute: seg.endMinute,
            break_minutes: seg.breakMinutes,
            counts_work_day: seg.countsWorkDay,
            counts_work_time: seg.countsWorkTime,
            counts_onsite: seg.countsOnsite,
            counts_am: seg.countsAm,
            counts_pm: seg.countsPm,
            counts_mid: seg.countsMid,
            is_locked: seg.isLocked,
          });
        }
      }

      return {
        status: "ok" as const,
        year: Number(sm.year),
        month: Number(sm.month),
        label: String(sv.label),
        nextLockVersion,
      };
    });

    if (saveResult.status === "not_found") {
      return NextResponse.json(
        { error: "対象のシフトバージョンが見つかりません。" },
        { status: 404 }
      );
    }
    if (saveResult.status === "finalized") {
      return NextResponse.json(
        {
          error:
            "確定済みバージョンは直接上書きできません。「履歴・確定」画面または「修正版を複製」から新しいバージョンを作成して編集してください。",
        },
        { status: 400 }
      );
    }
    if (saveResult.status === "conflict") {
      return NextResponse.json(
        {
          error:
            "他のユーザーが先にこのシフトを保存しました（同時編集競合）。変更が失われないよう最新データを再読み込みしてから再度保存してください。",
          code: "OPTIMISTIC_LOCK_CONFLICT",
        },
        { status: 409 }
      );
    }

    // 再評価してメトリクス保存
    const workspace = await loadScheduleMonthWorkspace({
      organizationId: user.organizationId,
      worksiteId: user.worksiteId,
      year: saveResult.year,
      month: saveResult.month,
      versionId,
      actorUserId: user.id,
    });

    await store.mutate((tx) => {
      tx.update("schedule_versions", versionId, {
        summary_metrics_json: workspace.evaluation.metrics,
      });
    });

    await writeAuditLog({
      organizationId: user.organizationId,
      actorUserId: user.id,
      action: "schedule_version.save_assignments",
      entityType: "schedule_version",
      entityId: versionId,
      summary: `${saveResult.year}年${saveResult.month}月「${saveResult.label}」のシフトセル ${parsed.cells.length} 件を保存しました`,
    });

    return NextResponse.json({
      ok: true,
      lockVersion: saveResult.nextLockVersion,
      evaluation: workspace.evaluation,
      assignments: workspace.assignments,
    });
  } catch (err) {
    return handleApiError(err);
  }
}
