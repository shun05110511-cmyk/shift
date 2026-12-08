"use client";

import React, { useState } from "react";
import Link from "next/link";
import {
  ArrowRight,
  CheckCircle2,
  Copy,
  Eye,
  EyeOff,
  History,
  Lock,
  Plus,
  RotateCcw,
} from "lucide-react";
import type { LoadedMonthWorkspace } from "@/lib/schedules/queries";

interface Props {
  initialData: LoadedMonthWorkspace;
  canFinalize: boolean;
}

export function ScheduleHistoryClient({ initialData, canFinalize }: Props) {
  const [data, setData] = useState(initialData);
  const [newLabel, setNewLabel] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  const year = data.scheduleMonth.year;
  const month = data.scheduleMonth.month;

  async function reload(y: number, m: number, verId?: string) {
    const q = new URLSearchParams({ year: String(y), month: String(m) });
    if (verId) q.set("versionId", verId);
    const res = await fetch(`/api/schedules/months?${q.toString()}`);
    if (res.ok) setData(await res.json());
  }

  async function runVersionAction(
    action: "create_blank" | "clone_version" | "restore_version" | "inherit_prev_month_rules",
    sourceVersionId?: string
  ) {
    setBusy(true);
    setMsg(null);
    try {
      const res = await fetch("/api/schedules/versions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action,
          year,
          month,
          sourceVersionId,
          targetVersionId: data.activeVersion.id,
          label: newLabel.trim() || undefined,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        setMsg({ type: "err", text: json.error || "操作に失敗しました。" });
        return;
      }
      setNewLabel("");
      await reload(year, month, json.id || data.activeVersion.id);
      setMsg({
        type: "ok",
        text:
          action === "inherit_prev_month_rules"
            ? "前月の勤務ルールを当月へ引き継ぎました。"
            : `新しいバージョン「${json.label}（v${json.versionNo}）」を作成しました。`,
      });
    } finally {
      setBusy(false);
    }
  }

  async function runFinalizeAction(
    versionId: string,
    action: "finalize" | "publish" | "unpublish"
  ) {
    setBusy(true);
    setMsg(null);
    try {
      const res = await fetch(`/api/schedules/versions/${versionId}/finalize`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action }),
      });
      const json = await res.json();
      if (!res.ok) {
        setMsg({ type: "err", text: json.error || "処理に失敗しました。" });
        return;
      }
      await reload(year, month, versionId);
      setMsg({
        type: "ok",
        text:
          action === "finalize"
            ? "シフトを確定しました（勤務区分のスナップショットを凍結し、将来の設定変更から保護されます）。"
            : action === "publish"
              ? "シフトをスタッフへ公開しました（スタッフは「自分の公開シフト」画面から閲覧可能です）。"
              : "スタッフへの公開を停止しました。",
      });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-5">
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

      {/* 対象月切替・操作バー */}
      <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-sm flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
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
                {y}年{m}月{y === 2026 && m === 9 ? "（過去月・退職者在籍）" : ""}
              </option>
            ))}
          </select>

          <input
            value={newLabel}
            onChange={(e) => setNewLabel(e.target.value)}
            placeholder="新バージョン名（任意：例 修正版A）"
            className="rounded-lg border border-slate-300 px-3 py-2 text-xs w-56"
          />

          <button
            type="button"
            disabled={busy}
            onClick={() => runVersionAction("create_blank")}
            className="inline-flex items-center gap-1 rounded-lg border border-indigo-200 bg-indigo-50 px-3 py-2 text-xs font-semibold text-indigo-700 hover:bg-indigo-100 cursor-pointer"
          >
            <Plus className="h-3.5 w-3.5" />
            新規白紙案を作成
          </button>

          <button
            type="button"
            disabled={busy}
            onClick={() => runVersionAction("inherit_prev_month_rules")}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-300 px-3 py-2 text-xs text-slate-700 hover:bg-slate-50 cursor-pointer"
          >
            <History className="h-3.5 w-3.5" />
            前月の勤務ルールを引継ぐ
          </button>
        </div>

        <Link
          href={`/schedules/editor?year=${year}&month=${month}&versionId=${data.activeVersion.id}`}
          className="inline-flex items-center gap-1 rounded-lg bg-indigo-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-indigo-700 shrink-0"
        >
          選択中バージョンを編集
          <ArrowRight className="h-3.5 w-3.5" />
        </Link>
      </div>

      {/* 過去月保全の注記 */}
      <div className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-xs text-slate-600">
        <strong>履歴不変性ポリシー：</strong>
        確定済みシフトは直接上書きせず、修正が必要な場合は「複製／復元」から新しいバージョンを作成します。また確定時に勤務区分・ルールのスナップショットを保存するため、後から設定変更やスタッフ退職を行っても過去の確定シフトは正確に再表示されます（例：2026年9月には退職済みスタッフも在籍当時のまま表示されます）。
      </div>

      {/* バージョン一覧 */}
      <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-200 font-bold text-sm text-slate-900">
          {year}年{month}月 シフトバージョン履歴（{data.versions.length}件）
        </div>
        <div className="overflow-x-auto">
          <table className="min-w-full divide-y divide-slate-200 text-xs">
            <thead className="bg-slate-50 text-slate-600 font-semibold">
              <tr>
                <th className="px-4 py-3 text-left">版 / ラベル</th>
                <th className="px-4 py-3 text-center">状態</th>
                <th className="px-4 py-3 text-left">作成者 / 作成日時</th>
                <th className="px-4 py-3 text-left">確定日時</th>
                <th className="px-4 py-3 text-right">操作</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {data.versions.map((v) => (
                <tr key={v.id} className={v.is_published ? "bg-emerald-50/40" : ""}>
                  <td className="px-4 py-3">
                    <div className="font-bold text-slate-900">
                      <span className="font-mono text-indigo-700 mr-1.5">
                        v{v.version_no}
                      </span>
                      {v.label}
                    </div>
                  </td>
                  <td className="px-4 py-3 text-center space-x-1">
                    {v.is_finalized ? (
                      <span className="inline-flex items-center gap-1 rounded-full bg-indigo-100 px-2.5 py-0.5 font-semibold text-indigo-800">
                        <Lock className="h-3 w-3" />
                        確定版
                      </span>
                    ) : (
                      <span className="inline-flex items-center rounded-full bg-slate-100 px-2.5 py-0.5 text-slate-700">
                        編集案 ({v.status})
                      </span>
                    )}
                    {v.is_published && (
                      <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2.5 py-0.5 font-semibold text-emerald-800">
                        <CheckCircle2 className="h-3 w-3" />
                        スタッフ公開中
                      </span>
                    )}
                  </td>
                  <td className="px-4 py-3 text-slate-600">
                    <div>{v.created_by_name || "システム"}</div>
                    <div className="text-[11px] text-slate-400">
                      {new Date(v.created_at).toLocaleString("ja-JP", {
                        timeZone: "Asia/Tokyo",
                      })}
                    </div>
                  </td>
                  <td className="px-4 py-3 text-slate-600">
                    {v.finalized_at
                      ? new Date(v.finalized_at).toLocaleString("ja-JP", {
                          timeZone: "Asia/Tokyo",
                        })
                      : "—"}
                  </td>
                  <td className="px-4 py-3 text-right whitespace-nowrap space-x-1.5">
                    <Link
                      href={`/schedules/editor?year=${year}&month=${month}&versionId=${v.id}`}
                      className="inline-flex items-center rounded border border-slate-300 px-2.5 py-1 text-slate-700 hover:bg-slate-50"
                    >
                      開く
                    </Link>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => runVersionAction("clone_version", v.id)}
                      className="inline-flex items-center gap-1 rounded border border-indigo-200 bg-indigo-50 px-2.5 py-1 text-indigo-700 hover:bg-indigo-100 cursor-pointer"
                    >
                      <Copy className="h-3 w-3" />
                      複製
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => runVersionAction("restore_version", v.id)}
                      className="inline-flex items-center gap-1 rounded border border-slate-300 px-2.5 py-1 text-slate-700 hover:bg-slate-50 cursor-pointer"
                    >
                      <RotateCcw className="h-3 w-3" />
                      復元
                    </button>
                    {canFinalize && !v.is_finalized && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => runFinalizeAction(v.id, "finalize")}
                        className="inline-flex items-center gap-1 rounded bg-indigo-600 px-2.5 py-1 font-semibold text-white hover:bg-indigo-700 cursor-pointer"
                      >
                        <Lock className="h-3 w-3" />
                        確定
                      </button>
                    )}
                    {canFinalize && v.is_finalized && !v.is_published && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => runFinalizeAction(v.id, "publish")}
                        className="inline-flex items-center gap-1 rounded bg-emerald-600 px-2.5 py-1 font-semibold text-white hover:bg-emerald-700 cursor-pointer"
                      >
                        <Eye className="h-3 w-3" />
                        公開する
                      </button>
                    )}
                    {canFinalize && v.is_published && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => runFinalizeAction(v.id, "unpublish")}
                        className="inline-flex items-center gap-1 rounded border border-rose-300 bg-rose-50 px-2.5 py-1 text-rose-700 hover:bg-rose-100 cursor-pointer"
                      >
                        <EyeOff className="h-3 w-3" />
                        公開停止
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
