"use client";

import React, { useState } from "react";
import Link from "next/link";
import {
  ArrowDown,
  ArrowUp,
  Edit3,
  History,
  Plus,
  Search,
  Sliders,
  UserCheck,
  UserMinus,
  UserPlus,
  X,
} from "lucide-react";
import { useRouter } from "next/navigation";

export interface StaffRow {
  id: string;
  staff_code: string;
  full_name: string;
  display_name: string;
  department: string;
  job_title: string;
  role_title: string;
  hire_date: string;
  retire_date: string | null;
  employment_status: "active" | "leave" | "retired";
  display_order: number;
  notes: string;
  lock_version: number;
  user_email: string | null;
  skills: { id: string; name: string; category: string }[];
}

export interface SkillOption {
  id: string;
  category: string;
  code: string;
  name: string;
}

interface EmploymentPeriod {
  id: string;
  start_date: string;
  end_date: string | null;
  status: string;
  note: string;
}

interface Props {
  initialStaff: StaffRow[];
  skills: SkillOption[];
  canWrite: boolean;
}

const STATUS_META: Record<
  StaffRow["employment_status"],
  { label: string; badgeClass: string }
> = {
  active: { label: "在籍中", badgeClass: "bg-emerald-100 text-emerald-800" },
  leave: { label: "休職中", badgeClass: "bg-amber-100 text-amber-800" },
  retired: { label: "退職済み", badgeClass: "bg-slate-200 text-slate-700" },
};

const PERIOD_STATUS_LABEL: Record<string, string> = {
  active: "通常在籍",
  leave: "休職",
  retired: "退職",
  rehired: "再雇用・在籍",
};

