"use client";

import React, { useMemo, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  CheckCircle2,
  Copy,
  Download,
  Lock,
  Plus,
  RotateCcw,
  Save,
  Sparkles,
  Trash2,
  Unlock,
  X,
} from "lucide-react";
import type { LoadedMonthWorkspace } from "@/lib/schedules/queries";
import type { EvalDailyAssignment, EvalSegment } from "@/lib/schedules/evaluator";
import {
  formatMinute,
  parseTimeToMinute,
  validateNonOverlappingSegments,
} from "@/lib/rules/validators";

interface Props {
  initialData: LoadedMonthWorkspace;
}

const WEEKDAYS = ["日", "月", "火", "水", "木", "金", "土"];

interface SegmentDraft {
  attendanceTypeId: string;
  startTime: string;
  endTime: string;
  breakMinutes: number;
  countsOnsite: boolean;
  countsAm: boolean;
  countsMid: boolean;
  countsPm: boolean;
}

export function ShiftEditorClient({ initialData }: Props) {
  const [data, setData] = useState<LoadedMonthWorkspace>(initialData);
  const [year, setYear] = useState(initialData.scheduleMonth.year);
  const [month, setMonth] = useState(initialData.scheduleMonth.month);

  // ローカル編集中セル（key = `${staffId}|${date}`）
  const [draftCells, setDraftCells] = useState<Record<string, EvalDailyAssignment>>({});
  const [undoStack, setUndoStack] = useState<Record<string, EvalDailyAssignment>[]>([]);

  // 複数セル選択モード
  const [multiMode, setMultiMode] = useState(false);
  const [selectedKeys, setSelectedKeys] = useState<Set<string>>(new Set());
  const [batchTypeId, setBatchTypeId] = useState<string>(
    initialData.attendanceTypes[0]?.id ?? ""
  );
  const [batchLockMode, setBatchLockMode] = useState<"keep" | "lock" | "unlock">("keep");

  // 単一セル編集モーダル
  const [editingCell, setEditingCell] = useState<{
    staffId: string;
    staffName: string;
    date: string;
  } | null>(null);
  const [cellPrimaryTypeId, setCellPrimaryTypeId] = useState<string>("");
  const [cellIsLocked, setCellIsLocked] = useState(false);
  const [cellNote, setCellNote] = useState("");
  const [cellSegments, setCellSegments] = useState<SegmentDraft[]>([]);

  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  const attById = useMemo(
    () => new Map(data.attendanceTypes.map((a) => [a.id, a])),
    [data.attendanceTypes]
  );

  // DB保存済み + ローカル未保存ドラフトを合成した表示用マップ
  const mergedAssignMap = useMemo(() => {
    const map = new Map<string, EvalDailyAssignment>();
    for (const a of data.assignments) {
      map.set(`${a.staff_id}|${a.target_date}`, a);
    }
    for (const [k, v] of Object.entries(draftCells)) {
      map.set(k, v);
    }
    return map;
  }, [data.assignments, draftCells]);

  const dirtyCount = Object.keys(draftCells).length;
  const isFinalized = data.activeVersion.is_finalized;

  async function loadMonth(y: number, m: number, verId?: string) {
    setBusy(true);
    setMsg(null);
    try {
      const q = new URLSearchParams({ year: String(y), month: String(m) });
      if (verId) q.set("versionId", verId);
      const res = await fetch(`/api/schedules/months?${q.toString()}`);
      const json = await res.json();
      if (!res.ok) {
        setMsg({ type: "err", text: json.error || "シフトデータの読込に失敗しました。" });
        return;
      }
      setData(json);
      setYear(y);
      setMonth(m);
      setDraftCells({});
      setUndoStack([]);
      setSelectedKeys(new Set());
    } finally {
      setBusy(false);
    }
  }

  function pushDraftUpdate(updates: Record<string, EvalDailyAssignment>) {
    setUndoStack((prev) => [...prev.slice(-19), draftCells]);
    setDraftCells((prev) => ({ ...prev, ...updates }));
  }

  function handleUndo() {
    if (undoStack.length === 0) return;
    const prev = undoStack[undoStack.length - 1];
    setUndoStack((s) => s.slice(0, -1));
    setDraftCells(prev);
    setMsg({ type: "ok", text: "直前の編集を取り消しました（Undo）。" });
  }

  function openCellModal(staffId: string, staffName: string, date: string) {
    if (isFinalized) {
      setMsg({
        type: "err",
        text: "確定済みバージョンは直接編集できません。「修正版を複製」ボタンから新バージョンを作成して編集してください。",
      });
      return;
    }

    if (multiMode) {
      const key = `${staffId}|${date}`;
      setSelectedKeys((prev) => {
        const next = new Set(prev);
        if (next.has(key)) next.delete(key);
        else next.add(key);
        return next;
      });
      return;
    }

    const existing = mergedAssignMap.get(`${staffId}|${date}`);
    setEditingCell({ staffId, staffName, date });
    setCellPrimaryTypeId(existing?.primary_attendance_type_id ?? "");
    setCellIsLocked(existing?.is_locked ?? false);
    setCellNote(existing?.note ?? "");
    setCellSegments(
      (existing?.segments ?? []).map((s) => ({
        attendanceTypeId: s.attendance_type_id,
        startTime: formatMinute(s.start_minute),
        endTime: formatMinute(s.end_minute),
        breakMinutes: s.break_minutes,
        countsOnsite: s.counts_onsite,
        countsAm: s.counts_am,
        countsMid: s.counts_mid,
        countsPm: s.counts_pm,
      }))
    );
  }

  function applyPrimaryTypePreset(typeId: string) {
    setCellPrimaryTypeId(typeId);
    const att = attById.get(typeId);
    if (!att) {
      setCellSegments([]);
      return;
    }
    if (att.is_leave_type || att.default_start_minute === null || att.default_end_minute === null) {
      setCellSegments([]);
    } else {
      setCellSegments([
        {
          attendanceTypeId: att.id,
          startTime: formatMinute(att.default_start_minute),
          endTime: formatMinute(att.default_end_minute),
          breakMinutes: att.default_break_minutes,
          countsOnsite: att.counts_onsite,
          countsAm: att.counts_am,
          countsMid: att.counts_mid,
          countsPm: att.counts_pm,
        },
      ]);
    }
  }

  function applyTemplatePreset(templateId: string) {
    const tpl = data.shiftTemplates.find((t) => t.id === templateId);
    if (!tpl) return;
    setCellPrimaryTypeId(tpl.primary_attendance_type_id ?? tpl.segments[0]?.attendance_type_id ?? "");
    setCellSegments(
      tpl.segments.map((s) => ({
        attendanceTypeId: s.attendance_type_id,
        startTime: formatMinute(s.start_minute),
        endTime: formatMinute(s.end_minute),
        breakMinutes: s.break_minutes,
        countsOnsite: s.counts_onsite,
        countsAm: s.counts_am,
        countsMid: s.counts_mid,
        countsPm: s.counts_pm,
      }))
    );
  }

  function commitSingleCellEdit() {
    if (!editingCell) return;

    const convertedSegs: EvalSegment[] = cellSegments.map((s) => {
      const att = attById.get(s.attendanceTypeId);
      return {
        attendance_type_id: s.attendanceTypeId,
        start_minute: parseTimeToMinute(s.startTime) ?? 0,
        end_minute: parseTimeToMinute(s.endTime) ?? 0,
        break_minutes: Number(s.breakMinutes) || 0,
        counts_work_day: (att?.work_day_count_value ?? 1) > 0,
        counts_work_time: att?.work_time_count_mode !== "none",
        counts_onsite: s.countsOnsite,
        counts_am: s.countsAm,
        counts_mid: s.countsMid,
        counts_pm: s.countsPm,
        is_locked: cellIsLocked,
      };
    });

    if (convertedSegs.length > 1) {
      const err = validateNonOverlappingSegments(
        convertedSegs.map((s) => ({ startMinute: s.start_minute, endMinute: s.end_minute }))
      );
      if (err) {
        setMsg({ type: "err", text: err });
        return;
      }
    }

    const primaryAtt = cellPrimaryTypeId ? attById.get(cellPrimaryTypeId) : undefined;
    const displaySymbol =
      convertedSegs.length > 1
        ? convertedSegs
            .map((s) => attById.get(s.attendance_type_id)?.excel_symbol || "")
            .filter(Boolean)
            .slice(0, 2)
            .join("/")
        : primaryAtt?.excel_symbol ?? "";

    const key = `${editingCell.staffId}|${editingCell.date}`;
    pushDraftUpdate({
      [key]: {
        staff_id: editingCell.staffId,
        target_date: editingCell.date,
        primary_attendance_type_id: cellPrimaryTypeId || null,
        display_symbol: displaySymbol,
        is_locked: cellIsLocked,
        source: "manual",
        note: cellNote,
        segments: convertedSegs,
      },
    });
    setEditingCell(null);
  }

  function applyBatchEdit() {
    if (selectedKeys.size === 0) return;
    const att = batchTypeId ? attById.get(batchTypeId) : undefined;
    const updates: Record<string, EvalDailyAssignment> = {};

    for (const key of selectedKeys) {
      const [staffId, date] = key.split("|");
      const prev = mergedAssignMap.get(key);
      const nextLock =
        batchLockMode === "keep"
          ? (prev?.is_locked ?? false)
          : batchLockMode === "lock";

      if (!att) {
        updates[key] = {
          staff_id: staffId,
          target_date: date,
          primary_attendance_type_id: null,
          display_symbol: "",
          is_locked: nextLock,
          source: "manual",
          note: "",
          segments: [],
        };
      } else {
        const segs: EvalSegment[] =
          !att.is_leave_type &&
          att.default_start_minute !== null &&
          att.default_end_minute !== null
            ? [
                {
                  attendance_type_id: att.id,
                  start_minute: att.default_start_minute,
                  end_minute: att.default_end_minute,
                  break_minutes: att.default_break_minutes,
                  counts_work_day: att.work_day_count_value > 0,
                  counts_work_time: att.work_time_count_mode !== "none",
                  counts_onsite: att.counts_onsite,
                  counts_am: att.counts_am,
                  counts_mid: att.counts_mid,
                  counts_pm: att.counts_pm,
                  is_locked: nextLock,
                },
              ]
            : [];
        updates[key] = {
          staff_id: staffId,
          target_date: date,
          primary_attendance_type_id: att.id,
          display_symbol: att.excel_symbol,
          is_locked: nextLock,
          source: "manual",
          note: prev?.note ?? "",
          segments: segs,
        };
      }
    }

    pushDraftUpdate(updates);
    setSelectedKeys(new Set());
    setMsg({
      type: "ok",
      text: `${Object.keys(updates).length} セルへ一括反映しました。「保存する」を押してDBへ保存してください。`,
    });
  }

  async function handleSaveAll() {
    if (dirtyCount === 0) return;
    setBusy(true);
    setMsg(null);
    try {
      const cells = Object.values(draftCells).map((c) => ({
        staffId: c.staff_id,
        targetDate: c.target_date,
        primaryAttendanceTypeId: c.primary_attendance_type_id,
        displaySymbol: c.display_symbol,
        isLocked: c.is_locked,
        source: c.source,
        note: c.note,
        segments: c.segments.map((s) => ({
          attendanceTypeId: s.attendance_type_id,
          eventId: s.event_id ?? null,
          startMinute: s.start_minute,
          endMinute: s.end_minute,
          breakMinutes: s.break_minutes,
          countsWorkDay: s.counts_work_day,
          countsWorkTime: s.counts_work_time,
          countsOnsite: s.counts_onsite,
          countsAm: s.counts_am,
          countsMid: s.counts_mid,
          countsPm: s.counts_pm,
          isLocked: s.is_locked,
        })),
      }));

      const res = await fetch(
        `/api/schedules/versions/${data.activeVersion.id}/assignments`,
        {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            lockVersion: data.activeVersion.lock_version,
            cells,
          }),
        }
      );
      const json = await res.json();
      if (!res.ok) {
        setMsg({ type: "err", text: json.error || "保存に失敗しました。" });
        return;
      }

      setData((prev) => ({
        ...prev,
        activeVersion: { ...prev.activeVersion, lock_version: json.lockVersion },
        assignments: json.assignments,
        evaluation: json.evaluation,
      }));
      setDraftCells({});
      setUndoStack([]);
      setMsg({
        type: "ok",
        text: `${cells.length} セルを保存し、必要人数・ルール違反を再判定しました。`,
      });
    } finally {
      setBusy(false);
    }
  }

  async function handleApplyEventsAndLeaves() {
    setBusy(true);
    setMsg(null);
    try {
      const res = await fetch("/api/schedules/versions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "apply_events_and_leaves",
          year,
          month,
          targetVersionId: data.activeVersion.id,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        setMsg({ type: "err", text: json.error || "取り込みに失敗しました。" });
        return;
      }
      await loadMonth(year, month, data.activeVersion.id);
      setMsg({
        type: "ok",
        text: `承認済み確定休暇（${json.appliedLeaves}件）および固定特別予定（${json.appliedEvents}件）を固定セルとして取り込みました。`,
      });
    } finally {
      setBusy(false);
    }
  }

  async function handleCloneVersion() {
    setBusy(true);
    setMsg(null);
    try {
      const res = await fetch("/api/schedules/versions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "clone_version",
          year,
          month,
          sourceVersionId: data.activeVersion.id,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        setMsg({ type: "err", text: json.error || "複製に失敗しました。" });
        return;
      }
      await loadMonth(year, month, json.id);
      setMsg({
        type: "ok",
        text: `新しいバージョン「${json.label}（v${json.versionNo}）」を作成しました。`,
      });
    } finally {
      setBusy(false);
    }
  }

  const dailyByDate = useMemo(
    () => new Map(data.evaluation.dailyRows.map((d) => [d.date, d])),
    [data.evaluation.dailyRows]
  );

  return (
    <div className="space-y-4">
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

      {/* 上部コントロールバー */}
      <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-sm space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={`${year}-${String(month).padStart(2, "0")}`}
              onChange={(e) => {
                const [y, m] = e.target.value.split("-").map(Number);
                loadMonth(y, m);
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
                  {y}年{m}月（{new Date(Date.UTC(y, m, 0)).getUTCDate()}日）
                </option>
              ))}
            </select>

            <select
              value={data.activeVersion.id}
              onChange={(e) => loadMonth(year, month, e.target.value)}
              className="rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white"
            >
              {data.versions.map((v) => (
                <option key={v.id} value={v.id}>
                  v{v.version_no}: {v.label}
                  {v.is_published ? " [公開中]" : v.is_finalized ? " [確定]" : ""}
                </option>
              ))}
            </select>

            {dirtyCount > 0 ? (
              <span className="rounded-full bg-amber-100 border border-amber-300 px-2.5 py-1 text-xs font-semibold text-amber-900">
                未保存の変更: {dirtyCount} セル
              </span>
            ) : (
              <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 border border-emerald-200 px-2.5 py-1 text-xs font-medium text-emerald-800">
                <CheckCircle2 className="h-3.5 w-3.5" />
                保存済み (lock v{data.activeVersion.lock_version})
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs">
            {!isFinalized && (
              <>
                <button
                  type="button"
                  disabled={busy}
                  onClick={handleApplyEventsAndLeaves}
                  className="inline-flex items-center gap-1 rounded-lg border border-sky-300 bg-sky-50 px-3 py-2 font-semibold text-sky-800 hover:bg-sky-100 cursor-pointer"
                >
                  <Download className="h-3.5 w-3.5" />
                  確定休暇・固定予定を取込
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMultiMode((v) => !v);
                    setSelectedKeys(new Set());
                  }}
                  className={`inline-flex items-center gap-1 rounded-lg border px-3 py-2 font-semibold cursor-pointer ${
                    multiMode
                      ? "border-indigo-600 bg-indigo-600 text-white"
                      : "border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
                  }`}
                >
                  <Sparkles className="h-3.5 w-3.5" />
                  {multiMode ? "複数選択中" : "複数セル編集"}
                </button>
                <button
                  type="button"
                  disabled={undoStack.length === 0}
                  onClick={handleUndo}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-300 px-3 py-2 text-slate-700 hover:bg-slate-50 disabled:opacity-40 cursor-pointer"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  戻す
                </button>
                <button
                  type="button"
                  disabled={busy || dirtyCount === 0}
                  onClick={handleSaveAll}
                  className="inline-flex items-center gap-1 rounded-lg bg-indigo-600 px-4 py-2 font-bold text-white hover:bg-indigo-700 disabled:opacity-50 cursor-pointer"
                >
                  <Save className="h-3.5 w-3.5" />
                  保存する
                </button>
              </>
            )}
            <button
              type="button"
              disabled={busy}
              onClick={handleCloneVersion}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-300 px-3 py-2 text-slate-700 hover:bg-slate-50 cursor-pointer"
            >
              <Copy className="h-3.5 w-3.5" />
              修正版を複製
            </button>
            <Link
              href={`/schedules/staffing-check?year=${year}&month=${month}&versionId=${data.activeVersion.id}`}
              className="inline-flex items-center gap-1 rounded-lg border border-indigo-200 bg-indigo-50 px-3 py-2 font-semibold text-indigo-700 hover:bg-indigo-100"
            >
              配置詳細チェック →
            </Link>
          </div>
        </div>

        {/* 複数セル一括操作バー */}
        {multiMode && !isFinalized && (
          <div className="rounded-lg bg-indigo-50 border border-indigo-200 p-3 flex flex-wrap items-center gap-3 text-xs">
            <span className="font-bold text-indigo-900">
              選択中: {selectedKeys.size} セル
            </span>
            <select
              value={batchTypeId}
              onChange={(e) => setBatchTypeId(e.target.value)}
              className="rounded border border-indigo-300 bg-white px-2.5 py-1.5"
            >
              <option value="">（クリア／未割当）</option>
              {data.attendanceTypes.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}（{a.excel_symbol}）
                </option>
              ))}
            </select>
            <select
              value={batchLockMode}
              onChange={(e) =>
                setBatchLockMode(e.target.value as "keep" | "lock" | "unlock")
              }
              className="rounded border border-indigo-300 bg-white px-2.5 py-1.5"
            >
              <option value="keep">固定状態は維持</option>
              <option value="lock">まとめて固定する</option>
              <option value="unlock">固定を解除する</option>
            </select>
            <button
              type="button"
              disabled={selectedKeys.size === 0}
              onClick={applyBatchEdit}
              className="rounded-lg bg-indigo-600 px-3 py-1.5 font-bold text-white hover:bg-indigo-700 disabled:opacity-50 cursor-pointer"
            >
              選択セルに一括反映
            </button>
          </div>
        )}

        {/* リアルタイム違反・不足サマリー */}
        <div className="flex flex-wrap items-center gap-3 text-xs pt-2 border-t border-slate-100">
          <span className="text-slate-600">
            表示スタッフ: <strong>{data.staff.length}名</strong>（在籍期間連動）
          </span>
          <span
            className={`rounded-full px-2.5 py-0.5 font-semibold ${
              data.evaluation.metrics.totalShortageDays > 0
                ? "bg-rose-100 text-rose-800"
                : "bg-emerald-100 text-emerald-800"
            }`}
          >
            人数不足日: {data.evaluation.metrics.totalShortageDays}日
          </span>
          <span
            className={`rounded-full px-2.5 py-0.5 font-semibold ${
              data.evaluation.metrics.errorCount > 0
                ? "bg-rose-100 text-rose-800"
                : "bg-emerald-100 text-emerald-800"
            }`}
          >
            エラー違反: {data.evaluation.metrics.errorCount}件 / 警告:{" "}
            {data.evaluation.metrics.warningCount}件
          </span>
          <span className="text-slate-600">
            承認済み希望反映率:{" "}
            <strong>{data.evaluation.metrics.requestFulfillmentRate}%</strong>
          </span>
        </div>
      </div>

      {/* 月間シフト表（日付縦 × スタッフ横・固定見出し・横スクロール対応） */}
      <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
        <div className="overflow-auto max-h-[70vh]">
          <table className="border-collapse text-xs w-full">
            <thead className="sticky top-0 z-20 bg-slate-100 text-slate-700">
              <tr>
                <th className="sticky left-0 z-30 bg-slate-100 border border-slate-300 px-2 py-2.5 min-w-[54px] text-center">
                  日付
                </th>
                <th className="sticky left-[54px] z-30 bg-slate-100 border border-slate-300 px-2 py-2.5 min-w-[38px] text-center">
                  曜
                </th>
                {data.staff.map((st) => (
                  <th
                    key={st.id}
                    className="border border-slate-300 px-2 py-2 min-w-[78px] text-center whitespace-nowrap"
                  >
                    <div className="font-bold text-slate-900">{st.display_name}</div>
                    <div className="text-[10px] font-normal text-slate-500">
                      {st.job_title}
                    </div>
                  </th>
                ))}
                <th className="border border-slate-300 bg-sky-50 px-2 py-2 min-w-[44px] text-center">
                  AM
                </th>
                <th className="border border-slate-300 bg-slate-100 px-2 py-2 min-w-[44px] text-center">
                  中行
                </th>
                <th className="border border-slate-300 bg-amber-50 px-2 py-2 min-w-[44px] text-center">
                  PM
                </th>
                <th className="border border-slate-300 bg-indigo-50 px-2 py-2 min-w-[48px] text-center font-bold">
                  合計
                  <div className="text-[9px] font-normal">(実人数)</div>
                </th>
                <th className="border border-slate-300 bg-slate-100 px-2 py-2 min-w-[44px] text-center">
                  必要
                </th>
                <th className="border border-slate-300 bg-rose-50 px-2 py-2 min-w-[44px] text-center">
                  不足
                </th>
                <th className="border border-slate-300 bg-slate-100 px-2 py-2 min-w-[110px] text-left">
                  備考
                </th>
              </tr>
            </thead>
            <tbody>
              {data.dates.map((dateStr) => {
                const dayNum = Number(dateStr.slice(-2));
                const dRow = dailyByDate.get(dateStr);
                const dow = dRow?.dayOfWeek ?? 0;
                const isSat = dow === 6;
                const isSunOrHol = dow === 0 || Boolean(dRow?.isHoliday);
                const rowBg = dRow?.isClosed
                  ? "bg-slate-100"
                  : isSunOrHol
                    ? "bg-rose-50/50"
                    : isSat
                      ? "bg-sky-50/50"
                      : "bg-white";

                const hasShortage =
                  (dRow?.shortageCount ?? 0) > 0 ||
                  (dRow?.amShortage ?? 0) > 0 ||
                  (dRow?.pmShortage ?? 0) > 0;

                return (
                  <tr key={dateStr} className={rowBg}>
                    <td
                      className={`sticky left-0 z-10 border border-slate-300 px-2 py-1.5 text-center font-mono font-bold ${rowBg}`}
                    >
                      {month}/{dayNum}
                    </td>
                    <td
                      className={`sticky left-[54px] z-10 border border-slate-300 px-1.5 py-1.5 text-center font-bold ${rowBg} ${
                        isSunOrHol
                          ? "text-rose-600"
                          : isSat
                            ? "text-sky-600"
                            : "text-slate-700"
                      }`}
                    >
                      {WEEKDAYS[dow]}
                    </td>

                    {data.staff.map((st) => {
                      const key = `${st.id}|${dateStr}`;
                      const cell = mergedAssignMap.get(key);
                      const att = cell?.primary_attendance_type_id
                        ? attById.get(cell.primary_attendance_type_id)
                        : undefined;
                      const isDirty = Boolean(draftCells[key]);
                      const isSelected = selectedKeys.has(key);

                      return (
                        <td
                          key={st.id}
                          onClick={() => openCellModal(st.id, st.full_name, dateStr)}
                          style={
                            att
                              ? { backgroundColor: att.bg_color, color: att.text_color }
                              : undefined
                          }
                          className={`border border-slate-300 px-1 py-1 text-center cursor-pointer transition-all relative select-none hover:brightness-95 ${
                            isSelected ? "ring-2 ring-inset ring-indigo-600" : ""
                          } ${isDirty ? "outline-2 outline-amber-500 -outline-offset-2" : ""}`}
                          title={
                            cell?.segments.length
                              ? cell.segments
                                  .map(
                                    (s) =>
                                      `${formatMinute(s.start_minute)}-${formatMinute(
                                        s.end_minute
                                      )} ${attById.get(s.attendance_type_id)?.name ?? ""}`
                                  )
                                  .join(" / ")
                              : cell?.note || "クリックして編集"
                          }
                        >
                          <div className="min-h-[24px] flex flex-col items-center justify-center leading-tight">
                            <span className="font-bold text-xs">
                              {cell?.display_symbol || ""}
                            </span>
                            {cell && cell.segments.length > 1 && (
                              <span className="text-[9px] opacity-80">
                                ({cell.segments.length}枠)
                              </span>
                            )}
                          </div>
                          {cell?.is_locked && (
                            <Lock className="h-2.5 w-2.5 absolute top-0.5 right-0.5 opacity-70" />
                          )}
                        </td>
                      );
                    })}

                    <td
                      className={`border border-slate-300 px-1.5 py-1.5 text-center font-mono ${
                        (dRow?.amShortage ?? 0) > 0
                          ? "bg-rose-100 text-rose-800 font-bold"
                          : ""
                      }`}
                    >
                      {dRow?.amCount ?? 0}
                    </td>
                    <td className="border border-slate-300 px-1.5 py-1.5 text-center font-mono">
                      {dRow?.midCount ?? 0}
                    </td>
                    <td
                      className={`border border-slate-300 px-1.5 py-1.5 text-center font-mono ${
                        (dRow?.pmShortage ?? 0) > 0
                          ? "bg-rose-100 text-rose-800 font-bold"
                          : ""
                      }`}
                    >
                      {dRow?.pmCount ?? 0}
                    </td>
                    <td className="border border-slate-300 px-1.5 py-1.5 text-center font-mono font-bold text-indigo-900 bg-indigo-50/40">
                      {dRow?.uniqueOnsiteCount ?? 0}
                    </td>
                    <td className="border border-slate-300 px-1.5 py-1.5 text-center font-mono text-slate-600">
                      {dRow?.isClosed ? "休" : (dRow?.requiredMinHeadcount ?? 0)}
                    </td>
                    <td
                      className={`border border-slate-300 px-1.5 py-1.5 text-center font-mono font-bold ${
                        hasShortage ? "bg-rose-200 text-rose-900" : "text-slate-400"
                      }`}
                    >
                      {dRow?.shortageCount ?? 0}
                    </td>
                    <td className="border border-slate-300 px-2 py-1 text-[11px] text-slate-600 truncate max-w-[140px]">
                      {dRow?.exceptionNames.join("・") || ""}
                    </td>
                  </tr>
                );
              })}

              {/* 下部：スタッフ別月間集計行 */}
              <tr className="bg-slate-100 font-bold border-t-2 border-slate-400">
                <td
                  colSpan={2}
                  className="sticky left-0 z-10 bg-slate-100 border border-slate-300 px-2 py-1.5 text-center"
                >
                  出勤日数
                </td>
                {data.evaluation.staffSummaries.map((s) => (
                  <td
                    key={s.staffId}
                    className="border border-slate-300 px-1 py-1.5 text-center font-mono"
                  >
                    {s.workDays}
                  </td>
                ))}
                <td colSpan={7} className="border border-slate-300 bg-slate-50 px-2 text-[11px] font-normal text-slate-500">
                  ※ 保存後に最新集計へ更新
                </td>
              </tr>
              <tr className="bg-slate-50">
                <td
                  colSpan={2}
                  className="sticky left-0 z-10 bg-slate-50 border border-slate-300 px-2 py-1 text-center font-semibold"
                >
                  休日 / 有休
                </td>
                {data.evaluation.staffSummaries.map((s) => (
                  <td
                    key={s.staffId}
                    className="border border-slate-300 px-1 py-1 text-center font-mono text-[11px]"
                  >
                    {s.offDays} / {s.paidLeaveDays}
                  </td>
                ))}
                <td colSpan={7} className="border border-slate-300" />
              </tr>
              <tr className="bg-slate-50">
                <td
                  colSpan={2}
                  className="sticky left-0 z-10 bg-slate-50 border border-slate-300 px-2 py-1 text-center font-semibold"
                >
                  勤務時間(h)
                </td>
                {data.evaluation.staffSummaries.map((s) => (
                  <td
                    key={s.staffId}
                    className="border border-slate-300 px-1 py-1 text-center font-mono text-[11px]"
                  >
                    {(s.totalWorkMinutes / 60).toFixed(1)}
                  </td>
                ))}
                <td colSpan={7} className="border border-slate-300" />
              </tr>
            </tbody>
          </table>
        </div>
      </div>

      {/* 違反・警告リスト */}
      {data.evaluation.violations.length > 0 && (
        <section className="bg-white rounded-xl border border-slate-200 p-4 shadow-sm space-y-2">
          <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 text-rose-600" />
            検出された人数不足・ルール違反（{data.evaluation.violations.length}件）
          </h3>
          <div className="max-h-56 overflow-y-auto space-y-1 text-xs">
            {data.evaluation.violations.slice(0, 40).map((v, idx) => (
              <div
                key={idx}
                className={`rounded px-2.5 py-1.5 border ${
                  v.severity === "error"
                    ? "bg-rose-50 border-rose-200 text-rose-900"
                    : "bg-amber-50 border-amber-200 text-amber-900"
                }`}
              >
                <strong>{v.severity === "error" ? "[違反]" : "[警告]"}</strong> {v.message}
              </div>
            ))}
          </div>
        </section>
      )}

      {/* 単一セル編集モーダル（複数時間帯セグメント・テンプレート・固定対応） */}
      {editingCell && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="bg-white rounded-2xl border border-slate-200 shadow-xl w-full max-w-2xl max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200">
              <div>
                <h3 className="font-bold text-slate-900">
                  セル編集 — {editingCell.staffName}（{editingCell.date}）
                </h3>
                <p className="text-xs text-slate-500">
                  単一区分・テンプレート適用・複数時間帯（院内＋講座等）の併用が可能です。
                </p>
              </div>
              <button
                type="button"
                onClick={() => setEditingCell(null)}
                className="p-1 rounded-lg text-slate-400 hover:bg-slate-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="p-5 space-y-4 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    代表勤務区分（クイック選択）
                  </label>
                  <select
                    value={cellPrimaryTypeId}
                    onChange={(e) => applyPrimaryTypePreset(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white"
                  >
                    <option value="">（未割当・クリア）</option>
                    {data.attendanceTypes.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.name}（{a.excel_symbol}）
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    勤務時間テンプレートを適用
                  </label>
                  <select
                    defaultValue=""
                    onChange={(e) => {
                      if (e.target.value) applyTemplatePreset(e.target.value);
                    }}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white"
                  >
                    <option value="">テンプレートを選択...</option>
                    {data.shiftTemplates.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* 複数時間帯セグメント明細 */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="font-bold text-slate-800">
                    時間帯別セグメント（複数併用可・重複不可）
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      const defAtt = data.attendanceTypes[0];
                      setCellSegments((prev) => [
                        ...prev,
                        {
                          attendanceTypeId: defAtt?.id ?? "",
                          startTime: "13:00",
                          endTime: "16:00",
                          breakMinutes: 0,
                          countsOnsite: defAtt?.counts_onsite ?? true,
                          countsAm: defAtt?.counts_am ?? false,
                          countsMid: defAtt?.counts_mid ?? false,
                          countsPm: defAtt?.counts_pm ?? false,
                        },
                      ]);
                    }}
                    className="inline-flex items-center gap-1 rounded border border-indigo-200 bg-indigo-50 px-2.5 py-1 font-semibold text-indigo-700 cursor-pointer"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    時間帯を追加
                  </button>
                </div>

                {cellSegments.map((seg, i) => (
                  <div
                    key={i}
                    className="rounded-lg border border-slate-200 bg-slate-50 p-2.5 space-y-2"
                  >
                    <div className="grid grid-cols-12 gap-2 items-end">
                      <div className="col-span-4">
                        <label className="block text-[10px] text-slate-500">区分</label>
                        <select
                          value={seg.attendanceTypeId}
                          onChange={(e) => {
                            const att = attById.get(e.target.value);
                            setCellSegments((prev) =>
                              prev.map((x, idx) =>
                                idx === i
                                  ? {
                                      ...x,
                                      attendanceTypeId: e.target.value,
                                      countsOnsite: att?.counts_onsite ?? x.countsOnsite,
                                      countsAm: att?.counts_am ?? false,
                                      countsMid: att?.counts_mid ?? false,
                                      countsPm: att?.counts_pm ?? false,
                                    }
                                  : x
                              )
                            );
                          }}
                          className="w-full rounded border border-slate-300 px-2 py-1 bg-white"
                        >
                          {data.attendanceTypes.map((a) => (
                            <option key={a.id} value={a.id}>
                              {a.name}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div className="col-span-3">
                        <label className="block text-[10px] text-slate-500">開始</label>
                        <input
                          type="time"
                          value={seg.startTime}
                          onChange={(e) =>
                            setCellSegments((prev) =>
                              prev.map((x, idx) =>
                                idx === i ? { ...x, startTime: e.target.value } : x
                              )
                            )
                          }
                          className="w-full rounded border border-slate-300 px-1.5 py-1 bg-white"
                        />
                      </div>
                      <div className="col-span-3">
                        <label className="block text-[10px] text-slate-500">終了</label>
                        <input
                          type="time"
                          value={seg.endTime}
                          onChange={(e) =>
                            setCellSegments((prev) =>
                              prev.map((x, idx) =>
                                idx === i ? { ...x, endTime: e.target.value } : x
                              )
                            )
                          }
                          className="w-full rounded border border-slate-300 px-1.5 py-1 bg-white"
                        />
                      </div>
                      <div className="col-span-2 text-right">
                        <button
                          type="button"
                          onClick={() =>
                            setCellSegments((prev) => prev.filter((_, idx) => idx !== i))
                          }
                          className="p-1 text-rose-600 hover:bg-rose-50 rounded cursor-pointer"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                    </div>
                    <div className="flex flex-wrap gap-3 text-[11px]">
                      <label className="flex items-center gap-1 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={seg.countsOnsite}
                          onChange={(e) =>
                            setCellSegments((prev) =>
                              prev.map((x, idx) =>
                                idx === i ? { ...x, countsOnsite: e.target.checked } : x
                              )
                            )
                          }
                        />
                        院内現場人数に含む
                      </label>
                      <label className="flex items-center gap-1 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={seg.countsAm}
                          onChange={(e) =>
                            setCellSegments((prev) =>
                              prev.map((x, idx) =>
                                idx === i ? { ...x, countsAm: e.target.checked } : x
                              )
                            )
                          }
                        />
                        AM
                      </label>
                      <label className="flex items-center gap-1 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={seg.countsMid}
                          onChange={(e) =>
                            setCellSegments((prev) =>
                              prev.map((x, idx) =>
                                idx === i ? { ...x, countsMid: e.target.checked } : x
                              )
                            )
                          }
                        />
                        中行
                      </label>
                      <label className="flex items-center gap-1 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={seg.countsPm}
                          onChange={(e) =>
                            setCellSegments((prev) =>
                              prev.map((x, idx) =>
                                idx === i ? { ...x, countsPm: e.target.checked } : x
                              )
                            )
                          }
                        />
                        PM
                      </label>
                    </div>
                  </div>
                ))}
              </div>

              <div className="flex items-center justify-between rounded-lg border border-slate-200 bg-slate-50 px-3 py-2.5">
                <label className="flex items-center gap-2 font-semibold text-slate-800 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={cellIsLocked}
                    onChange={(e) => setCellIsLocked(e.target.checked)}
                  />
                  {cellIsLocked ? (
                    <Lock className="h-3.5 w-3.5 text-indigo-600" />
                  ) : (
                    <Unlock className="h-3.5 w-3.5 text-slate-400" />
                  )}
                  このセルを固定する（自動再計算でも維持）
                </label>
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">メモ</label>
                <input
                  value={cellNote}
                  onChange={(e) => setCellNote(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>

              <div className="flex justify-end gap-2 pt-3 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setEditingCell(null)}
                  className="rounded-lg border border-slate-300 px-4 py-2 text-slate-700"
                >
                  キャンセル
                </button>
                <button
                  type="button"
                  onClick={commitSingleCellEdit}
                  className="rounded-lg bg-indigo-600 px-4 py-2 font-semibold text-white hover:bg-indigo-700 cursor-pointer"
                >
                  表へ反映（後で一括保存）
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
