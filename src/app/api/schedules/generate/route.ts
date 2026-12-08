import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getStore } from "@/lib/db/store";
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
    const store = await getStore();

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

    const saved = await store.mutate((tx) => {
      let resultVersionId: string | null = null;
      let resultVersionNo: number | null = null;
      let resultVersionLabel: string | null = null;

      // 最適解・実行可能解のみ新バージョンとして保存（解なし時に違反シフトを完成扱いしない）
      if (solverResult.status === "optimal" || solverResult.status === "feasible") {
        const monthVersions = tx.filter(
          "schedule_versions",
          (sv) => sv.schedule_month_id === monthId
        );
        const maxNo = monthVersions.reduce(
          (m, sv) => Math.max(m, Number(sv.version_no ?? 0)),
          0
        );
        const nextNo = maxNo + 1;
        const defaultLabel = parsed.baseVersionId
          ? `第${nextNo}案（部分再計算）`
          : `第${nextNo}案（自動作成）`;
        resultVersionLabel = parsed.label || defaultLabel;
        resultVersionNo = nextNo;

        const commonRuleSetIds = new Set(
          tx
            .filter(
              "rule_sets",
              (rs) =>
                rs.worksite_id === user.worksiteId &&
                rs.scope === "common" &&
                Boolean(rs.is_active)
            )
            .map((rs) => rs.id)
        );
        const latestRev = tx
          .filter("rule_revisions", (rv) =>
            commonRuleSetIds.has(String(rv.rule_set_id))
          )
          .sort((a, b) => Number(b.revision_no) - Number(a.revision_no))[0];

        const verIns = tx.insert("schedule_versions", {
          schedule_month_id: monthId,
          version_no: nextNo,
          label: resultVersionLabel,
          status: "candidate",
          parent_version_id: parsed.baseVersionId,
          rule_revision_id: latestRev?.id ?? null,
          attendance_types_snapshot: payload.attendance_types,
          summary_metrics_json: solverResult.evaluation?.metrics ?? {},
          is_finalized: false,
          is_published: false,
          finalized_at: null,
          finalized_by_user_id: null,
          created_by_user_id: user.id,
          lock_version: 1,
        });
        resultVersionId = verIns.id;

        // 生成された割当・セグメントを保存（固定セルの is_locked も保持）
        for (const a of solverResult.assignments) {
          const daIns = tx.insert("daily_assignments", {
            schedule_version_id: resultVersionId,
            staff_id: a.staff_id,
            target_date: a.target_date,
            primary_attendance_type_id: a.primary_attendance_type_id,
            display_symbol: a.display_symbol,
            is_locked: a.is_locked,
            source: a.source,
            note: a.note,
            lock_version: 1,
          });
          for (const seg of a.segments) {
            tx.insert("assignment_segments", {
              daily_assignment_id: daIns.id,
              attendance_type_id: seg.attendance_type_id,
              event_id: seg.event_id ?? null,
              start_minute: seg.start_minute,
              end_minute: seg.end_minute,
              break_minutes: seg.break_minutes,
              counts_work_day: seg.counts_work_day,
              counts_work_time: seg.counts_work_time,
              counts_onsite: seg.counts_onsite,
              counts_am: seg.counts_am,
              counts_pm: seg.counts_pm,
              counts_mid: seg.counts_mid,
              is_locked: seg.is_locked,
            });
          }
        }
      }

      // すべての実行履歴を solver_runs に保存（解なし・エラーも含む）
      const runIns = tx.insert("solver_runs", {
        schedule_month_id: monthId,
        base_version_id: parsed.baseVersionId,
        result_version_id: resultVersionId,
        status: solverResult.status,
        input_snapshot_json: {
          engine: solverResult.engine,
          staffCount: payload.staff.length,
          daysCount: payload.dates.length,
          lockedCellCount: payload.locked_assignments.length,
          approvedRequestCount: payload.approved_requests.length,
          eventCount: payload.events.length,
        },
        diagnostics_json: {
          engine: solverResult.engine,
          objectiveScore: solverResult.objectiveScore,
          unfulfilledRequests: solverResult.unfulfilledRequests,
          metrics: solverResult.evaluation?.metrics ?? null,
          errorMessage: solverResult.errorMessage ?? null,
        },
        conflicts_json: solverResult.infeasibleDiagnostics,
        duration_ms: solverResult.durationMs,
        executed_by_user_id: user.id,
      });

      return {
        runId: runIns.id,
        resultVersionId,
        resultVersionNo,
        resultVersionLabel,
      };
    });

    await writeAuditLog({
      organizationId: user.organizationId,
      actorUserId: user.id,
      action: "solver.run",
      entityType: "solver_run",
      entityId: saved.runId,
      summary: `${parsed.year}年${parsed.month}月 シフト自動作成実行（結果: ${solverResult.status} / エンジン: ${solverResult.engine}）`,
      after: {
        status: solverResult.status,
        resultVersionId: saved.resultVersionId,
        infeasibleCount: solverResult.infeasibleDiagnostics.length,
        unfulfilledCount: solverResult.unfulfilledRequests.length,
      },
    });

    return NextResponse.json({
      runId: saved.runId,
      status: solverResult.status,
      engine: solverResult.engine,
      durationMs: solverResult.durationMs,
      objectiveScore: solverResult.objectiveScore,
      resultVersionId: saved.resultVersionId,
      resultVersionNo: saved.resultVersionNo,
      resultVersionLabel: saved.resultVersionLabel,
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
