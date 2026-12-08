"use client";

import React, { useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Cpu,
  History,
  Lock,
  Play,
  RefreshCw,
  XCircle,
} from "lucide-react";
import type {
  InfeasibleDiagnostic,
  PreflightReport,
  SolverStatus,
  UnfulfilledRequestItem,
} from "@/lib/solver/types";
import type { ScheduleEvaluationResult } from "@/lib/schedules/evaluator";

export interface VersionOption {
  id: string;
  version_no: number;
  label: string;
  status: string;
  is_finalized: boolean;
  is_published: boolean;
  locked_count: number;
}

export interface SolverRunHistoryItem {
  id: string;
  status: SolverStatus;
  duration_ms: number | null;
  created_at: string;
  diagnostics_json: {
    engine?: string;
    objectiveScore?: number | null;
    unfulfilledRequests?: UnfulfilledRequestItem[];
    errorMessage?: string | null;
  };
  conflicts_json: InfeasibleDiagnostic[];
  result_version_id: string | null;
  result_version_no: number | null;
  result_version_label: string | null;
  executed_by_name: string | null;
}

interface Props {
  initialYear: number;
  initialMonth: number;
  initialPreflight: PreflightReport;
  initialVersions: VersionOption[];
  initialRuns: SolverRunHistoryItem[];
}

const STATUS_META: Record<
  SolverStatus,
  { label: string; badgeClass: string; boxClass: string }
> = {
  optimal: {
    label: "最適解",
    badgeClass: "bg-emerald-100 text-emerald-800 border-emerald-300",
    boxClass: "bg-emerald-50 border-emerald-300 text-emerald-900",
  },
  feasible: {
    label: "実行可能解",
    badgeClass: "bg-sky-100 text-sky-800 border-sky-300",
    boxClass: "bg-sky-50 border-sky-300 text-sky-900",
  },
  infeasible: {
    label: "解なし（条件を満たす割当不可）",
    badgeClass: "bg-rose-100 text-rose-800 border-rose-300",
    boxClass: "bg-rose-50 border-rose-300 text-rose-900",
  },
  unknown: {
    label: "結果未確定（制限時間到達）",
    badgeClass: "bg-amber-100 text-amber-800 border-amber-300",
    boxClass: "bg-amber-50 border-amber-300 text-amber-900",
  },
  error: {
    label: "エラー",
    badgeClass: "bg-rose-100 text-rose-800 border-rose-300",
    boxClass: "bg-rose-50 border-rose-300 text-rose-900",
  },
};