export function StaffDirectoryClient({
  initialStaff,
  skills,
  canWrite,
}: Props) {
  const router = useRouter();
  const [staffList, setStaffList] = useState<StaffRow[]>(initialStaff);
  const [query, setQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<string>("all");
  const [toast, setToast] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  // 新規登録モーダル
  const [createOpen, setCreateOpen] = useState(false);
  const [staffCode, setStaffCode] = useState("");
  const [fullName, setFullName] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [department, setDepartment] = useState("施術部");
  const [jobTitle, setJobTitle] = useState("柔道整復師");
  const [roleTitle, setRoleTitle] = useState("施術スタッフ");
  const [hireDate, setHireDate] = useState("2026-12-01");
  const [displayOrder, setDisplayOrder] = useState(90);
  const [selectedSkillIds, setSelectedSkillIds] = useState<string[]>([]);
  const [notes, setNotes] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  // 編集・在籍履歴モーダル
  const [editTarget, setEditTarget] = useState<StaffRow | null>(null);
  const [editTab, setEditTab] = useState<"info" | "lifecycle">("info");
  const [editPeriods, setEditPeriods] = useState<EmploymentPeriod[]>([]);
  const [editForm, setEditForm] = useState({
    fullName: "",
    displayName: "",
    department: "",
    jobTitle: "",
    roleTitle: "",
    hireDate: "",
    displayOrder: 100,
    notes: "",
    skillIds: [] as string[],
    lockVersion: 1,
  });
  const [lifecycleAction, setLifecycleAction] = useState<
    "leave" | "return_to_work" | "retire" | "rehire"
  >("leave");
  const [lifecycleDate, setLifecycleDate] = useState("2026-12-10");
  const [lifecycleNote, setLifecycleNote] = useState("");
  const [editError, setEditError] = useState<string | null>(null);
  const [editBusy, setEditBusy] = useState(false);

  const filtered = staffList.filter((s) => {
    if (statusFilter !== "all" && s.employment_status !== statusFilter) {
      return false;
    }
    if (!query.trim()) return true;
    const q = query.trim().toLowerCase();
    return (
      s.staff_code.toLowerCase().includes(q) ||
      s.full_name.toLowerCase().includes(q) ||
      s.display_name.toLowerCase().includes(q) ||
      s.department.toLowerCase().includes(q) ||
      s.job_title.toLowerCase().includes(q)
    );
  });

  async function refreshList() {
    const res = await fetch("/api/staff");
    if (res.ok) {
      const data = await res.json();
      setStaffList(data.staff || []);
    }
  }

  async function openEditModal(row: StaffRow, tab: "info" | "lifecycle" = "info") {
    setEditTarget(row);
    setEditTab(tab);
    setEditError(null);
    setEditForm({
      fullName: row.full_name,
      displayName: row.display_name,
      department: row.department,
      jobTitle: row.job_title,
      roleTitle: row.role_title,
      hireDate: row.hire_date,
      displayOrder: row.display_order,
      notes: row.notes,
      skillIds: row.skills.map((sk) => sk.id),
      lockVersion: row.lock_version,
    });
    if (row.employment_status === "active") setLifecycleAction("leave");
    else if (row.employment_status === "leave") setLifecycleAction("return_to_work");
    else setLifecycleAction("rehire");
    setLifecycleNote("");

    const detailRes = await fetch(`/api/staff/${row.id}`);
    if (detailRes.ok) {
      const detail = await detailRes.json();
      setEditPeriods(detail.employmentPeriods || []);
      if (detail.staff) {
        setEditForm((prev) => ({ ...prev, lockVersion: detail.staff.lock_version }));
      }
    }
  }

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    setFormError(null);
    setSubmitting(true);
    try {
      const res = await fetch("/api/staff", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          staffCode,
          fullName,
          displayName,
          department,
          jobTitle,
          roleTitle,
          hireDate,
          displayOrder: Number(displayOrder),
          notes,
          skillIds: selectedSkillIds,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setFormError(data.error || "登録に失敗しました。");
        return;
      }
      setCreateOpen(false);
      setStaffCode("");
      setFullName("");
      setDisplayName("");
      setNotes("");
      setSelectedSkillIds([]);
      setToast({ type: "ok", text: `スタッフ「${fullName}」を登録しました。` });
      await refreshList();
      router.refresh();
    } catch {
      setFormError("通信エラーが発生しました。");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleSaveEdit(e: React.FormEvent) {
    e.preventDefault();
    if (!editTarget) return;
    setEditError(null);
    setEditBusy(true);
    try {
      const res = await fetch(`/api/staff/${editTarget.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...editForm,
          displayOrder: Number(editForm.displayOrder),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setEditError(data.error || "更新に失敗しました。");
        return;
      }
      setToast({ type: "ok", text: `スタッフ「${editForm.fullName}」を更新しました。` });
      setEditTarget(null);
      await refreshList();
      router.refresh();
    } catch {
      setEditError("通信エラーが発生しました。");
    } finally {
      setEditBusy(false);
    }
  }

  async function handleLifecycleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!editTarget) return;
    setEditError(null);
    setEditBusy(true);
    try {
      const res = await fetch(`/api/staff/${editTarget.id}/status`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: lifecycleAction,
          effectiveDate: lifecycleDate,
          note: lifecycleNote,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setEditError(data.error || "状態変更に失敗しました。");
        return;
      }
      setToast({ type: "ok", text: `「${editTarget.full_name}」の在籍ステータスを更新しました。` });
      setEditTarget(null);
      await refreshList();
      router.refresh();
    } catch {
      setEditError("通信エラーが発生しました。");
    } finally {
      setEditBusy(false);
    }
  }

  async function moveOrder(index: number, direction: -1 | 1) {
    const targetIdx = index + direction;
    if (targetIdx < 0 || targetIdx >= staffList.length) return;
    const next = [...staffList];
    const a = next[index];
    const b = next[targetIdx];
    next[index] = b;
    next[targetIdx] = a;

    const reindexed = next.map((item, i) => ({
      ...item,
      display_order: (i + 1) * 10,
    }));
    setStaffList(reindexed);

    const res = await fetch("/api/staff/reorder", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        orders: reindexed.map((x) => ({ id: x.id, displayOrder: x.display_order })),
      }),
    });
    if (!res.ok) {
      setToast({ type: "err", text: "表示順の保存に失敗しました。" });
      await refreshList();
    } else {
      setToast({ type: "ok", text: "シフト表での表示順を保存しました。" });
    }
  }

  return (
    <div className="space-y-4">
      {toast && (
        <div
          className={`rounded-xl border px-4 py-3 text-sm flex items-center justify-between ${
            toast.type === "ok"
              ? "bg-emerald-50 border-emerald-200 text-emerald-800"
              : "bg-rose-50 border-rose-200 text-rose-800"
          }`}
        >
          <span>{toast.text}</span>
          <button
            type="button"
            onClick={() => setToast(null)}
            className="text-xs underline ml-4 cursor-pointer"
          >
            閉じる
          </button>
        </div>
      )}

      {/* ツールバー */}
      <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-sm flex flex-col sm:flex-row gap-3 sm:items-center sm:justify-between">
        <div className="flex flex-wrap items-center gap-2.5 flex-1">
          <div className="relative flex-1 min-w-[200px] max-w-sm">
            <Search className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="氏名・スタッフID・職種で検索..."
              className="w-full rounded-lg border border-slate-300 pl-9 pr-3 py-2 text-sm focus:border-indigo-500 focus:outline-none"
            />
          </div>
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white focus:border-indigo-500 focus:outline-none"
          >
            <option value="all">すべての在籍状況 ({staffList.length})</option>
            <option value="active">在籍中のみ</option>
            <option value="leave">休職中のみ</option>
            <option value="retired">退職済みのみ</option>
          </select>
        </div>

        {canWrite && (
          <button
            type="button"
            onClick={() => setCreateOpen(true)}
            className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700 cursor-pointer shrink-0"
          >
            <Plus className="h-4 w-4" />
            スタッフ新規登録
          </button>
        )}
      </div>

      {/* スタッフテーブル */}
      <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
        <div className="overflow-x-auto">
          <table className="min-w-full divide-y divide-slate-200 text-sm">
            <thead className="bg-slate-50 text-xs font-semibold text-slate-600">
              <tr>
                <th className="px-3 py-3 text-left whitespace-nowrap">表示順</th>
                <th className="px-3 py-3 text-left whitespace-nowrap">スタッフID</th>
                <th className="px-3 py-3 text-left whitespace-nowrap">氏名（表示名）</th>
                <th className="px-3 py-3 text-left whitespace-nowrap">所属・職種・役割</th>
                <th className="px-3 py-3 text-left whitespace-nowrap">資格・役割</th>
                <th className="px-3 py-3 text-left whitespace-nowrap">在籍状況</th>
                <th className="px-3 py-3 text-left whitespace-nowrap">入職 / 退職</th>
                <th className="px-3 py-3 text-right whitespace-nowrap">操作</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filtered.map((s) => {
                const st = STATUS_META[s.employment_status];
                const fullIdx = staffList.findIndex((x) => x.id === s.id);
                return (
                  <tr key={s.id} className="hover:bg-slate-50/70">
                    <td className="px-3 py-3 whitespace-nowrap">
                      <div className="flex items-center gap-1">
                        <span className="font-mono text-xs text-slate-500 w-7">
                          {s.display_order}
                        </span>
                        {canWrite && statusFilter === "all" && !query.trim() && (
                          <div className="flex flex-col">
                            <button
                              type="button"
                              disabled={fullIdx === 0}
                              onClick={() => moveOrder(fullIdx, -1)}
                              className="p-0.5 text-slate-400 hover:text-indigo-600 disabled:opacity-30 cursor-pointer"
                              title="上へ移動"
                            >
                              <ArrowUp className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              disabled={fullIdx === staffList.length - 1}
                              onClick={() => moveOrder(fullIdx, 1)}
                              className="p-0.5 text-slate-400 hover:text-indigo-600 disabled:opacity-30 cursor-pointer"
                              title="下へ移動"
                            >
                              <ArrowDown className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        )}
                      </div>
                    </td>
                    <td className="px-3 py-3 font-mono text-xs font-semibold text-slate-700 whitespace-nowrap">
                      {s.staff_code}
                    </td>
                    <td className="px-3 py-3 whitespace-nowrap">
                      <div className="font-semibold text-slate-900">{s.full_name}</div>
                      <div className="text-xs text-slate-500">
                        表示: <span className="font-medium">{s.display_name}</span>
                      </div>
                    </td>
                    <td className="px-3 py-3 whitespace-nowrap">
                      <div className="text-slate-800">{s.department || "—"}</div>
                      <div className="text-xs text-slate-500">
                        {s.job_title}
                        {s.role_title ? ` / ${s.role_title}` : ""}
                      </div>
                    </td>
                    <td className="px-3 py-3">
                      <div className="flex flex-wrap gap-1">
                        {s.skills.length === 0 ? (
                          <span className="text-xs text-slate-400">未設定</span>
                        ) : (
                          s.skills.map((sk) => (
                            <span
                              key={sk.id}
                              className={`inline-flex items-center rounded px-2 py-0.5 text-[11px] font-medium ${
                                sk.category === "qualification"
                                  ? "bg-sky-50 text-sky-800 border border-sky-200"
                                  : "bg-purple-50 text-purple-800 border border-purple-200"
                              }`}
                            >
                              {sk.name}
                            </span>
                          ))
                        )}
                      </div>
                    </td>
                    <td className="px-3 py-3 whitespace-nowrap">
                      <span
                        className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium ${st.badgeClass}`}
                      >
                        {st.label}
                      </span>
                    </td>
                    <td className="px-3 py-3 whitespace-nowrap text-xs text-slate-600 font-mono">
                      <div>入: {s.hire_date}</div>
                      {s.retire_date && (
                        <div className="text-rose-600">退: {s.retire_date}</div>
                      )}
                    </td>
                    <td className="px-3 py-3 whitespace-nowrap text-right">
                      <div className="inline-flex items-center gap-1.5">
                        <Link
                          href={`/settings/staff-rules?staffId=${s.id}`}
                          className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1 text-xs text-slate-700 hover:bg-slate-100"
                        >
                          <Sliders className="h-3.5 w-3.5" />
                          個別条件
                        </Link>
                        {canWrite && (
                          <>
                            <button
                              type="button"
                              onClick={() => openEditModal(s, "info")}
                              className="inline-flex items-center gap-1 rounded-lg border border-indigo-200 bg-indigo-50 px-2.5 py-1 text-xs font-medium text-indigo-700 hover:bg-indigo-100 cursor-pointer"
                            >
                              <Edit3 className="h-3.5 w-3.5" />
                              編集
                            </button>
                            <button
                              type="button"
                              onClick={() => openEditModal(s, "lifecycle")}
                              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1 text-xs text-slate-700 hover:bg-slate-100 cursor-pointer"
                            >
                              <History className="h-3.5 w-3.5" />
                              休職/退職
                            </button>
                          </>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
              {filtered.length === 0 && (
                <tr>
                  <td
                    colSpan={8}
                    className="px-4 py-8 text-center text-sm text-slate-500"
                  >
                    条件に一致するスタッフが見つかりませんでした。
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* 新規登録モーダル */}
      {createOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="bg-white rounded-2xl border border-slate-200 shadow-xl w-full max-w-lg max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200">
              <div className="flex items-center gap-2 font-bold text-slate-900">
                <UserPlus className="h-5 w-5 text-indigo-600" />
                スタッフ新規登録
              </div>
              <button
                type="button"
                onClick={() => setCreateOpen(false)}
                className="p-1 rounded-lg text-slate-400 hover:bg-slate-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <form onSubmit={handleCreate} className="p-5 space-y-4">
              {formError && (
                <div className="rounded-lg bg-rose-50 border border-rose-200 px-3 py-2 text-sm text-rose-700">
                  {formError}
                </div>
              )}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    スタッフID（不変・必須）
                  </label>
                  <input
                    required
                    value={staffCode}
                    onChange={(e) => setStaffCode(e.target.value)}
                    placeholder="例: STF-009"
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    表示順
                  </label>
                  <input
                    type="number"
                    min={1}
                    value={displayOrder}
                    onChange={(e) => setDisplayOrder(Number(e.target.value))}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    氏名（必須）
                  </label>
                  <input
                    required
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    シフト表表示名（必須）
                  </label>
                  <input
                    required
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">所属</label>
                  <input
                    value={department}
                    onChange={(e) => setDepartment(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">職種</label>
                  <input
                    value={jobTitle}
                    onChange={(e) => setJobTitle(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">役割</label>
                  <input
                    value={roleTitle}
                    onChange={(e) => setRoleTitle(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">入職日</label>
                <input
                  type="date"
                  required
                  value={hireDate}
                  onChange={(e) => setHireDate(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">資格・役割</label>
                <div className="flex flex-wrap gap-2">
                  {skills.map((sk) => {
                    const checked = selectedSkillIds.includes(sk.id);
                    return (
                      <button
                        key={sk.id}
                        type="button"
                        onClick={() =>
                          setSelectedSkillIds((prev) =>
                            prev.includes(sk.id)
                              ? prev.filter((x) => x !== sk.id)
                              : [...prev, sk.id]
                          )
                        }
                        className={`rounded-full border px-3 py-1 text-xs font-medium cursor-pointer ${
                          checked
                            ? "bg-indigo-600 text-white border-indigo-600"
                            : "bg-white text-slate-700 border-slate-300"
                        }`}
                      >
                        {sk.name}
                      </button>
                    );
                  })}
                </div>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">備考</label>
                <textarea
                  rows={2}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setCreateOpen(false)}
                  className="rounded-lg border border-slate-300 px-4 py-2 text-sm text-slate-700"
                >
                  キャンセル
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-60 cursor-pointer"
                >
                  {submitting ? "登録中..." : "登録する"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* 編集・休職/退職/再雇用モーダル */}
      {editTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="bg-white rounded-2xl border border-slate-200 shadow-xl w-full max-w-xl max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200">
              <div>
                <div className="font-bold text-slate-900">
                  {editTarget.full_name}（{editTarget.staff_code}）
                </div>
                <div className="text-xs text-slate-500">
                  スタッフIDは不変のため、氏名変更や退職でも過去月シフトデータは破損しません。
                </div>
              </div>
              <button
                type="button"
                onClick={() => setEditTarget(null)}
                className="p-1 rounded-lg text-slate-400 hover:bg-slate-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="flex border-b border-slate-200 px-5 pt-2 gap-4 text-sm">
              <button
                type="button"
                onClick={() => setEditTab("info")}
                className={`pb-2.5 font-medium border-b-2 cursor-pointer ${
                  editTab === "info"
                    ? "border-indigo-600 text-indigo-700"
                    : "border-transparent text-slate-500"
                }`}
              >
                基本情報・資格編集
              </button>
              <button
                type="button"
                onClick={() => setEditTab("lifecycle")}
                className={`pb-2.5 font-medium border-b-2 cursor-pointer ${
                  editTab === "lifecycle"
                    ? "border-indigo-600 text-indigo-700"
                    : "border-transparent text-slate-500"
                }`}
              >
                休職・復職・退職・再雇用 / 在籍履歴
              </button>
            </div>

            <div className="p-5">
              {editError && (
                <div className="mb-4 rounded-lg bg-rose-50 border border-rose-200 px-3 py-2 text-sm text-rose-700">
                  {editError}
                </div>
              )}

              {editTab === "info" ? (
                <form onSubmit={handleSaveEdit} className="space-y-4">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">
                        氏名
                      </label>
                      <input
                        required
                        value={editForm.fullName}
                        onChange={(e) =>
                          setEditForm({ ...editForm, fullName: e.target.value })
                        }
                        className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">
                        シフト表表示名
                      </label>
                      <input
                        required
                        value={editForm.displayName}
                        onChange={(e) =>
                          setEditForm({ ...editForm, displayName: e.target.value })
                        }
                        className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                      />
                    </div>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">所属</label>
                      <input
                        value={editForm.department}
                        onChange={(e) =>
                          setEditForm({ ...editForm, department: e.target.value })
                        }
                        className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">職種</label>
                      <input
                        value={editForm.jobTitle}
                        onChange={(e) =>
                          setEditForm({ ...editForm, jobTitle: e.target.value })
                        }
                        className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">役割</label>
                      <input
                        value={editForm.roleTitle}
                        onChange={(e) =>
                          setEditForm({ ...editForm, roleTitle: e.target.value })
                        }
                        className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                      />
                    </div>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">入職日</label>
                      <input
                        type="date"
                        required
                        value={editForm.hireDate}
                        onChange={(e) =>
                          setEditForm({ ...editForm, hireDate: e.target.value })
                        }
                        className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">表示順</label>
                      <input
                        type="number"
                        min={1}
                        value={editForm.displayOrder}
                        onChange={(e) =>
                          setEditForm({
                            ...editForm,
                            displayOrder: Number(e.target.value),
                          })
                        }
                        className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                      />
                    </div>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                      資格・役割
                    </label>
                    <div className="flex flex-wrap gap-2">
                      {skills.map((sk) => {
                        const checked = editForm.skillIds.includes(sk.id);
                        return (
                          <button
                            key={sk.id}
                            type="button"
                            onClick={() =>
                              setEditForm((prev) => ({
                                ...prev,
                                skillIds: prev.skillIds.includes(sk.id)
                                  ? prev.skillIds.filter((x) => x !== sk.id)
                                  : [...prev.skillIds, sk.id],
                              }))
                            }
                            className={`rounded-full border px-3 py-1 text-xs font-medium cursor-pointer ${
                              checked
                                ? "bg-indigo-600 text-white border-indigo-600"
                                : "bg-white text-slate-700 border-slate-300"
                            }`}
                          >
                            {sk.name}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">備考</label>
                    <textarea
                      rows={2}
                      value={editForm.notes}
                      onChange={(e) =>
                        setEditForm({ ...editForm, notes: e.target.value })
                      }
                      className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                    />
                  </div>
                  <div className="flex justify-end gap-2 pt-2 border-t border-slate-200">
                    <button
                      type="button"
                      onClick={() => setEditTarget(null)}
                      className="rounded-lg border border-slate-300 px-4 py-2 text-sm text-slate-700"
                    >
                      閉じる
                    </button>
                    <button
                      type="submit"
                      disabled={editBusy}
                      className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-60 cursor-pointer"
                    >
                      {editBusy ? "保存中..." : "変更を保存"}
                    </button>
                  </div>
                </form>
              ) : (
                <div className="space-y-5">
                  <form
                    onSubmit={handleLifecycleSubmit}
                    className="rounded-xl border border-slate-200 bg-slate-50 p-4 space-y-3"
                  >
                    <div className="text-xs font-bold text-slate-800">
                      在籍ステータス変更（現在: {STATUS_META[editTarget.employment_status].label}）
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block text-xs font-semibold text-slate-700 mb-1">
                          実行する処理
                        </label>
                        <select
                          value={lifecycleAction}
                          onChange={(e) =>
                            setLifecycleAction(
                              e.target.value as
                                | "leave"
                                | "return_to_work"
                                | "retire"
                                | "rehire"
                            )
                          }
                          className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white"
                        >
                          {editTarget.employment_status === "active" && (
                            <>
                              <option value="leave">休職処理</option>
                              <option value="retire">退職処理（過去データ保持）</option>
                            </>
                          )}
                          {editTarget.employment_status === "leave" && (
                            <>
                              <option value="return_to_work">復職処理</option>
                              <option value="retire">退職処理（過去データ保持）</option>
                            </>
                          )}
                          {editTarget.employment_status === "retired" && (
                            <option value="rehire">再雇用処理</option>
                          )}
                        </select>
                      </div>
                      <div>
                        <label className="block text-xs font-semibold text-slate-700 mb-1">
                          適用日（退職日／開始日）
                        </label>
                        <input
                          type="date"
                          required
                          value={lifecycleDate}
                          onChange={(e) => setLifecycleDate(e.target.value)}
                          className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white"
                        />
                      </div>
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">
                        履歴メモ（任意）
                      </label>
                      <input
                        value={lifecycleNote}
                        onChange={(e) => setLifecycleNote(e.target.value)}
                        placeholder="例: 産休・育休からの復職 / 退職"
                        className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white"
                      />
                    </div>
                    <div className="flex justify-end">
                      <button
                        type="submit"
                        disabled={editBusy}
                        className={`inline-flex items-center gap-1.5 rounded-lg px-4 py-2 text-sm font-semibold text-white cursor-pointer disabled:opacity-60 ${
                          lifecycleAction === "retire"
                            ? "bg-rose-600 hover:bg-rose-700"
                            : "bg-indigo-600 hover:bg-indigo-700"
                        }`}
                      >
                        {lifecycleAction === "retire" || lifecycleAction === "leave" ? (
                          <UserMinus className="h-4 w-4" />
                        ) : (
                          <UserCheck className="h-4 w-4" />
                        )}
                        {editBusy ? "処理中..." : "ステータスを変更"}
                      </button>
                    </div>
                  </form>

                  <div>
                    <h4 className="text-xs font-bold text-slate-700 mb-2">
                      在籍履歴（過去月シフト表示の基準）
                    </h4>
                    <div className="rounded-lg border border-slate-200 divide-y divide-slate-100 text-xs">
                      {editPeriods.map((p) => (
                        <div
                          key={p.id}
                          className="px-3 py-2 flex items-center justify-between gap-2"
                        >
                          <div>
                            <span className="font-semibold text-slate-800">
                              {PERIOD_STATUS_LABEL[p.status] || p.status}
                            </span>
                            {p.note && (
                              <span className="ml-2 text-slate-500">{p.note}</span>
                            )}
                          </div>
                          <span className="font-mono text-slate-600">
                            {p.start_date} 〜 {p.end_date ?? "現在"}
                          </span>
                        </div>
                      ))}
                      {editPeriods.length === 0 && (
                        <div className="px-3 py-4 text-center text-slate-400">
                          履歴がありません
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
