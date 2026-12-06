"use client";

import React, { useState } from "react";
import { AlertTriangle, History, Save } from "lucide-react";

export interface CommonRuleRevision {
  id: string;
  revision_no: number;
  effective_from: string;
  effective_to: string | null;
  hard_constraints_json: {
    min_daily_headcount?: number;
    recommended_daily_headcount?: number;
    max_daily_minutes?: number;
    max_weekly_minutes?: number;
    monthly_work_days_min?: number;
    monthly_work_days_max?: number;
    monthly_holidays_min?: number;
    max_consecutive_work_days?: number;
    min_rest_interval_minutes?: number;
    weekend_work_policy?: "fair" | "rotate" | "no_restriction";
    holiday_work_policy?: "fair" | "closed_default" | "no_restriction";
    treat_regular_day_off_request_as_hard?: boolean;
    check_prev_month_consecutive?: boolean;
  };
  soft_weights_json: {
    day_off_request_penalty?: number;
    work_preference_penalty?: number;
    recommended_headcount_shortage_penalty?: number;
    monthly_days_deviation_penalty?: number;
    weekend_fairness_penalty?: number;
    consecutive_work_penalty?: number;
    band_fairness_penalty?: number;
    workload_concentration_penalty?: number;
  };
  notes: string;
  created_at: string;
  created_by_name: string | null;
}

export interface CommonRuleSetInfo {
  id: string;
  name: string;
  description: string;
  lock_version: number;
}

interface Props {
  initialRuleSet: CommonRuleSetInfo | null;
  initialRevisions: CommonRuleRevision[];
  canWrite: boolean;
}

const SOFT_WEIGHT_FIELDS: { key: keyof CommonRuleRevision["soft_weights_json"]; label: string; help: string }[] = [
  { key: "day_off_request_penalty", label: "希望休の優先度重み", help: "通常の希望休が反映できない場合のペナルティ" },
  { key: "work_preference_penalty", label: "出勤・AM/PM希望の重み", help: "出勤希望や時間帯希望との不一致ペナルティ" },
  { key: "recommended_headcount_shortage_penalty", label: "推奨人数不足の重み", help: "最低人数は満たすが推奨人数に届かない場合" },
  { key: "monthly_days_deviation_penalty", label: "勤務日数均等化の重み", help: "目標勤務日数からの乖離ペナルティ" },
  { key: "weekend_fairness_penalty", label: "土日祝勤務公平性の重み", help: "スタッフ間の土日祝勤務回数の偏り抑制" },
  { key: "consecutive_work_penalty", label: "連続勤務抑制の重み", help: "上限内でも連続勤務を減らす重み" },
  { key: "band_fairness_penalty", label: "AM/PM/中行公平性の重み", help: "時間帯区分ごとの偏りを少なくする重み" },
  { key: "workload_concentration_penalty", label: "特定スタッフ負担集中回避", help: "総勤務時間の偏り・集中を避ける重み" },
];

