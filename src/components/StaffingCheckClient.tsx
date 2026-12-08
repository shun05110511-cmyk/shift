"use client";

import React, { useState } from "react";
import Link from "next/link";
import { AlertTriangle, CheckCircle2, Users } from "lucide-react";
import type { LoadedMonthWorkspace } from "@/lib/schedules/queries";

interface Props {
  initialData: LoadedMonthWorkspace;
}

const WEEKDAYS = ["日", "月", "火", "水", "木", "金", "土"];

export function StaffingCheckClient({ initialData }: Props) {
  const [data, setData] = useState(initialData);
  const [onlyShortages, setOnlyShortages] = useState(false);

  async function reload(y: number, m: number, verId?: string) {
    const q = new URLSearchParams({ year: String(y), month: String(m) });
    if (verId) q.set("versionId", verId);
    const res = await fetch(`/api/schedules/months?${q.toString()}`);
    if (res.ok) setData(await res.json());
  }

  const checks = onlyShortages
    ? data.evaluation.timeSlotChecks.filter(
        (c) => c.shortageCount > 0 || c.skillShortageCount > 0
      )
    : data.evaluation.timeSlotChecks;

  return (
    <div className="space-y-6">
      <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-sm flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <select
            value={`${data.scheduleMonth.year}-${String(data.scheduleMonth.month).padStart(2, "0")}`}
            onChange={(e) => {
              const [y, m] = e.target.value.split("-").map(Number);
              reload(y, m);
            }}
            className="rounded-lg border border-slate-300 px-3 py-2 text-sm font-bold bg-white"
          >
            {[
              [2026, 9],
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
          <select
            value={data.activeVersion.id}
            onChange={(e) =>
              reload(data.scheduleMonth.year, data.scheduleMonth.month, e.target.value)
            }
            className="rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white"
          >
            {data.versions.map((v) => (
              <option key={v.id} value={v.id}>
                v{v.version_no}: {v.label}
              </option>
            ))}
          </select>
          <label className="inline-flex items-center gap-1.5 text-xs ml-2 cursor-pointer">
            <input
              type="checkbox"
              checked={onlyShortages}
              onChange={(e) => setOnlyShortages(e.target.checked)}
            />
            不足がある時間帯のみ表示
          </label>
        </div>

        <Link
          href={`/schedules/editor?year=${data.scheduleMonth.year}&month=${data.scheduleMonth.month}&versionId=${data.activeVersion.id}`}
          className="rounded-lg bg-indigo-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-indigo-700"
        >
          シフト編集画面に戻る
        </Link>
      </div>

      {/* 時間帯別・資格者別配置チェック */}
      <section className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between">
          <h2 className="text-sm font-bold text-slate-900">
            1. 時間帯別 同時配置人数・必要資格者数チェック（講座等の現場外は除外）
          </h2>
          <span className="text-xs text-slate-500">{checks.length} 件</span>
        </div>
        <div className="overflow-x-auto max-h-[380px]">
          <table className="min-w-full divide-y divide-slate-200 text-xs">
            <thead className="bg-slate-50 text-slate-600 font-semibold sticky top-0">
              <tr>
                <th className="px-3 py-2.5 text-left">日付</th>
                <th className="px-3 py-2.5 text-left">時間帯 / 帯</th>
                <th className="px-3 py-2.5 text-center">必要人数</th>
                <th className="px-3 py-2.5 text-center">配置実人数</th>
                <th className="px-3 py-2.5 text-center">不足</th>
                <th className="px-3 py-2.5 text-left">必要資格者</th>
                <th className="px-3 py-2.5 text-center">判定</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {checks.map((c, idx) => {
                const hasErr = c.shortageCount > 0 || c.skillShortageCount > 0;
                return (
                  <tr key={idx} className={hasErr ? "bg-rose-50/50" : ""}>
                    <td className="px-3 py-2 font-mono font-semibold">{c.date}</td>
                    <td className="px-3 py-2">{c.label}</td>
                    <td className="px-3 py-2 text-center font-mono">{c.requiredHeadcount}</td>
                    <td className="px-3 py-2 text-center font-mono font-bold">
                      {c.actualOnsiteCount}
                    </td>
                    <td
                      className={`px-3 py-2 text-center font-mono font-bold ${
                        c.shortageCount > 0 ? "text-rose-700" : "text-slate-400"
                      }`}
                    >
                      {c.shortageCount}
                    </td>
                    <td className="px-3 py-2">
                      {c.requiredSkillName ? (
                        <span
                          className={
                            c.skillShortageCount > 0
                              ? "text-rose-700 font-bold"
                              : "text-slate-700"
                          }
                        >
                          {c.requiredSkillName}: {c.actualSkillCount}/{c.requiredSkillCount}名
                        </span>
                      ) : (
                        "—"
                      )}
                    </td>
                    <td className="px-3 py-2 text-center">
                      {hasErr ? (
                        <span className="inline-flex items-center gap-1 rounded-full bg-rose-100 px-2 py-0.5 text-rose-800 font-semibold">
                          <AlertTriangle className="h-3 w-3" />
                          不足
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2 py-0.5 text-emerald-800 font-medium">
                          <CheckCircle2 className="h-3 w-3" />
                          OK
                        </span>
                      )}
                    </td>
                  </tr>
                );
              })}
              {checks.length === 0 && (
                <tr>
                  <td colSpan={7} className="px-4 py-6 text-center text-slate-400">
                    表示対象の時間帯チェック項目がありません。
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* スタッフ別月間勤務集計 */}
      <section className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-200 flex items-center gap-2">
          <Users className="h-4 w-4 text-indigo-600" />
          <h2 className="text-sm font-bold text-slate-900">
            2. スタッフ別月間勤務集計（勤務時間・院内／院外分離・最大連続勤務）
          </h2>
        </div>
        <div className="overflow-x-auto">
          <table className="min-w-full divide-y divide-slate-200 text-xs">
            <thead className="bg-slate-50 text-slate-600 font-semibold">
              <tr>
                <th className="px-3 py-2.5 text-left">スタッフ</th>
                <th className="px-3 py-2.5 text-center">出勤日数</th>
                <th className="px-3 py-2.5 text-center">休日 / 有休</th>
                <th className="px-3 py-2.5 text-center">AM / 中行 / PM</th>
                <th className="px-3 py-2.5 text-center">講座 / 出勤扱い</th>
                <th className="px-3 py-2.5 text-center">合計時間</th>
                <th className="px-3 py-2.5 text-center">院内 / 院外(h)</th>
                <th className="px-3 py-2.5 text-center">最大連勤</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {data.evaluation.staffSummaries.map((s) => (
                <tr key={s.staffId}>
                  <td className="px-3 py-2">
                    <div className="font-semibold text-slate-900">{s.fullName}</div>
                    <div className="text-[11px] text-slate-400 font-mono">
                      {s.staffCode} / {s.jobTitle}
                    </div>
                  </td>
                  <td className="px-3 py-2 text-center font-mono font-bold">{s.workDays}日</td>
                  <td className="px-3 py-2 text-center font-mono">
                    {s.offDays} / {s.paidLeaveDays}
                  </td>
                  <td className="px-3 py-2 text-center font-mono">
                    {s.amCount} / {s.midCount} / {s.pmCount}
                  </td>
                  <td className="px-3 py-2 text-center font-mono">
                    {s.lectureCount} / {s.deemedWorkDays}
                  </td>
                  <td className="px-3 py-2 text-center font-mono font-bold text-indigo-900">
                    {(s.totalWorkMinutes / 60).toFixed(1)}h
                  </td>
                  <td className="px-3 py-2 text-center font-mono">
                    {(s.onsiteMinutes / 60).toFixed(1)} / {(s.offsiteMinutes / 60).toFixed(1)}
                  </td>
                  <td className="px-3 py-2 text-center font-mono font-semibold">
                    {s.maxConsecutiveWorkDays}日
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* 日別実人数 vs 延べ人数サマリー */}
      <section className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-200">
          <h2 className="text-sm font-bold text-slate-900">
            3. 日別配置人数一覧（合計＝院内実人数、AM+PM兼務は1名として計算）
          </h2>
        </div>
        <div className="overflow-x-auto max-h-[320px]">
          <table className="min-w-full divide-y divide-slate-200 text-xs">
            <thead className="bg-slate-50 text-slate-600 font-semibold sticky top-0">
              <tr>
                <th className="px-3 py-2 text-left">日付</th>
                <th className="px-3 py-2 text-center">AM</th>
                <th className="px-3 py-2 text-center">中行</th>
                <th className="px-3 py-2 text-center">PM</th>
                <th className="px-3 py-2 text-center">合計(実人数)</th>
                <th className="px-3 py-2 text-center">延べ(参考)</th>
                <th className="px-3 py-2 text-center">必要 / 不足</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {data.evaluation.dailyRows.map((d) => (
                <tr key={d.date} className={d.shortageCount > 0 ? "bg-rose-50/50" : ""}>
                  <td className="px-3 py-1.5 font-mono">
                    {d.date} ({WEEKDAYS[d.dayOfWeek]})
                  </td>
                  <td className="px-3 py-1.5 text-center font-mono">{d.amCount}</td>
                  <td className="px-3 py-1.5 text-center font-mono">{d.midCount}</td>
                  <td className="px-3 py-1.5 text-center font-mono">{d.pmCount}</td>
                  <td className="px-3 py-1.5 text-center font-mono font-bold text-indigo-800">
                    {d.uniqueOnsiteCount}
                  </td>
                  <td className="px-3 py-1.5 text-center font-mono text-slate-500">
                    {d.grossBandCount}
                  </td>
                  <td className="px-3 py-1.5 text-center font-mono">
                    {d.isClosed ? "休診" : `${d.requiredMinHeadcount} / 不足${d.shortageCount}`}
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
