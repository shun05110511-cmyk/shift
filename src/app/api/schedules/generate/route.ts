import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getDb } from "@/lib/db/client";
import { requirePermission } from "@/lib/auth/session";
import { ensureMonthAndInitialVersion } from "@/lib/schedules/queries";
import {
  buildSolverPayloadAndPreflight,
  executeAutoSolver,
} from "@/lib/solver/payload-builder";
import { writeAuditLog } from "@/lib/audit/logger";
import { handleApiError } from "@/lib/api/error";

export const dynamic = "force-dynamic";

const generateSchema = z.object({
  year: z.number().int().min(2020).max(2100),
  month: z.number().int().min(1).max(12),
  baseVersionId: z.string().uuid().nullable().optional().default(null),
  label: z.string().trim().max(80).optional(),
});

export async function POST(req: NextRequest) {
  try {
    const user = await requirePermission("schedule:generate");
    if (!user.worksiteId) {
      return NextResponse.json({ error: "拠点が未設定です。" }, { status: 400 });
    }
    const parsed = generateSchema.parse(await req.json());
    const db = await getDb();

    const { monthId } = await ensureMonthAndInitialVersion(
      user.worksiteId,
      parsed.year,
      parsed.month,
      user.id
    );

    const { payload, preflight, evalStaff } = await buildSolverPayloadAndPreflight({
      organizationId: user.organizationId,
      worksiteId: user.worksiteId,
      year: parsed.year,
      month: parsed.month,
      baseVersionId: parsed.baseVersionId,
    });

    if (!preflight.canProceed) {
      return NextResponse.json(
        {
          error: preflight.blockedReason || "事前チェックにより自動作成がブロックされました。",
          preflight,
        },
        { status: 400 }
      );
    }

    const solverResult = await executeAutoSolver(payload, evalStaff);
    let resultVersionId: string | null = null;
    let resultVersionNo: number | null = null;
    let resultVersionLabel: string | null = null;

    // 最適解・実行可能解のみ新バージョンとして保存（解なし時に違反シフトを完成扱いしない）
    if (solverResult.status === "optimal" || solverResult.status === "feasible") {
      const maxRes = await db.query<{ max_no: number }>(
        `SELECT COALESCE(MAX(version_no), 0)::int AS max_no
         FROM schedule_versions WHERE schedule_month_id = $1`,
        [monthId]
      );
      const nextNo = (maxRes.rows[0]?.max_no ?? 0) + 1;
      const defaultLabel = parsed.baseVersionId
        ? `第${nextNo}案（部分再計算）`
        : `第${nextNo}案（自動作成）`;
      resultVersionLabel = parsed.label || defaultLabel;
      resultVersionNo = nextNo;

      const revRes = await db.query<{ id: string }>(
        `SELECT rv.id FROM rule_revisions rv
         JOIN rule_sets rs ON rs.id = rv.rule_set_id
         WHERE rs.worksite_id = $1 AND rs.scope = 'common' AND rs.is_active = TRUE
         ORDER BY rv.revision_no DESC LIMIT 1`,
        [user.worksiteId]
      );

      const verIns = await db.query<{ id: string }>(
        `INSERT INTO schedule_versions (
           schedule_month_id, version_no, label, status, parent_version_id,
           rule_revision_id, attendance_types_snapshot, summary_metrics_json,
           created_by_user_id
         ) VALUES ($1,$2,$3,'candidate',$4,$5,$6::jsonb,$7::jsonb,$8)
         RETURNING id`,
        [
          monthId,
          nextNo,
          resultVersionLabel,
          parsed.baseVersionId,
          revRes.rows[0]?.id ?? null,
          JSON.stringify(payload.attendance_types),
          JSON.stringify(solverResult.evaluation?.metrics ?? {}),
          user.id,
        ]
      );
      resultVersionId = verIns.rows[0].id;

      // 生成された割当・セグメントを保存（固定セルの is_locked も保持）
      for (const a of solverResult.assignments) {
        const daIns = await db.query<{ id: string }>(
          `INSERT INTO daily_assignments (
             schedule_version_id, staff_id, target_date, primary_attendance_type_id,
             display_symbol, is_locked, source, note
           ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
           RETURNING id`,
          [
            resultVersionId,
            a.staff_id,
            a.target_date,
            a.primary_attendance_type_id,
            a.display_symbol,
            a.is_locked,
            a.source,
            a.note,
          ]
        );
        const dailyId = daIns.rows[0].id;
        for (const seg of a.segments) {
          await db.query(
            `INSERT INTO assignment_segments (
               daily_assignment_id, attendance_type_id, event_id, start_minute, end_minute,
               break_minutes, counts_work_day, counts_work_time, counts_onsite,
               counts_am, counts_pm, counts_mid, is_locked
             ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
            [
              dailyId,
              seg.attendance_type_id,
              seg.event_id ?? null,
              seg.start_minute,
              seg.end_minute,
              seg.break_minutes,
              seg.counts_work_day,
              seg.counts_work_time,
              seg.counts_onsite,
              seg.counts_am,
              seg.counts_pm,
              seg.counts_mid,
              seg.is_locked,
            ]
          );
        }
      }
    }

    // すべての実行履歴を solver_runs に保存（解なし・エラーも含む）
    const runIns = await db.query<{ id: string }>(
      `INSERT INTO solver_runs (
         schedule_month_id, base_version_id, result_version_id, status,
         input_snapshot_json, diagnostics_json, conflicts_json,
         duration_ms, executed_by_user_id
       ) VALUES ($1,$2,$3,$4,$5::jsonb,$6::jsonb,$7::jsonb,$8,$9)
       RETURNING id`,
      [
        monthId,
        parsed.baseVersionId,
        resultVersionId,
        solverResult.status,
        JSON.stringify({
          engine: solverResult.engine,
          staffCount: payload.staff.length,
          daysCount: payload.dates.length,
          lockedCellCount: payload.locked_assignments.length,
          approvedRequestCount: payload.approved_requests.length,
          eventCount: payload.events.length,
        }),
        JSON.stringify({
          engine: solverResult.engine,
          objectiveScore: solverResult.objectiveScore,
          unfulfilledRequests: solverResult.unfulfilledRequests,
          metrics: solverResult.evaluation?.metrics ?? null,
          errorMessage: solverResult.errorMessage ?? null,
        }),
        JSON.stringify(solverResult.infeasibleDiagnostics),
        solverResult.durationMs,
        user.id,
      ]
    );

    await writeAuditLog({
      organizationId: user.organizationId,
      actorUserId: user.id,
      action: "solver.run",
      entityType: "solver_run",
      entityId: runIns.rows[0].id,
      summary: `${parsed.year}年${parsed.month}月 シフト自動作成実行（結果: ${solverResult.status} / エンジン: ${solverResult.engine}）`,
      after: {
        status: solverResult.status,
        resultVersionId,
        infeasibleCount: solverResult.infeasibleDiagnostics.length,
        unfulfilledCount: solverResult.unfulfilledRequests.length,
      },
    });

    return NextResponse.json({
      runId: runIns.rows[0].id,
      status: solverResult.status,
      engine: solverResult.engine,
      durationMs: solverResult.durationMs,
      objectiveScore: solverResult.objectiveScore,
      resultVersionId,
      resultVersionNo,
      resultVersionLabel,
      infeasibleDiagnostics: solverResult.infeasibleDiagnostics,
      unfulfilledRequests: solverResult.unfulfilledRequests,
      evaluation: solverResult.evaluation ?? null,
      errorMessage: solverResult.errorMessage ?? null,
      preflight,
    });
  } catch (err) {
    return handleApiError(err);
  }
}