export function CommonRulesClient({
  initialRuleSet,
  initialRevisions,
  canWrite,
}: Props) {
  const [ruleSet, setRuleSet] = useState<CommonRuleSetInfo | null>(initialRuleSet);
  const [revisions, setRevisions] = useState<CommonRuleRevision[]>(initialRevisions);
  const latest = revisions[0];

  const [effectiveFrom, setEffectiveFrom] = useState(
    latest?.effective_from || "2026-12-01"
  );
  const [effectiveTo, setEffectiveTo] = useState(latest?.effective_to || "");
  const [notes, setNotes] = useState("");

  const [hard, setHard] = useState({
    min_daily_headcount: latest?.hard_constraints_json.min_daily_headcount ?? 2,
    recommended_daily_headcount: latest?.hard_constraints_json.recommended_daily_headcount ?? 3,
    max_daily_minutes: latest?.hard_constraints_json.max_daily_minutes ?? 540,
    max_weekly_minutes: latest?.hard_constraints_json.max_weekly_minutes ?? 2400,
    monthly_work_days_min: latest?.hard_constraints_json.monthly_work_days_min ?? 16,
    monthly_work_days_max: latest?.hard_constraints_json.monthly_work_days_max ?? 23,
    monthly_holidays_min: latest?.hard_constraints_json.monthly_holidays_min ?? 8,
    max_consecutive_work_days: latest?.hard_constraints_json.max_consecutive_work_days ?? 5,
    min_rest_interval_minutes: latest?.hard_constraints_json.min_rest_interval_minutes ?? 660,
    weekend_work_policy: latest?.hard_constraints_json.weekend_work_policy ?? "fair",
    holiday_work_policy: latest?.hard_constraints_json.holiday_work_policy ?? "fair",
    treat_regular_day_off_request_as_hard:
      latest?.hard_constraints_json.treat_regular_day_off_request_as_hard ?? false,
    check_prev_month_consecutive:
      latest?.hard_constraints_json.check_prev_month_consecutive ?? true,
  });

  const [soft, setSoft] = useState({
    day_off_request_penalty: latest?.soft_weights_json.day_off_request_penalty ?? 1000,
    work_preference_penalty: latest?.soft_weights_json.work_preference_penalty ?? 400,
    recommended_headcount_shortage_penalty:
      latest?.soft_weights_json.recommended_headcount_shortage_penalty ?? 300,
    monthly_days_deviation_penalty:
      latest?.soft_weights_json.monthly_days_deviation_penalty ?? 200,
    weekend_fairness_penalty: latest?.soft_weights_json.weekend_fairness_penalty ?? 150,
    consecutive_work_penalty: latest?.soft_weights_json.consecutive_work_penalty ?? 120,
    band_fairness_penalty: latest?.soft_weights_json.band_fairness_penalty ?? 100,
    workload_concentration_penalty:
      latest?.soft_weights_json.workload_concentration_penalty ?? 80,
  });

  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  function loadRevisionIntoForm(rev: CommonRuleRevision) {
    setEffectiveFrom(rev.effective_from);
    setEffectiveTo(rev.effective_to || "");
    setHard({
      min_daily_headcount: rev.hard_constraints_json.min_daily_headcount ?? 2,
      recommended_daily_headcount: rev.hard_constraints_json.recommended_daily_headcount ?? 3,
      max_daily_minutes: rev.hard_constraints_json.max_daily_minutes ?? 540,
      max_weekly_minutes: rev.hard_constraints_json.max_weekly_minutes ?? 2400,
      monthly_work_days_min: rev.hard_constraints_json.monthly_work_days_min ?? 16,
      monthly_work_days_max: rev.hard_constraints_json.monthly_work_days_max ?? 23,
      monthly_holidays_min: rev.hard_constraints_json.monthly_holidays_min ?? 8,
      max_consecutive_work_days: rev.hard_constraints_json.max_consecutive_work_days ?? 5,
      min_rest_interval_minutes: rev.hard_constraints_json.min_rest_interval_minutes ?? 660,
      weekend_work_policy: rev.hard_constraints_json.weekend_work_policy ?? "fair",
      holiday_work_policy: rev.hard_constraints_json.holiday_work_policy ?? "fair",
      treat_regular_day_off_request_as_hard:
        rev.hard_constraints_json.treat_regular_day_off_request_as_hard ?? false,
      check_prev_month_consecutive:
        rev.hard_constraints_json.check_prev_month_consecutive ?? true,
    });
    setSoft({
      day_off_request_penalty: rev.soft_weights_json.day_off_request_penalty ?? 1000,
      work_preference_penalty: rev.soft_weights_json.work_preference_penalty ?? 400,
      recommended_headcount_shortage_penalty:
        rev.soft_weights_json.recommended_headcount_shortage_penalty ?? 300,
      monthly_days_deviation_penalty:
        rev.soft_weights_json.monthly_days_deviation_penalty ?? 200,
      weekend_fairness_penalty: rev.soft_weights_json.weekend_fairness_penalty ?? 150,
      consecutive_work_penalty: rev.soft_weights_json.consecutive_work_penalty ?? 120,
      band_fairness_penalty: rev.soft_weights_json.band_fairness_penalty ?? 100,
      workload_concentration_penalty:
        rev.soft_weights_json.workload_concentration_penalty ?? 80,
    });
    setMsg({ type: "ok", text: `第${rev.revision_no}版の内容を編集フォームに読み込みました。` });
  }

  async function handleSaveNewRevision(e: React.FormEvent) {
    e.preventDefault();
    if (!ruleSet) return;
    setMsg(null);
    setSaving(true);
    try {
      const res = await fetch("/api/settings/common-rules", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ruleSetId: ruleSet.id,
          lockVersion: ruleSet.lock_version,
          effectiveFrom,
          effectiveTo: effectiveTo || null,
          notes,
          hardConstraints: hard,
          softWeights: soft,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setMsg({ type: "err", text: data.error || "保存に失敗しました。" });
        return;
      }

      const freshRes = await fetch("/api/settings/common-rules");
      if (freshRes.ok) {
        const fresh = await freshRes.json();
        setRuleSet(fresh.ruleSet);
        setRevisions(fresh.revisions || []);
      }
      setNotes("");
      setMsg({
        type: "ok",
        text: `共通ルールの第${data.revisionNo}版を保存しました（過去月の確定済みシフトには影響しません）。`,
      });
    } catch {
      setMsg({ type: "err", text: "通信エラーが発生しました。" });
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-6">
      {/* 法令・就業規則に関する注意表示 */}
      <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 flex items-start gap-3 text-xs text-amber-900">
        <AlertTriangle className="h-5 w-5 text-amber-600 shrink-0 mt-0.5" />
        <div>
          <div className="font-bold">法令・就業規則に基づく設定上の注意</div>
          <p className="mt-0.5 leading-relaxed">
            初期表示されている数値は動作検証用の仮サンプルであり、労働基準法等の法的基準を保証するものではありません。必ず貴院の就業規則・36協定・関連法令に準拠した正しい数値を管理者が入力・保存してください。変更時は新しいリビジョン（版）として保存され、過去の確定済みシフトは変更されません。
          </p>
        </div>
      </div>

      {msg && (
        <div
          className={`rounded-xl border px-4 py-3 text-sm ${
            msg.type === "ok"
              ? "bg-emerald-50 border-emerald-200 text-emerald-800"
              : "bg-rose-50 border-rose-200 text-rose-800"
          }`}
        >
          {msg.text}
        </div>
      )}

      <form onSubmit={handleSaveNewRevision} className="space-y-6">
        {/* 適用期間・ハード制約 */}
        <section className="bg-white rounded-xl border border-slate-200 p-5 shadow-sm space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
            <div>
              <h2 className="text-sm font-bold text-slate-900">
                1. ハード制約（必須勤務条件）・基本設定
              </h2>
              <p className="text-xs text-slate-500">
                自動作成時に必ず遵守される条件です。満たせない場合は無断で緩めず「解なし」として警告します。
              </p>
            </div>
            {latest && (
              <span className="rounded-full bg-indigo-100 px-3 py-1 text-xs font-semibold text-indigo-800">
                現行: 第{latest.revision_no}版（適用開始: {latest.effective_from}）
              </span>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 text-sm">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                適用開始日（必須）
              </label>
              <input
                type="date"
                required
                disabled={!canWrite}
                value={effectiveFrom}
                onChange={(e) => setEffectiveFrom(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                適用終了日（任意）
              </label>
              <input
                type="date"
                disabled={!canWrite}
                value={effectiveTo}
                onChange={(e) => setEffectiveTo(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                改定メモ
              </label>
              <input
                disabled={!canWrite}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="例: 翌月から最大連勤を5日に改定"
                className="w-full rounded-lg border border-slate-300 px-3 py-2"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 text-sm pt-2">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                1日最低勤務人数（名）
              </label>
              <input
                type="number"
                min={0}
                disabled={!canWrite}
                value={hard.min_daily_headcount}
                onChange={(e) =>
                  setHard({ ...hard, min_daily_headcount: Number(e.target.value) })
                }
                className="w-full rounded-lg border border-slate-300 px-3 py-2"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                1日推奨勤務人数（名）
              </label>
              <input
                type="number"
                min={0}
                disabled={!canWrite}
                value={hard.recommended_daily_headcount}
                onChange={(e) =>
                  setHard({ ...hard, recommended_daily_headcount: Number(e.target.value) })
                }
                className="w-full rounded-lg border border-slate-300 px-3 py-2"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                最大連続勤務日数（日）
              </label>
              <input
                type="number"
                min={1}
                max={31}
                disabled={!canWrite}
                value={hard.max_consecutive_work_days}
                onChange={(e) =>
                  setHard({ ...hard, max_consecutive_work_days: Number(e.target.value) })
                }
                className="w-full rounded-lg border border-slate-300 px-3 py-2"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                1日の最大勤務時間（分）
              </label>
              <input
                type="number"
                min={60}
                max={1440}
                step={30}
                disabled={!canWrite}
                value={hard.max_daily_minutes}
                onChange={(e) =>
                  setHard({ ...hard, max_daily_minutes: Number(e.target.value) })
                }
                className="w-full rounded-lg border border-slate-300 px-3 py-2"
              />
              <span className="text-[11px] text-slate-400">
                ＝ {(hard.max_daily_minutes / 60).toFixed(1)} 時間
              </span>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                週の最大勤務時間（分）
              </label>
              <input
                type="number"
                min={60}
                max={10080}
                step={60}
                disabled={!canWrite}
                value={hard.max_weekly_minutes}
                onChange={(e) =>
                  setHard({ ...hard, max_weekly_minutes: Number(e.target.value) })
                }
                className="w-full rounded-lg border border-slate-300 px-3 py-2"
              />
              <span className="text-[11px] text-slate-400">
                ＝ {(hard.max_weekly_minutes / 60).toFixed(1)} 時間
              </span>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                必要な勤務間休息（分）
              </label>
              <input
                type="number"
                min={0}
                max={1440}
                step={30}
                disabled={!canWrite}
                value={hard.min_rest_interval_minutes}
                onChange={(e) =>
                  setHard({ ...hard, min_rest_interval_minutes: Number(e.target.value) })
                }
                className="w-full rounded-lg border border-slate-300 px-3 py-2"
              />
              <span className="text-[11px] text-slate-400">
                ＝ {(hard.min_rest_interval_minutes / 60).toFixed(1)} 時間
              </span>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                月間勤務日数 下限（日）
              </label>
              <input
                type="number"
                min={0}
                max={31}
                disabled={!canWrite}
                value={hard.monthly_work_days_min}
                onChange={(e) =>
                  setHard({ ...hard, monthly_work_days_min: Number(e.target.value) })
                }
                className="w-full rounded-lg border border-slate-300 px-3 py-2"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                月間勤務日数 上限（日）
              </label>
              <input
                type="number"
                min={1}
                max={31}
                disabled={!canWrite}
                value={hard.monthly_work_days_max}
                onChange={(e) =>
                  setHard({ ...hard, monthly_work_days_max: Number(e.target.value) })
                }
                className="w-full rounded-lg border border-slate-300 px-3 py-2"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                月間最低休日数（日）
              </label>
              <input
                type="number"
                min={0}
                max={31}
                disabled={!canWrite}
                value={hard.monthly_holidays_min}
                onChange={(e) =>
                  setHard({ ...hard, monthly_holidays_min: Number(e.target.value) })
                }
                className="w-full rounded-lg border border-slate-300 px-3 py-2"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2 border-t border-slate-100 text-xs">
            <label className="flex items-start gap-2.5 cursor-pointer">
              <input
                type="checkbox"
                disabled={!canWrite}
                checked={hard.treat_regular_day_off_request_as_hard}
                onChange={(e) =>
                  setHard({
                    ...hard,
                    treat_regular_day_off_request_as_hard: e.target.checked,
                  })
                }
                className="mt-0.5"
              />
              <span>
                <strong className="text-slate-900">
                  承認済みの通常「希望休」を必ず休み扱い（ハード制約）にする
                </strong>
                <span className="block text-slate-500">
                  オフの場合は可能な限り優先（ソフト制約）として反映し、反映不可分を一覧表示します。確定休暇・承認済み有休は常に必須です。
                </span>
              </span>
            </label>
            <label className="flex items-start gap-2.5 cursor-pointer">
              <input
                type="checkbox"
                disabled={!canWrite}
                checked={hard.check_prev_month_consecutive}
                onChange={(e) =>
                  setHard({ ...hard, check_prev_month_consecutive: e.target.checked })
                }
                className="mt-0.5"
              />
              <span>
                <strong className="text-slate-900">前月末からの連続勤務を引き継いで判定する</strong>
                <span className="block text-slate-500">
                  前月末の勤務状況を参照し、月初で最大連続勤務日数を超過しないようにします。
                </span>
              </span>
            </label>
          </div>
        </section>

        {/* ソフト制約・重み */}
        <section className="bg-white rounded-xl border border-slate-200 p-5 shadow-sm space-y-4">
          <div className="border-b border-slate-100 pb-3">
            <h2 className="text-sm font-bold text-slate-900">
              2. ソフト制約（優先度・重み付け設定）
            </h2>
            <p className="text-xs text-slate-500">
              値が大きいほどシフト自動作成時に強く優先されます（0〜10000で自由に変更可能）。
            </p>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            {SOFT_WEIGHT_FIELDS.map((f) => (
              <div
                key={f.key}
                className="rounded-lg border border-slate-200 p-3 flex items-center justify-between gap-3"
              >
                <div className="min-w-0">
                  <div className="text-xs font-bold text-slate-800">{f.label}</div>
                  <div className="text-[11px] text-slate-500">{f.help}</div>
                </div>
                <input
                  type="number"
                  min={0}
                  max={10000}
                  step={10}
                  disabled={!canWrite}
                  value={soft[f.key]}
                  onChange={(e) =>
                    setSoft({ ...soft, [f.key]: Number(e.target.value) })
                  }
                  className="w-24 rounded-lg border border-slate-300 px-2.5 py-1.5 text-sm font-mono text-right shrink-0"
                />
              </div>
            ))}
          </div>

          {canWrite && (
            <div className="flex justify-end pt-2">
              <button
                type="submit"
                disabled={saving}
                className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-60 cursor-pointer"
              >
                <Save className="h-4 w-4" />
                {saving ? "保存中..." : "新しいリビジョンとして保存"}
              </button>
            </div>
          )}
        </section>
      </form>

      {/* 改定履歴 */}
      <section className="bg-white rounded-xl border border-slate-200 p-5 shadow-sm space-y-3">
        <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
          <History className="h-4 w-4 text-indigo-600" />
          共通ルール改定履歴（過去シフト再現用スナップショット）
        </h3>
        <div className="overflow-x-auto">
          <table className="min-w-full divide-y divide-slate-200 text-xs">
            <thead className="bg-slate-50 text-slate-600 font-semibold">
              <tr>
                <th className="px-3 py-2 text-left">版</th>
                <th className="px-3 py-2 text-left">適用期間</th>
                <th className="px-3 py-2 text-left">主要条件（連勤/1日/週）</th>
                <th className="px-3 py-2 text-left">メモ</th>
                <th className="px-3 py-2 text-left">作成者 / 日時</th>
                <th className="px-3 py-2 text-right">操作</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {revisions.map((rev) => (
                <tr key={rev.id}>
                  <td className="px-3 py-2 font-mono font-bold text-indigo-700">
                    v{rev.revision_no}
                  </td>
                  <td className="px-3 py-2 font-mono">
                    {rev.effective_from} 〜 {rev.effective_to ?? "無期限"}
                  </td>
                  <td className="px-3 py-2 text-slate-700">
                    最大連勤 {rev.hard_constraints_json.max_consecutive_work_days ?? "—"}日 / 1日{" "}
                    {rev.hard_constraints_json.max_daily_minutes ?? "—"}分 / 週{" "}
                    {rev.hard_constraints_json.max_weekly_minutes ?? "—"}分
                  </td>
                  <td className="px-3 py-2 text-slate-600">{rev.notes || "—"}</td>
                  <td className="px-3 py-2 text-slate-500">
                    {rev.created_by_name || "システム"} (
                    {new Date(rev.created_at).toLocaleString("ja-JP", {
                      timeZone: "Asia/Tokyo",
                    })}
                    )
                  </td>
                  <td className="px-3 py-2 text-right">
                    <button
                      type="button"
                      onClick={() => loadRevisionIntoForm(rev)}
                      className="text-indigo-600 hover:underline cursor-pointer"
                    >
                      フォームに読込
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