export function ScheduleGenerateClient({
  initialYear,
  initialMonth,
  initialPreflight,
  initialVersions,
  initialRuns,
}: Props) {
  const [year, setYear] = useState(initialYear);
  const [month, setMonth] = useState(initialMonth);
  const [baseVersionId, setBaseVersionId] = useState<string>("");
  const [label, setLabel] = useState("");
  const [preflight, setPreflight] = useState<PreflightReport>(initialPreflight);
  const [versions, setVersions] = useState<VersionOption[]>(initialVersions);
  const [runs, setRuns] = useState<SolverRunHistoryItem[]>(initialRuns);
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [lastResult, setLastResult] = useState<{
    status: SolverStatus;
    engine: string;
    durationMs: number;
    objectiveScore: number | null;
    resultVersionId: string | null;
    resultVersionNo: number | null;
    resultVersionLabel: string | null;
    infeasibleDiagnostics: InfeasibleDiagnostic[];
    unfulfilledRequests: UnfulfilledRequestItem[];
    evaluation: ScheduleEvaluationResult | null;
    errorMessage: string | null;
  } | null>(null);

  async function refreshPreflight(y: number, m: number, baseId: string) {
    setBusy(true);
    setErrorMsg(null);
    try {
      const q = new URLSearchParams({ year: String(y), month: String(m) });
      if (baseId) q.set("baseVersionId", baseId);
      const res = await fetch(`/api/schedules/generate/preflight?${q.toString()}`);
      const json = await res.json();
      if (!res.ok) {
        setErrorMsg(json.error || "事前チェックの取得に失敗しました。");
        return;
      }
      setYear(y);
      setMonth(m);
      setBaseVersionId(baseId);
      setPreflight(json.preflight);
      setVersions(json.versions || []);
      setRuns(json.runs || []);
    } finally {
      setBusy(false);
    }
  }

  async function handleGenerate() {
    setBusy(true);
    setErrorMsg(null);
    try {
      const res = await fetch("/api/schedules/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          year,
          month,
          baseVersionId: baseVersionId || null,
          label: label.trim() || undefined,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        setErrorMsg(json.error || "自動作成の実行に失敗しました。");
        return;
      }
      setLastResult(json);
      setLabel("");
      await refreshPreflight(year, month, baseVersionId);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-5">
      {errorMsg && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800">
          {errorMsg}
        </div>
      )}

      {/* 実行設定パネル */}
      <section className="bg-white rounded-xl border border-slate-200 p-5 shadow-sm space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
            <Cpu className="h-4 w-4 text-indigo-600" />
            自動作成条件・部分再計算設定
          </h2>
          <span className="inline-flex items-center gap-1.5 rounded-full bg-indigo-50 border border-indigo-200 px-3 py-1 text-xs font-semibold text-indigo-800">
            実行エンジン:{" "}
            {preflight.solverEngineMode === "ortools-cpsat"
              ? "Python FastAPI + OR-Tools (CP-SAT)"
              : "組込決定論的制約充足ソルバー（生成AI不使用・OR-Tools接続対応）"}
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
          <div>
            <label className="block font-semibold text-slate-700 mb-1">対象年月</label>
            <select
              value={`${year}-${String(month).padStart(2, "0")}`}
              onChange={(e) => {
                const [y, m] = e.target.value.split("-").map(Number);
                setLastResult(null);
                refreshPreflight(y, m, "");
              }}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-bold bg-white"
            >
              {[
                [2026, 12],
                [2027, 1],
                [2027, 2],
                [2027, 3],
                [2028, 2],
              ].map(([y, m]) => (
                <option key={`${y}-${m}`} value={`${y}-${String(m).padStart(2, "0")}`}>
                  {y}年{m}月
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block font-semibold text-slate-700 mb-1">
              部分再計算ベース（固定セルを維持）
            </label>
            <select
              value={baseVersionId}
              onChange={(e) => refreshPreflight(year, month, e.target.value)}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white"
            >
              <option value="">新規全体作成（固定セル引継ぎなし）</option>
              {versions.map((v) => (
                <option key={v.id} value={v.id}>
                  v{v.version_no}: {v.label}（固定セル {v.locked_count}件）
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block font-semibold text-slate-700 mb-1">
              保存するバージョン名（任意）
            </label>
            <input
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              placeholder="空欄時は「第N案（自動作成）」"
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-100">
          <div className="text-xs text-slate-500">
            ※ 既存のシフトバージョンは削除されず、常に新しいバージョンとして保存されます。必須条件を満たせない場合は無断緩和せず「解なし」と診断を表示します。
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={() => refreshPreflight(year, month, baseVersionId)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              事前チェック再実行
            </button>
            <button
              type="button"
              disabled={busy || !preflight.canProceed}
              onClick={handleGenerate}
              className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-5 py-2.5 text-sm font-bold text-white hover:bg-indigo-700 disabled:opacity-50 cursor-pointer shadow-sm"
            >
              {baseVersionId ? <Lock className="h-4 w-4" /> : <Play className="h-4 w-4" />}
              {busy
                ? "計算中..."
                : baseVersionId
                  ? `固定セル(${preflight.lockedCellCount}件)を維持して部分再計算`
                  : "シフト自動作成を実行"}
            </button>
          </div>
        </div>
      </section>

      {/* 自動作成前チェック（Pre-flight） */}
      <section className="bg-white rounded-xl border border-slate-200 p-5 shadow-sm space-y-3">
        <h3 className="text-sm font-bold text-slate-900">
          自動作成前チェック（希望提出・承認・固定競合・人員／資格充足）
        </h3>

        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
          <div className="rounded-lg border border-slate-200 p-3">
            <div className="text-slate-500">希望未提出者</div>
            <div
              className={`mt-1 text-lg font-bold ${
                preflight.unsubmittedStaff.length > 0 ? "text-amber-700" : "text-emerald-700"
              }`}
            >
              {preflight.unsubmittedStaff.length} 名
            </div>
          </div>
          <div className="rounded-lg border border-slate-200 p-3">
            <div className="text-slate-500">希望未承認件数</div>
            <div
              className={`mt-1 text-lg font-bold ${
                preflight.pendingApprovalCount > 0 ? "text-amber-700" : "text-emerald-700"
              }`}
            >
              {preflight.pendingApprovalCount} 件
            </div>
            <div className="text-[10px] text-slate-400">未承認は確定休暇にしません</div>
          </div>
          <div className="rounded-lg border border-slate-200 p-3">
            <div className="text-slate-500">固定予定・休暇競合</div>
            <div
              className={`mt-1 text-lg font-bold ${
                preflight.fixedEventConflicts.length > 0 ? "text-rose-600" : "text-emerald-700"
              }`}
            >
              {preflight.fixedEventConflicts.length} 件
            </div>
          </div>
          <div className="rounded-lg border border-slate-200 p-3">
            <div className="text-slate-500">人員・資格の事前不足検知</div>
            <div
              className={`mt-1 text-lg font-bold ${
                preflight.feasibilityIssues.length > 0 ? "text-rose-600" : "text-emerald-700"
              }`}
            >
              {preflight.feasibilityIssues.length} 件
            </div>
          </div>
        </div>

        {preflight.fixedEventConflicts.length > 0 && (
          <div className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-xs text-rose-900 space-y-1">
            <div className="font-bold flex items-center justify-between">
              <span>固定特別予定と確定休暇の競合があります</span>
              <Link href="/events" className="underline text-rose-700">
                特別予定管理で調整 →
              </Link>
            </div>
            {preflight.fixedEventConflicts.map((c, i) => (
              <div key={i}>・{c.message}</div>
            ))}
          </div>
        )}

        {preflight.feasibilityIssues.length > 0 && (
          <div className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-xs text-rose-900 space-y-1">
            <div className="font-bold flex items-center justify-between">
              <span>必要人数・資格者数を満たせない可能性がある日時</span>
              <Link href="/settings/day-time-rules" className="underline text-rose-700">
                必要人数ルールを確認 →
              </Link>
            </div>
            {preflight.feasibilityIssues.slice(0, 12).map((d, i) => (
              <div key={i}>・{d.message}</div>
            ))}
          </div>
        )}
      </section>

      {/* 自動作成結果パネル */}
      {lastResult && (
        <section
          className={`rounded-xl border p-5 shadow-sm space-y-4 ${
            STATUS_META[lastResult.status].boxClass
          }`}
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              {lastResult.status === "optimal" || lastResult.status === "feasible" ? (
                <CheckCircle2 className="h-6 w-6 text-emerald-600" />
              ) : (
                <XCircle className="h-6 w-6 text-rose-600" />
              )}
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <span
                    className={`rounded-full border px-3 py-0.5 text-xs font-bold ${
                      STATUS_META[lastResult.status].badgeClass
                    }`}
                  >
                    計算結果: {STATUS_META[lastResult.status].label}
                  </span>
                  <span className="text-xs opacity-75 font-mono">
                    ({lastResult.durationMs}ms / {lastResult.engine})
                  </span>
                </div>
                {lastResult.resultVersionId && (
                  <p className="text-sm font-bold mt-1">
                    新バージョン「v{lastResult.resultVersionNo}: {lastResult.resultVersionLabel}」として保存しました。
                  </p>
                )}
              </div>
            </div>

            {lastResult.resultVersionId && (
              <Link
                href={`/schedules/editor?year=${year}&month=${month}&versionId=${lastResult.resultVersionId}`}
                className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-4 py-2 text-xs font-bold text-white hover:bg-indigo-700"
              >
                生成されたシフト表を開く・編集
                <ArrowRight className="h-4 w-4" />
              </Link>
            )}
          </div>

          {lastResult.errorMessage && (
            <div className="rounded-lg bg-white/80 p-3 text-xs text-rose-800">
              {lastResult.errorMessage}
            </div>
          )}

          {/* 解なし時の原因診断一覧 */}
          {lastResult.infeasibleDiagnostics.length > 0 && (
            <div className="bg-white rounded-xl border border-rose-200 p-4 space-y-2 text-xs text-slate-800">
              <div className="font-bold text-rose-900 flex items-center gap-1.5">
                <AlertTriangle className="h-4 w-4 text-rose-600" />
                作成不可能となった原因一覧（必須条件は自動解除していません）
              </div>
              {lastResult.infeasibleDiagnostics.map((d, idx) => (
                <div key={idx} className="rounded-lg bg-rose-50/70 border border-rose-200 p-2.5">
                  <div className="font-bold text-rose-900">{d.message}</div>
                  <div className="text-slate-600 mt-0.5">対処の目安: {d.suggestion}</div>
                </div>
              ))}
            </div>
          )}

          {/* 成功時の集計＆希望未反映一覧 */}
          {lastResult.evaluation && (
            <div className="bg-white rounded-xl border border-slate-200 p-4 space-y-4 text-xs text-slate-800">
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div>
                  <div className="text-slate-500">希望休反映率</div>
                  <div className="text-lg font-bold text-emerald-700">
                    {lastResult.evaluation.metrics.requestFulfillmentRate}%
                  </div>
                </div>
                <div>
                  <div className="text-slate-500">希望未反映件数</div>
                  <div className="text-lg font-bold text-amber-700">
                    {lastResult.unfulfilledRequests.length} 件
                  </div>
                </div>
                <div>
                  <div className="text-slate-500">人数不足日</div>
                  <div className="text-lg font-bold text-slate-900">
                    {lastResult.evaluation.metrics.totalShortageDays} 日
                  </div>
                </div>
                <div>
                  <div className="text-slate-500">必須ルール違反</div>
                  <div className="text-lg font-bold text-slate-900">
                    {lastResult.evaluation.metrics.errorCount} 件
                  </div>
                </div>
              </div>

              {lastResult.unfulfilledRequests.length > 0 && (
                <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 space-y-1">
                  <div className="font-bold text-amber-900">
                    反映できなかった希望一覧（{lastResult.unfulfilledRequests.length}件）
                  </div>
                  {lastResult.unfulfilledRequests.map((u, idx) => (
                    <div key={idx}>
                      ・{u.date} {u.staffName}：「{u.requestLabel}」→ 割当「{u.assignedSymbol}」
                    </div>
                  ))}
                </div>
              )}

              <div className="overflow-x-auto">
                <table className="min-w-full divide-y divide-slate-200">
                  <thead className="bg-slate-50 text-slate-600 font-semibold">
                    <tr>
                      <th className="px-2.5 py-2 text-left">スタッフ</th>
                      <th className="px-2.5 py-2 text-center">出勤日数</th>
                      <th className="px-2.5 py-2 text-center">休日 / 有休</th>
                      <th className="px-2.5 py-2 text-center">AM / 中行 / PM</th>
                      <th className="px-2.5 py-2 text-center">講座</th>
                      <th className="px-2.5 py-2 text-center">最大連勤</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {lastResult.evaluation.staffSummaries.map((s) => (
                      <tr key={s.staffId}>
                        <td className="px-2.5 py-1.5 font-semibold">{s.fullName}</td>
                        <td className="px-2.5 py-1.5 text-center font-mono">{s.workDays}日</td>
                        <td className="px-2.5 py-1.5 text-center font-mono">
                          {s.offDays} / {s.paidLeaveDays}
                        </td>
                        <td className="px-2.5 py-1.5 text-center font-mono">
                          {s.amCount} / {s.midCount} / {s.pmCount}
                        </td>
                        <td className="px-2.5 py-1.5 text-center font-mono">{s.lectureCount}</td>
                        <td className="px-2.5 py-1.5 text-center font-mono">
                          {s.maxConsecutiveWorkDays}日
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </section>
      )}

      {/* 自動作成実行履歴 */}
      <section className="bg-white rounded-xl border border-slate-200 p-5 shadow-sm space-y-3">
        <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
          <History className="h-4 w-4 text-indigo-600" />
          自動作成実行履歴（{runs.length}件）
        </h3>
        <div className="overflow-x-auto">
          <table className="min-w-full divide-y divide-slate-200 text-xs">
            <thead className="bg-slate-50 text-slate-600 font-semibold">
              <tr>
                <th className="px-3 py-2 text-left">実行日時</th>
                <th className="px-3 py-2 text-center">結果区分</th>
                <th className="px-3 py-2 text-left">生成バージョン</th>
                <th className="px-3 py-2 text-center">所要時間</th>
                <th className="px-3 py-2 text-left">実行者</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {runs.map((r) => (
                <tr key={r.id}>
                  <td className="px-3 py-2 font-mono text-slate-600">
                    {new Date(r.created_at).toLocaleString("ja-JP", {
                      timeZone: "Asia/Tokyo",
                    })}
                  </td>
                  <td className="px-3 py-2 text-center">
                    <span
                      className={`rounded-full border px-2 py-0.5 font-semibold ${
                        STATUS_META[r.status]?.badgeClass ?? ""
                      }`}
                    >
                      {STATUS_META[r.status]?.label ?? r.status}
                    </span>
                  </td>
                  <td className="px-3 py-2">
                    {r.result_version_id ? (
                      <Link
                        href={`/schedules/editor?year=${year}&month=${month}&versionId=${r.result_version_id}`}
                        className="text-indigo-600 hover:underline font-medium"
                      >
                        v{r.result_version_no}: {r.result_version_label}
                      </Link>
                    ) : (
                      <span className="text-slate-400">未生成（解なし等）</span>
                    )}
                  </td>
                  <td className="px-3 py-2 text-center font-mono">
                    {r.duration_ms !== null ? `${r.duration_ms}ms` : "—"}
                  </td>
                  <td className="px-3 py-2 text-slate-600">
                    {r.executed_by_name || "システム"}
                  </td>
                </tr>
              ))}
              {runs.length === 0 && (
                <tr>
                  <td colSpan={5} className="px-4 py-6 text-center text-slate-400">
                    まだこの月の自動作成履歴はありません。
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
