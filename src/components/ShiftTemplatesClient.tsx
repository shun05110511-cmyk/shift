"use client";

import React, { useState } from "react";
import { Edit3, Plus, Save, Trash2, X } from "lucide-react";
import {
  formatMinute,
  parseTimeToMinute,
  summarizeSegments,
  validateNonOverlappingSegments,
} from "@/lib/rules/validators";

export interface TemplateSegmentItem {
  id?: string;
  attendanceTypeId: string;
  typeName?: string;
  excelSymbol?: string;
  bgColor?: string;
  textColor?: string;
  startMinute: number;
  endMinute: number;
  breakMinutes: number;
  countsOnsiteOverride: boolean | null;
  effectiveCountsOnsite?: boolean;
}

export interface ShiftTemplateRow {
  id: string;
  code: string;
  name: string;
  primary_attendance_type_id: string | null;
  description: string;
  is_active: boolean;
  segments: TemplateSegmentItem[];
}

export interface AttendanceOption {
  id: string;
  code: string;
  name: string;
  excel_symbol: string;
  counts_onsite: boolean;
}

interface Props {
  initialTemplates: ShiftTemplateRow[];
  attendanceTypes: AttendanceOption[];
  canWrite: boolean;
}

interface SegmentDraft {
  attendanceTypeId: string;
  startTime: string;
  endTime: string;
  breakMinutes: number;
  onsiteMode: "default" | "onsite" | "offsite";
}

