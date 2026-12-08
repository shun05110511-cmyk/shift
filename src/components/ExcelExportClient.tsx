"use client";

import React, { useMemo, useState } from "react";
import {
  AlertTriangle,
  Download,
  FileSpreadsheet,
  History,
  Printer,
  Save,
} from "lucide-react";
import type { LoadedMonthWorkspace } from "@/lib/schedules/queries";
import { formatMinute } from "@/lib/rules/validators";

export interface ExportProfileRow {
  id: string;
  name: string;
  paper_size: "A3" | "A4";
  orientation: "landscape" | "portrait";
  max_staff_per_page: number;
  include_gross_headcount_col: boolean;
  is_default: boolean;
}

export interface ExportHistoryRow {
  id: string;
  file_name: string;
  exported_at: string;
  exported_by_name: string | null;
  version_no: number;
  version_label: string;
  year: number;
  month: number;
}

interface Props {
  initialWorkspace: LoadedMonthWorkspace;
  initialProfiles: ExportProfileRow[];
  initialHistory: ExportHistoryRow[];
  organizationName: string;
  worksiteName: string;
}

const WEEKDAYS = ["日", "月", "火", "水", "木", "金", "土"];

export function ExcelExportClient({
  initialWorkspace,
  initialProfiles,
  initialHistory,
  organizationName,
  worksiteName,
}: Props) {
  const [workspace, setWorkspace] = useState(initialWorkspace);
  const [profiles, setProfiles] = useState(initialProfiles);
  const [history, setHistory] = useState(initialHistory);

  const defProf = initialProfiles.find((p) => p.is_default) ?? initialProfiles[0];
  const [profileId, setProfileId] = useState<string>(defProf?.id ?? "");
  const [paperSize, setPaperSize] = useState<"A3" | "A4">(defProf?.paper_size ?? "A3");
  const [maxStaffPerPage, setMaxStaffPerPage] = useState<number>(
    defProf?.max_staff_per_page ?? 14
  );
  const [includeGross, setIncludeGross] = useState<boolean>(
    defProf?.include_gross_headcount_col ?? false
  );
  const [newProfileName, setNewProfileName] = useState("");
  const [previewTab, setPreviewTab] = useState<1 | 2 | 3 | 4>(1);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  const year = workspace.scheduleMonth.year;
  const month = workspace.scheduleMonth.month;

  const attById = useMemo(
    () => new Map(workspace.attendanceTypes.map((a) => [a.id, a])),
    [workspace.attendanceTypes]
  );
  const assignMap = useMemo(
    () => new Map(workspace.assignments.map((a) => [`${a.staff_id}|${a.target_date}`, a])),
    [workspace.assignments]
  );
  const dailyMap = useMemo(
    () => new Map(workspace.evaluation.dailyRows.map((d) => [d.date, d])),
    [workspace.evaluation.dailyRows]
  );

  const horizontalPages = Math.max(
    1,
    Math.ceil(workspace.staff.length / Math.max(4, maxStaffPerPage))
  );

  async function reload(y: number, m: number, verId?: string) {
    setBusy(true);
    try {
      const q = new URLSearchParams({ year: String(y), month: String(m) });
      if (verId) q.set("versionId", verId);
      const res = await fetch(`/api/schedules/export?${q.toString()}`);
      if (res.ok) {
        const data = await res.json();
        setWorkspace(data.workspace);
        setProfiles(data.profiles || []);
        setHistory(data.history || []);
      }
    } finally {
      setBusy(false);
    }
  }

  function applyProfile(id: string) {
    setProfileId(id);
    const p = profiles.find((x) => x.id === id);
    if (!p) return;
    setPaperSize(p.paper_size);
    setMaxStaffPerPage(p.max_staff_per_page);
    setIncludeGross(p.include_gross_headcount_col);
  }

  async function handleSaveProfile() {
    if (!newProfileName.trim()) {
      setMsg({ type: "err", text: "保存するプロファイル名を入力してください。" });
      return;
    }
    setBusy(true);
    setMsg(null);
    try {
      const res = await fetch("/api/schedules/export/profiles", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: newProfileName.trim(),
          paperSize,
          orientation: "landscape",
          maxStaffPerPage: Number(maxStaffPerPage),
          includeGrossHeadcountCol: includeGross,
          isDefault: false,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        setMsg({ type: "err", text: json.error || "保存に失敗しました。" });
        return;
      }
      setNewProfileName("");
      setMsg({ type: "ok", text: "Excel出力設定プロファイルを保存しました。" });
      await reload(year, month, workspace.activeVersion.id);
    } finally {
      setBusy(false);
    }
  }

  async function handleDownload() {
    setBusy(true);
    setMsg(null);
    try {
      const res = await fetch("/api/schedules/export/download", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          year,
          month,
          versionId: workspace.activeVersion.id,
          profileId: profileId || null,
          paperSize,
          orientation: "landscape",
          maxStaffPerPage: Number(maxStaffPerPage),
          includeGrossHeadcountCol: includeGross,
        }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        setMsg({ type: "err", text: err.error || "Excelの生成に失敗しました。" });
        return;
      }

      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `月間シフト表_${year}年${month}月_v${workspace.activeVersion.version_no}.xlsx`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);

      setMsg({
        type: "ok",
        text: `Excelファイル（4シート・${paperSize}横・横${horizontalPages}ページ設定）をダウンロードしました。`,
      });
      await reload(year, month, workspace.activeVersion.id);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-5">
      {/* 直接編集非同期の明示（仕様書13-6必須） */}
      <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-900 flex items-start gap-2.5">
        <AlertTriangle className="h-4 w-4 text-amber-600 shrink-0 mt-0.5" />
        <div>
          <strong>ご注意（Excel編集の扱い）：</strong>
          ダウンロードしたExcelファイルをMicrosoft Excel等で直接編集しても、アプリ側のデータベースには自動反映されません。シフト内容を変更する場合はアプリ内の「月間シフト編集」画面から編集し、再度Excel出力を行ってください。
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

      {/* 出力設定・印刷設定パネル */}
      <section className="bg-white rounded-xl border border-slate-200 p-5 shadow-sm space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2.5">
            <select
              value={`${year}-${String(month).padStart(2, "0")}`}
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
              value={workspace.activeVersion.id}
              onChange={(e) => reload(year, month, e.target.value)}
              className="rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white"
            >
              {workspace.versions.map((v) => (
                <option key={v.id} value={v.id}>
                  v{v.version_no}: {v.label}
                  {v.is_finalized ? " [確定]" : ""}
                </option>
              ))}
            </select>

            <select
              value={profileId}
              onChange={(e) => applyProfile(e.target.value)}
              className="rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white"
            >
              {profiles.map((p) => (
                <option key={p.id} value={p.id}>
                  設定: {p.name}
                </option>
              ))}
            </select>
          </div>

          <button
            type="button"
            disabled={busy}
            onClick={handleDownload}
            className="inline-flex items-center gap-2 rounded-xl bg-emerald-600 px-5 py-2.5 text-sm font-bold text-white hover:bg-emerald-700 shadow-sm cursor-pointer disabled:opacity-50"
          >
            <Download className="h-4 w-4" />
            {busy ? "Excel生成中..." : "Excel (.xlsx) をダウンロード"}
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 pt-3 border-t border-slate-100 text-xs items-end">
          <div>
            <label className="block font-semibold text-slate-700 mb-1">
              印刷用紙サイズ（横向き）
            </label>
            <select
              value={paperSize}
              onChange={(e) => {
                const sz = e.target.value as "A3" | "A4";
                setPaperSize(sz);
                setMaxStaffPerPage(sz === "A3" ? 14 : 9);
              }}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 bg-white text-sm"
            >
              <option value="A3">A3 横（標準推奨）</option>
              <option value="A4">A4 横</option>
            </select>
          </div>
          <div>
            <label className="block font-semibold text-slate-700 mb-1">
              1ページあたり最大スタッフ数
            </label>
            <input
              type="number"
              min={4}
              max={40}
              value={maxStaffPerPage}
              onChange={(e) => setMaxStaffPerPage(Number(e.target.value))}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
          </div>
          <label className="flex items-center gap-2 pb-2 cursor-pointer">
            <input
              type="checkbox"
              checked={includeGross}
              onChange={(e) => setIncludeGross(e.target.checked)}
            />
            延べ人数列（AM+中行+PM）を追加出力する
          </label>
          <div className="rounded-lg bg-slate-50 border border-slate-200 px-3 py-2 text-slate-700 flex items-center gap-2">
            <Printer className="h-4 w-4 text-indigo-600 shrink-0" />
            <span>
              印刷予想: <strong>{paperSize}横</strong> / 横<strong>{horizontalPages}</strong>
              ページ（対象 {workspace.staff.length}名）
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-100 text-xs">
          <input
            value={newProfileName}
            onChange={(e) => setNewProfileName(e.target.value)}
            placeholder="現在の設定を新プロファイル名で保存..."
            className="rounded-lg border border-slate-300 px-3 py-1.5 w-64"
          />
          <button
            type="button"
            disabled={busy}
            onClick={handleSaveProfile}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-300 px-3 py-1.5 font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
          >
            <Save className="h-3.5 w-3.5" />
            設定プロファイルを保存
          </button>
        </div>
      </section>

      {/* 出力前4シートプレビュー */}
      <section className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
        <div className="px-4 pt-3 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap gap-1 text-xs">
            {[
              { id: 1 as const, label: "シート1: 月間シフト表" },
              { id: 2 as const, label: "シート2: 時間帯別配置チェック" },
              { id: 3 as const, label: "シート3: スタッフ別集計" },
              { id: 4 as const, label: "シート4: 勤務区分凡例・出力条件" },
            ].map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setPreviewTab(t.id)}
                className={`px-3 py-2 rounded-t-lg font-semibold border-b-2 cursor-pointer ${
                  previewTab === t.id
                    ? "border-indigo-600 text-indigo-700 bg-indigo-50/60"
                    : "border-transparent text-slate-500 hover:text-slate-800"
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>
          <span className="text-xs text-slate-400 pb-2 flex items-center gap-1">
            <FileSpreadsheet className="h-3.5 w-3.5" />
            出力前プレビュー
          </span>
        </div>

        <div className="p-4 overflow-auto max-h-[540px]">
          {previewTab === 1 && (
            <table className="border-collapse text-xs w-full">
              <thead className="bg-slate-100">
                <tr>
                  <th className="border border-slate-300 px-2 py-1.5">日付</th>
                  <th className="border border-slate-300 px-2 py-1.5">曜</th>
                  {workspace.staff.map((st) => (
                    <th key={st.id} className="border border-slate-300 px-2 py-1.5 whitespace-nowrap">
                      {st.display_name}
                    </th>
                  ))}
                  <th className="border border-slate-300 px-2 py-1.5">AM</th>
                  <th className="border border-slate-300 px-2 py-1.5">中行</th>
                  <th className="border border-slate-300 px-2 py-1.5">PM</th>
                  <th className="border border-slate-300 bg-indigo-50 px-2 py-1.5">合計</th>
                  {includeGross && (
                    <th className="border border-slate-300 px-2 py-1.5">延べ</th>
                  )}
                  <th className="border border-slate-300 px-2 py-1.5">必要</th>
                  <th className="border border-slate-300 px-2 py-1.5">不足</th>
                  <th className="border border-slate-300 px-2 py-1.5">備考</th>
                </tr>
              </thead>
              <tbody>
                {workspace.dates.map((dateStr) => {
                  const dInfo = dailyMap.get(dateStr)!;
                  const dow = dInfo.dayOfWeek;
                  return (
                    <tr key={dateStr}>
                      <td className="border border-slate-300 px-2 py-1 text-center font-mono">
                        {month}/{Number(dateStr.slice(-2))}
                      </td>
                      <td
                        className={`border border-slate-300 px-2 py-1 text-center font-bold ${
                          dow === 0 || dInfo.isHoliday
                            ? "text-rose-600 bg-rose-50"
                            : dow === 6
                              ? "text-sky-600 bg-sky-50"
                              : ""
                        }`}
                      >
                        {WEEKDAYS[dow]}
                      </td>
                      {workspace.staff.map((st) => {
                        const a = assignMap.get(`${st.id}|${dateStr}`);
                        const att = a?.primary_attendance_type_id
                          ? attById.get(a.primary_attendance_type_id)
                          : undefined;
                        return (
                          <td
                            key={st.id}
                            style={
                              att
                                ? { backgroundColor: att.bg_color, color: att.text_color }
                                : undefined
                            }
                            className="border border-slate-300 px-1.5 py-1 text-center font-bold"
                          >
                            {a?.display_symbol || ""}
                          </td>
                        );
                      })}
                      <td className="border border-slate-300 px-1.5 py-1 text-center font-mono">
                        {dInfo.amCount}
                      </td>
                      <td className="border border-slate-300 px-1.5 py-1 text-center font-mono">
                        {dInfo.midCount}
                      </td>
                      <td className="border border-slate-300 px-1.5 py-1 text-center font-mono">
                        {dInfo.pmCount}
                      </td>
                      <td className="border border-slate-300 px-1.5 py-1 text-center font-mono font-bold bg-indigo-50/60">
                        {dInfo.uniqueOnsiteCount}
                      </td>
                      {includeGross && (
                        <td className="border border-slate-300 px-1.5 py-1 text-center font-mono">
                          {dInfo.grossBandCount}
                        </td>
                      )}
                      <td className="border border-slate-300 px-1.5 py-1 text-center font-mono">
                        {dInfo.isClosed ? 0 : dInfo.requiredMinHeadcount}
                      </td>
                      <td
                        className={`border border-slate-300 px-1.5 py-1 text-center font-mono font-bold ${
                          dInfo.shortageCount > 0 ? "bg-rose-200 text-rose-900" : ""
                        }`}
                      >
                        {dInfo.shortageCount}
                      </td>
                      <td className="border border-slate-300 px-2 py-1 text-slate-600">
                        {dInfo.exceptionNames.join("・")}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}

          {previewTab === 2 && (
            <table className="min-w-full divide-y divide-slate-200 text-xs">
              <thead className="bg-slate-50 font-semibold">
                <tr>
                  <th className="px-3 py-2 text-left">日付</th>
                  <th className="px-3 py-2 text-left">時間帯</th>
                  <th className="px-3 py-2 text-center">必要人数</th>
                  <th className="px-3 py-2 text-center">実人数</th>
                  <th className="px-3 py-2 text-center">不足</th>
                  <th className="px-3 py-2 text-left">必要資格</th>
                  <th className="px-3 py-2 text-center">配置/必要</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {workspace.evaluation.timeSlotChecks.map((c, idx) => (
                  <tr key={idx}>
                    <td className="px-3 py-1.5 font-mono">{c.date}</td>
                    <td className="px-3 py-1.5">{c.label}</td>
                    <td className="px-3 py-1.5 text-center font-mono">{c.requiredHeadcount}</td>
                    <td className="px-3 py-1.5 text-center font-mono">{c.actualOnsiteCount}</td>
                    <td className="px-3 py-1.5 text-center font-mono text-rose-700 font-bold">
                      {c.shortageCount}
                    </td>
                    <td className="px-3 py-1.5">{c.requiredSkillName || "—"}</td>
                    <td className="px-3 py-1.5 text-center font-mono">
                      {c.requiredSkillCount > 0
                        ? `${c.actualSkillCount}/${c.requiredSkillCount}`
                        : "—"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}

          {previewTab === 3 && (
            <table className="min-w-full divide-y divide-slate-200 text-xs">
              <thead className="bg-slate-50 font-semibold">
                <tr>
                  <th className="px-3 py-2 text-left">スタッフ名</th>
                  <th className="px-3 py-2 text-center">出勤</th>
                  <th className="px-3 py-2 text-center">休日</th>
                  <th className="px-3 py-2 text-center">有休</th>
                  <th className="px-3 py-2 text-center">AM/PM/中行</th>
                  <th className="px-3 py-2 text-center">講座/出勤扱</th>
                  <th className="px-3 py-2 text-center">勤務時間(h)</th>
                  <th className="px-3 py-2 text-center">最大連勤</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {workspace.evaluation.staffSummaries.map((s) => (
                  <tr key={s.staffId}>
                    <td className="px-3 py-1.5 font-semibold">{s.fullName}</td>
                    <td className="px-3 py-1.5 text-center font-mono">{s.workDays}</td>
                    <td className="px-3 py-1.5 text-center font-mono">{s.offDays}</td>
                    <td className="px-3 py-1.5 text-center font-mono">{s.paidLeaveDays}</td>
                    <td className="px-3 py-1.5 text-center font-mono">
                      {s.amCount}/{s.pmCount}/{s.midCount}
                    </td>
                    <td className="px-3 py-1.5 text-center font-mono">
                      {s.lectureCount}/{s.deemedWorkDays}
                    </td>
                    <td className="px-3 py-1.5 text-center font-mono">
                      {(s.totalWorkMinutes / 60).toFixed(1)}
                    </td>
                    <td className="px-3 py-1.5 text-center font-mono">
                      {s.maxConsecutiveWorkDays}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}

          {previewTab === 4 && (
            <div className="space-y-4 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 bg-slate-50 rounded-lg border border-slate-200 p-3">
                <div>組織 / 拠点: <strong>{organizationName} / {worksiteName}</strong></div>
                <div>対象年月: <strong>{year}年{month}月（{workspace.dates.length}日）</strong></div>
                <div>バージョン: <strong>v{workspace.activeVersion.version_no}: {workspace.activeVersion.label}</strong></div>
                <div>印刷設定: <strong>{paperSize}横 / 1ページ最大{maxStaffPerPage}名</strong></div>
              </div>
              <div className="flex flex-wrap gap-2">
                {workspace.attendanceTypes.map((a) => (
                  <div
                    key={a.id}
                    className="rounded-lg border border-slate-200 px-2.5 py-1.5 flex items-center gap-2"
                  >
                    <span
                      className="rounded border border-slate-300 px-2 py-0.5 font-bold"
                      style={{ backgroundColor: a.bg_color, color: a.text_color }}
                    >
                      {a.excel_symbol}
                    </span>
                    <span>{a.name}</span>
                    <span className="text-slate-400 font-mono">
                      {a.default_start_minute !== null
                        ? `${formatMinute(a.default_start_minute)}-${formatMinute(a.default_end_minute)}`
                        : "—"}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </section>

      {/* Excel出力履歴 */}
      <section className="bg-white rounded-xl border border-slate-200 p-5 shadow-sm space-y-3">
        <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
          <History className="h-4 w-4 text-indigo-600" />
          Excel出力履歴（{history.length}件）
        </h3>
        <div className="overflow-x-auto">
          <table className="min-w-full divide-y divide-slate-200 text-xs">
            <thead className="bg-slate-50 text-slate-600 font-semibold">
              <tr>
                <th className="px-3 py-2 text-left">出力日時</th>
                <th className="px-3 py-2 text-left">ファイル名</th>
                <th className="px-3 py-2 text-left">対象月 / バージョン</th>
                <th className="px-3 py-2 text-left">実行者</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {history.map((h) => (
                <tr key={h.id}>
                  <td className="px-3 py-2 font-mono text-slate-600">
                    {new Date(h.exported_at).toLocaleString("ja-JP", {
                      timeZone: "Asia/Tokyo",
                    })}
                  </td>
                  <td className="px-3 py-2 font-medium text-slate-900">{h.file_name}</td>
                  <td className="px-3 py-2">
                    {h.year}年{h.month}月 / v{h.version_no}: {h.version_label}
                  </td>
                  <td className="px-3 py-2 text-slate-600">{h.exported_by_name || "—"}</td>
                </tr>
              ))}
              {history.length === 0 && (
                <tr>
                  <td colSpan={4} className="px-4 py-6 text-center text-slate-400">
                    まだExcel出力履歴はありません。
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
