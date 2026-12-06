"use client";

import React, { useState } from "react";
import { Check, Save, ShieldCheck, Users } from "lucide-react";
import type { PermissionKey, PermissionMeta } from "@/lib/auth/permissions";

export interface RoleRecord {
  id: string;
  code: string;
  name: string;
  description: string;
  is_system_role: boolean;
  permissions: PermissionKey[];
}

export interface UserRecord {
  id: string;
  email: string;
  display_name: string;
  is_active: boolean;
  role_id: string;
  role_code: string;
  role_name: string;
  last_login_at: string | null;
  staff_code: string | null;
}

interface Props {
  initialRoles: RoleRecord[];
  initialUsers: UserRecord[];
  permissionCatalog: PermissionMeta[];
  currentUserId: string;
}

export function RoleManagementClient({
  initialRoles,
  initialUsers,
  permissionCatalog,
  currentUserId,
}: Props) {
  const [roles, setRoles] = useState<RoleRecord[]>(initialRoles);
  const [users, setUsers] = useState<UserRecord[]>(initialUsers);
  const [savingRoleId, setSavingRoleId] = useState<string | null>(null);
  const [savingUserId, setSavingUserId] = useState<string | null>(null);
  const [message, setMessage] = useState<{ type: "ok" | "err"; text: string } | null>(
    null
  );

  function togglePermission(roleId: string, perm: PermissionKey) {
    setRoles((prev) =>
      prev.map((r) => {
        if (r.id !== roleId || r.code === "admin") return r;
        const exists = r.permissions.includes(perm);
        return {
          ...r,
          permissions: exists
            ? r.permissions.filter((p) => p !== perm)
            : [...r.permissions, perm],
        };
      })
    );
  }

  async function saveRolePermissions(role: RoleRecord) {
    setMessage(null);
    setSavingRoleId(role.id);
    try {
      const res = await fetch(`/api/admin/roles/${role.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ permissions: role.permissions }),
      });
      const data = await res.json();
      if (!res.ok) {
        setMessage({ type: "err", text: data.error || "権限の保存に失敗しました。" });
        return;
      }
      setMessage({
        type: "ok",
        text: `ロール「${role.name}」の権限設定を保存しました（次のリクエストから即時反映されます）。`,
      });
    } catch {
      setMessage({ type: "err", text: "通信エラーが発生しました。" });
    } finally {
      setSavingRoleId(null);
    }
  }

  async function updateUser(
    userId: string,
    patch: { roleId?: string; isActive?: boolean }
  ) {
    setMessage(null);
    setSavingUserId(userId);
    try {
      const res = await fetch(`/api/admin/users/${userId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(patch),
      });
      const data = await res.json();
      if (!res.ok) {
        setMessage({
          type: "err",
          text: data.error || "ユーザー設定の更新に失敗しました。",
        });
        return;
      }
      setUsers((prev) =>
        prev.map((u) => {
          if (u.id !== userId) return u;
          const matchedRole = roles.find((r) => r.id === data.roleId);
          return {
            ...u,
            role_id: data.roleId,
            role_code: matchedRole?.code ?? u.role_code,
            role_name: matchedRole?.name ?? u.role_name,
            is_active: data.isActive,
          };
        })
      );
      setMessage({ type: "ok", text: "アカウント設定を更新しました。" });
    } catch {
      setMessage({ type: "err", text: "通信エラーが発生しました。" });
    } finally {
      setSavingUserId(null);
    }
  }

  return (
    <div className="space-y-6">
      {message && (
        <div
          className={`rounded-xl border px-4 py-3 text-sm ${
            message.type === "ok"
              ? "bg-emerald-50 border-emerald-200 text-emerald-800"
              : "bg-rose-50 border-rose-200 text-rose-800"
          }`}
        >
          {message.text}
        </div>
      )}

      {/* ロール別権限マトリクス */}
      <section className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
          <div>
            <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
              <ShieldCheck className="h-4 w-4 text-indigo-600" />
              ロール別アクセス権限設定（シフト担当者の権限範囲を自由に変更可能）
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              変更内容はサーバー側APIと画面アクセス制御の両方に即座に反映され、監査ログに記録されます。
            </p>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="min-w-full divide-y divide-slate-200 text-sm">
            <thead className="bg-slate-50 text-xs font-semibold text-slate-600">
              <tr>
                <th className="px-4 py-3 text-left">カテゴリ / 権限項目</th>
                {roles.map((r) => (
                  <th key={r.id} className="px-4 py-3 text-center whitespace-nowrap">
                    <div className="font-bold text-slate-900">{r.name}</div>
                    <div className="text-[11px] font-normal text-slate-500">
                      ({r.code})
                    </div>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {permissionCatalog.map((perm) => (
                <tr key={perm.key} className="hover:bg-slate-50/70">
                  <td className="px-4 py-2.5">
                    <div className="flex items-center gap-2">
                      <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-600">
                        {perm.category}
                      </span>
                      <span className="font-medium text-slate-900">
                        {perm.label}
                      </span>
                    </div>
                    <div className="text-xs text-slate-500 mt-0.5">
                      {perm.description}
                    </div>
                  </td>
                  {roles.map((r) => {
                    const checked = r.permissions.includes(perm.key);
                    const locked = r.code === "admin";
                    return (
                      <td key={r.id} className="px-4 py-2.5 text-center">
                        <button
                          type="button"
                          disabled={locked}
                          onClick={() => togglePermission(r.id, perm.key)}
                          aria-label={`${r.name}の${perm.label}`}
                          className={`inline-flex h-6 w-6 items-center justify-center rounded border transition-colors ${
                            checked
                              ? locked
                                ? "bg-indigo-200 border-indigo-300 text-indigo-800 cursor-not-allowed"
                                : "bg-indigo-600 border-indigo-600 text-white cursor-pointer"
                              : "bg-white border-slate-300 text-transparent hover:border-indigo-400 cursor-pointer"
                          }`}
                        >
                          <Check className="h-3.5 w-3.5" />
                        </button>
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
            <tfoot className="bg-slate-50 border-t border-slate-200">
              <tr>
                <td className="px-4 py-3 text-xs text-slate-500">
                  ※ 管理者ロールは誤ロックアウト防止のため全権限固定です。
                </td>
                {roles.map((r) => (
                  <td key={r.id} className="px-4 py-3 text-center">
                    {r.code === "admin" ? (
                      <span className="text-xs text-slate-400">全権限固定</span>
                    ) : (
                      <button
                        type="button"
                        disabled={savingRoleId === r.id}
                        onClick={() => saveRolePermissions(r)}
                        className="inline-flex items-center gap-1 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-60 cursor-pointer"
                      >
                        <Save className="h-3.5 w-3.5" />
                        {savingRoleId === r.id ? "保存中..." : "保存"}
                      </button>
                    )}
                  </td>
                ))}
              </tr>
            </tfoot>
          </table>
        </div>
      </section>

      {/* 利用者アカウント管理 */}
      <section className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200">
          <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
            <Users className="h-4 w-4 text-indigo-600" />
            利用者アカウント一覧・ロール割当
          </h2>
        </div>
        <div className="overflow-x-auto">
          <table className="min-w-full divide-y divide-slate-200 text-sm">
            <thead className="bg-slate-50 text-xs font-semibold text-slate-600">
              <tr>
                <th className="px-4 py-3 text-left">表示名 / メール</th>
                <th className="px-4 py-3 text-left">紐付けスタッフID</th>
                <th className="px-4 py-3 text-left">割当ロール</th>
                <th className="px-4 py-3 text-left">有効状態</th>
                <th className="px-4 py-3 text-left">最終ログイン</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {users.map((u) => {
                const isSelf = u.id === currentUserId;
                return (
                  <tr key={u.id} className="hover:bg-slate-50/70">
                    <td className="px-4 py-3">
                      <div className="font-medium text-slate-900">
                        {u.display_name}
                        {isSelf && (
                          <span className="ml-2 rounded bg-indigo-100 px-1.5 py-0.5 text-[10px] font-semibold text-indigo-700">
                            ログイン中
                          </span>
                        )}
                      </div>
                      <div className="text-xs text-slate-500 font-mono">
                        {u.email}
                      </div>
                    </td>
                    <td className="px-4 py-3 font-mono text-xs text-slate-600">
                      {u.staff_code || "—"}
                    </td>
                    <td className="px-4 py-3">
                      <select
                        disabled={isSelf || savingUserId === u.id}
                        value={u.role_id}
                        onChange={(e) =>
                          updateUser(u.id, { roleId: e.target.value })
                        }
                        className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs bg-white disabled:bg-slate-100"
                      >
                        {roles.map((r) => (
                          <option key={r.id} value={r.id}>
                            {r.name}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td className="px-4 py-3">
                      <button
                        type="button"
                        disabled={isSelf || savingUserId === u.id}
                        onClick={() =>
                          updateUser(u.id, { isActive: !u.is_active })
                        }
                        className={`rounded-full px-2.5 py-1 text-xs font-medium cursor-pointer disabled:cursor-not-allowed ${
                          u.is_active
                            ? "bg-emerald-100 text-emerald-800"
                            : "bg-rose-100 text-rose-800"
                        }`}
                      >
                        {u.is_active ? "有効" : "無効"}
                      </button>
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-500">
                      {u.last_login_at
                        ? new Date(u.last_login_at).toLocaleString("ja-JP", {
                            timeZone: "Asia/Tokyo",
                          })
                        : "未ログイン"}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