export function ShiftTemplatesClient({
  initialTemplates,
  attendanceTypes,
  canWrite,
}: Props) {
  const [templates, setTemplates] = useState<ShiftTemplateRow[]>(initialTemplates);
  const [editingId, setEditingId] = useState<string | "new" | null>(null);
  const [code, setCode] = useState("");
  const [name, setName] = useState("");
  const [primaryTypeId, setPrimaryTypeId] = useState<string>("");
  const [description, setDescription] = useState("");
  const [isActive, setIsActive] = useState(true);
  const [segments, setSegments] = useState<SegmentDraft[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  async function reload() {
    const res = await fetch("/api/settings/templates");
    if (res.ok) {
      const data = await res.json();
      setTemplates(data.templates || []);
    }
  }

  function openNew() {
    setError(null);
    setCode("");
    setName("");
    setPrimaryTypeId(attendanceTypes[0]?.id ?? "");
    setDescription("");
    setIsActive(true);
    setSegments([
      {
        attendanceTypeId: attendanceTypes[0]?.id ?? "",
        startTime: "09:00",
        endTime: "12:00",
        breakMinutes: 0,
        onsiteMode: "default",
      },
    ]);
    setEditingId("new");
  }

  function openEdit(tpl: ShiftTemplateRow) {
    setError(null);
    setCode(tpl.code);
    setName(tpl.name);
    setPrimaryTypeId(tpl.primary_attendance_type_id ?? "");
    setDescription(tpl.description);
    setIsActive(tpl.is_active);
    setSegments(
      tpl.segments.map((seg) => ({
        attendanceTypeId: seg.attendanceTypeId,
        startTime: formatMinute(seg.startMinute),
        endTime: formatMinute(seg.endMinute),
        breakMinutes: seg.breakMinutes,
        onsiteMode:
          seg.countsOnsiteOverride === null
            ? "default"
            : seg.countsOnsiteOverride
              ? "onsite"
              : "offsite",
      }))
    );
    setEditingId(tpl.id);
  }

  const parsedSegments = segments.map((s) => {
    const att = attendanceTypes.find((a) => a.id === s.attendanceTypeId);
    const startMinute = parseTimeToMinute(s.startTime) ?? 0;
    const endMinute = parseTimeToMinute(s.endTime) ?? 0;
    const countsOnsite =
      s.onsiteMode === "default"
        ? (att?.counts_onsite ?? true)
        : s.onsiteMode === "onsite";
    return {
      attendanceTypeId: s.attendanceTypeId,
      startMinute,
      endMinute,
      breakMinutes: Number(s.breakMinutes) || 0,
      countsOnsiteOverride:
        s.onsiteMode === "default" ? null : s.onsiteMode === "onsite",
      countsOnsite,
    };
  });

  const liveOverlapError =
    editingId !== null ? validateNonOverlappingSegments(parsedSegments) : null;
  const liveSummary = summarizeSegments(parsedSegments);

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (liveOverlapError) {
      setError(liveOverlapError);
      return;
    }
    setSaving(true);
    try {
      const payload = {
        code,
        name,
        primaryAttendanceTypeId: primaryTypeId || null,
        description,
        isActive,
        segments: parsedSegments.map((s) => ({
          attendanceTypeId: s.attendanceTypeId,
          startMinute: s.startMinute,
          endMinute: s.endMinute,
          breakMinutes: s.breakMinutes,
          countsOnsiteOverride: s.countsOnsiteOverride,
        })),
      };

      const url =
        editingId === "new"
          ? "/api/settings/templates"
          : `/api/settings/templates/${editingId}`;
      const method = editingId === "new" ? "POST" : "PATCH";

      const res = await fetch(url, {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "保存に失敗しました。");
        return;
      }
      setEditingId(null);
      setToast(`勤務時間テンプレート「${name}」を保存しました。`);
      await reload();
    } catch {
      setError("通信エラーが発生しました。");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-4">
      {toast && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800 flex items-center justify-between">
          <span>{toast}</span>
          <button
            type="button"
            onClick={() => setToast(null)}
            className="text-xs underline cursor-pointer"
          >
            閉じる
          </button>
        </div>
      )}

      <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-sm flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div className="text-xs text-slate-600">
          1日の中に「接骨院勤務＋講座＋接骨院勤務」などの複数時間帯を組み合わせて定義できます。時間帯の重複は自動検証で防止し、勤務扱い時間・院内勤務時間・院外（講座等）時間を分離集計します。
        </div>
        {canWrite && (
          <button
            type="button"
            onClick={openNew}
            className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700 shrink-0 cursor-pointer"
          >
            <Plus className="h-4 w-4" />
            テンプレートを追加
          </button>
        )}
      </div>

      <div className="grid grid-cols-1 gap-4">
        {templates.map((tpl) => {
          const sum = summarizeSegments(
            tpl.segments.map((s) => ({
              startMinute: s.startMinute,
              endMinute: s.endMinute,
              breakMinutes: s.breakMinutes,
              countsOnsite: Boolean(s.effectiveCountsOnsite),
            }))
          );
          return (
            <div
              key={tpl.id}
              className={`bg-white rounded-xl border border-slate-200 p-5 shadow-sm space-y-3 ${
                !tpl.is_active ? "opacity-60" : ""
              }`}
            >
              <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-2">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-xs text-slate-400">{tpl.code}</span>
                    <h3 className="font-bold text-slate-900 text-sm">{tpl.name}</h3>
                    {!tpl.is_active && (
                      <span className="rounded-full bg-slate-200 px-2 py-0.5 text-[10px] font-medium text-slate-600">
                        無効
                      </span>
                    )}
                  </div>
                  {tpl.description && (
                    <p className="text-xs text-slate-500 mt-0.5">{tpl.description}</p>
                  )}
                </div>
                {canWrite && (
                  <button
                    type="button"
                    onClick={() => openEdit(tpl)}
                    className="inline-flex items-center gap-1 rounded-lg border border-indigo-200 bg-indigo-50 px-3 py-1.5 text-xs font-medium text-indigo-700 hover:bg-indigo-100 cursor-pointer shrink-0"
                  >
                    <Edit3 className="h-3.5 w-3.5" />
                    編集
                  </button>
                )}
              </div>

              <div className="flex flex-wrap gap-2">
                {tpl.segments.map((seg, idx) => (
                  <div
                    key={idx}
                    className={`rounded-lg border px-3 py-1.5 text-xs flex items-center gap-2 ${
                      seg.effectiveCountsOnsite
                        ? "bg-sky-50 border-sky-200 text-sky-900"
                        : "bg-orange-50 border-orange-200 text-orange-900"
                    }`}
                  >
                    <span className="font-mono font-semibold">
                      {formatMinute(seg.startMinute)}〜{formatMinute(seg.endMinute)}
                    </span>
                    <span className="font-medium">{seg.typeName}</span>
                    {seg.breakMinutes > 0 && (
                      <span className="text-[11px] opacity-75">
                        (休憩{seg.breakMinutes}分)
                      </span>
                    )}
                    <span className="rounded bg-white/80 px-1.5 py-0.5 text-[10px] font-semibold">
                      {seg.effectiveCountsOnsite ? "院内人数に含む" : "現場人数外"}
                    </span>
                  </div>
                ))}
              </div>

              <div className="flex flex-wrap gap-4 pt-2 border-t border-slate-100 text-xs text-slate-600">
                <span>
                  勤務扱い合計:{" "}
                  <strong className="text-slate-900">
                    {(sum.totalWorkMinutes / 60).toFixed(2)} 時間
                  </strong>
                </span>
                <span>
                  院内勤務:{" "}
                  <strong className="text-sky-800">
                    {(sum.onsiteMinutes / 60).toFixed(2)} 時間
                  </strong>
                </span>
                <span>
                  院外（講座・研修等）:{" "}
                  <strong className="text-orange-800">
                    {(sum.offsiteMinutes / 60).toFixed(2)} 時間
                  </strong>
                </span>
              </div>
            </div>
          );
        })}
      </div>

      {/* 編集・追加モーダル */}
      {editingId && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="bg-white rounded-2xl border border-slate-200 shadow-xl w-full max-w-2xl max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200">
              <h3 className="font-bold text-slate-900">
                {editingId === "new"
                  ? "勤務時間テンプレートを追加"
                  : "勤務時間テンプレートを編集"}
              </h3>
              <button
                type="button"
                onClick={() => setEditingId(null)}
                className="p-1 rounded-lg text-slate-400 hover:bg-slate-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <form onSubmit={handleSave} className="p-5 space-y-4 text-sm">
              {error && (
                <div className="rounded-lg bg-rose-50 border border-rose-200 px-3 py-2 text-rose-700">
                  {error}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    テンプレートコード
                  </label>
                  <input
                    required
                    disabled={editingId !== "new"}
                    value={code}
                    onChange={(e) => setCode(e.target.value)}
                    placeholder="例: TPL_AM_LECTURE"
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 disabled:bg-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    テンプレート名
                  </label>
                  <input
                    required
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="例: 午前院内＋午後講座"
                    className="w-full rounded-lg border border-slate-300 px-3 py-2"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    代表勤務区分（シフト表セル表示用）
                  </label>
                  <select
                    value={primaryTypeId}
                    onChange={(e) => setPrimaryTypeId(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 bg-white"
                  >
                    <option value="">自動判定</option>
                    {attendanceTypes.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.name}（{a.excel_symbol}）
                      </option>
                    ))}
                  </select>
                </div>
                <label className="flex items-center gap-2 text-xs font-medium text-slate-700 pt-6 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={isActive}
                    onChange={(e) => setIsActive(e.target.checked)}
                  />
                  有効にする
                </label>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  説明
                </label>
                <input
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2"
                />
              </div>

              {/* 複数時間帯セグメント設定 */}
              <div className="space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-slate-800">
                    時間帯セグメント一覧（重複不可）
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      setSegments((prev) => [
                        ...prev,
                        {
                          attendanceTypeId: attendanceTypes[0]?.id ?? "",
                          startTime: "13:00",
                          endTime: "16:00",
                          breakMinutes: 0,
                          onsiteMode: "default",
                        },
                      ])
                    }
                    className="inline-flex items-center gap-1 rounded-lg border border-indigo-200 bg-indigo-50 px-2.5 py-1 text-xs font-medium text-indigo-700 cursor-pointer"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    時間帯を追加
                  </button>
                </div>

                {segments.map((seg, i) => (
                  <div
                    key={i}
                    className="grid grid-cols-12 gap-2 items-end rounded-lg border border-slate-200 bg-slate-50 p-2.5 text-xs"
                  >
                    <div className="col-span-3">
                      <label className="block text-[11px] text-slate-600 mb-0.5">
                        勤務区分
                      </label>
                      <select
                        value={seg.attendanceTypeId}
                        onChange={(e) =>
                          setSegments((prev) =>
                            prev.map((x, idx) =>
                              idx === i ? { ...x, attendanceTypeId: e.target.value } : x
                            )
                          )
                        }
                        className="w-full rounded border border-slate-300 px-2 py-1.5 bg-white"
                      >
                        {attendanceTypes.map((a) => (
                          <option key={a.id} value={a.id}>
                            {a.name}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="col-span-2">
                      <label className="block text-[11px] text-slate-600 mb-0.5">開始</label>
                      <input
                        type="time"
                        required
                        value={seg.startTime}
                        onChange={(e) =>
                          setSegments((prev) =>
                            prev.map((x, idx) =>
                              idx === i ? { ...x, startTime: e.target.value } : x
                            )
                          )
                        }
                        className="w-full rounded border border-slate-300 px-1.5 py-1.5 bg-white"
                      />
                    </div>
                    <div className="col-span-2">
                      <label className="block text-[11px] text-slate-600 mb-0.5">終了</label>
                      <input
                        type="time"
                        required
                        value={seg.endTime}
                        onChange={(e) =>
                          setSegments((prev) =>
                            prev.map((x, idx) =>
                              idx === i ? { ...x, endTime: e.target.value } : x
                            )
                          )
                        }
                        className="w-full rounded border border-slate-300 px-1.5 py-1.5 bg-white"
                      />
                    </div>
                    <div className="col-span-2">
                      <label className="block text-[11px] text-slate-600 mb-0.5">
                        休憩(分)
                      </label>
                      <input
                        type="number"
                        min={0}
                        max={240}
                        value={seg.breakMinutes}
                        onChange={(e) =>
                          setSegments((prev) =>
                            prev.map((x, idx) =>
                              idx === i
                                ? { ...x, breakMinutes: Number(e.target.value) }
                                : x
                            )
                          )
                        }
                        className="w-full rounded border border-slate-300 px-2 py-1.5 bg-white"
                      />
                    </div>
                    <div className="col-span-2">
                      <label className="block text-[11px] text-slate-600 mb-0.5">
                        現場算入
                      </label>
                      <select
                        value={seg.onsiteMode}
                        onChange={(e) =>
                          setSegments((prev) =>
                            prev.map((x, idx) =>
                              idx === i
                                ? {
                                    ...x,
                                    onsiteMode: e.target.value as SegmentDraft["onsiteMode"],
                                  }
                                : x
                            )
                          )
                        }
                        className="w-full rounded border border-slate-300 px-1.5 py-1.5 bg-white"
                      >
                        <option value="default">区分既定</option>
                        <option value="onsite">院内</option>
                        <option value="offsite">現場外</option>
                      </select>
                    </div>
                    <div className="col-span-1 text-right">
                      <button
                        type="button"
                        disabled={segments.length <= 1}
                        onClick={() =>
                          setSegments((prev) => prev.filter((_, idx) => idx !== i))
                        }
                        className="p-1.5 rounded text-rose-600 hover:bg-rose-50 disabled:opacity-30 cursor-pointer"
                        title="削除"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  </div>
                ))}

                {liveOverlapError ? (
                  <div className="rounded-lg bg-rose-50 border border-rose-200 px-3 py-2 text-xs text-rose-700">
                    {liveOverlapError}
                  </div>
                ) : (
                  <div className="rounded-lg bg-indigo-50 border border-indigo-200 px-3 py-2 text-xs text-indigo-900 flex flex-wrap gap-4">
                    <span>
                      集計プレビュー — 勤務扱い:{" "}
                      <strong>{(liveSummary.totalWorkMinutes / 60).toFixed(2)}h</strong>
                    </span>
                    <span>
                      院内: <strong>{(liveSummary.onsiteMinutes / 60).toFixed(2)}h</strong>
                    </span>
                    <span>
                      院外（講座等）:{" "}
                      <strong>{(liveSummary.offsiteMinutes / 60).toFixed(2)}h</strong>
                    </span>
                  </div>
                )}
              </div>

              <div className="flex justify-end gap-2 pt-3 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setEditingId(null)}
                  className="rounded-lg border border-slate-300 px-4 py-2 text-slate-700"
                >
                  キャンセル
                </button>
                <button
                  type="submit"
                  disabled={saving || Boolean(liveOverlapError)}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-4 py-2 font-semibold text-white hover:bg-indigo-700 disabled:opacity-60 cursor-pointer"
                >
                  <Save className="h-4 w-4" />
                  {saving ? "保存中..." : "保存する"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
