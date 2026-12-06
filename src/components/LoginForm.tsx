"use client";

import React, { useState } from "react";
import { useRouter } from "next/navigation";
import { Lock, Mail, LogIn, Info } from "lucide-react";

const DEMO_ACCOUNTS = [
  {
    role: "管理者（全権限）",
    email: "admin@example.local",
    password: "Admin1234!",
    desc: "設定・スタッフ・権限管理・全画面アクセス可",
  },
  {
    role: "シフト担当者（権限変更可）",
    email: "manager@example.local",
    password: "Manager1234!",
    desc: "許可された範囲のシフト・希望管理が利用可",
  },
  {
    role: "スタッフ（本人機能のみ）",
    email: "staff1@example.local",
    password: "Staff1234!",
    desc: "自分の希望申請・シフト閲覧のみ（他者情報不可）",
  },
];

export function LoginForm({ authProvider }: { authProvider: "local" | "supabase" }) {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "ログインに失敗しました。");
        return;
      }
      router.push("/");
      router.refresh();
    } catch {
      setError("通信エラーが発生しました。サーバーの起動状態を確認してください。");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="min-h-screen flex items-center justify-center bg-gradient-to-br from-slate-100 via-indigo-50/40 to-slate-100 p-4">
      <div className="w-full max-w-md space-y-5">
        <div className="text-center">
          <div className="mx-auto h-12 w-12 rounded-xl bg-indigo-600 text-white flex items-center justify-center font-bold text-lg shadow-md">
            SF
          </div>
          <h1 className="mt-3 text-xl font-bold text-slate-900">
            月間シフト自動作成・管理システム
          </h1>
          <p className="mt-1 text-xs text-slate-500">
            認証方式:{" "}
            {authProvider === "supabase"
              ? "Supabase Auth"
              : "ローカル検証認証（架空テストデータ）"}
          </p>
        </div>

        <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-6">
          <form onSubmit={handleSubmit} className="space-y-4">
            {error && (
              <div
                role="alert"
                className="rounded-lg bg-rose-50 border border-rose-200 px-3.5 py-2.5 text-sm text-rose-700"
              >
                {error}
              </div>
            )}

            <div>
              <label
                htmlFor="email"
                className="block text-sm font-medium text-slate-700 mb-1"
              >
                メールアドレス
              </label>
              <div className="relative">
                <Mail className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  id="email"
                  type="email"
                  required
                  autoComplete="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="example@example.local"
                  className="w-full rounded-lg border border-slate-300 pl-9 pr-3 py-2 text-sm focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
                />
              </div>
            </div>

            <div>
              <label
                htmlFor="password"
                className="block text-sm font-medium text-slate-700 mb-1"
              >
                パスワード
              </label>
              <div className="relative">
                <Lock className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  id="password"
                  type="password"
                  required
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="パスワードを入力"
                  className="w-full rounded-lg border border-slate-300 pl-9 pr-3 py-2 text-sm focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
                />
              </div>
            </div>

            <button
              type="submit"
              disabled={loading}
              className="w-full flex items-center justify-center gap-2 rounded-lg bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-60 transition-colors cursor-pointer"
            >
              <LogIn className="h-4 w-4" />
              {loading ? "ログイン中..." : "ログイン"}
            </button>
          </form>
        </div>

        {authProvider === "local" && (
          <div className="bg-white/90 rounded-xl border border-slate-200 p-4 text-xs text-slate-600 space-y-2.5">
            <div className="flex items-center gap-1.5 font-semibold text-slate-800">
              <Info className="h-4 w-4 text-indigo-500" />
              ローカル検証用アカウント（クリックで自動入力）
            </div>
            <div className="space-y-1.5">
              {DEMO_ACCOUNTS.map((acc) => (
                <button
                  key={acc.email}
                  type="button"
                  onClick={() => {
                    setEmail(acc.email);
                    setPassword(acc.password);
                    setError(null);
                  }}
                  className="w-full text-left rounded-lg border border-slate-200 hover:border-indigo-300 hover:bg-indigo-50/40 px-3 py-2 transition-colors cursor-pointer"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-slate-800">
                      {acc.role}
                    </span>
                    <span className="font-mono text-[11px] text-indigo-700">
                      {acc.email}
                    </span>
                  </div>
                  <div className="text-[11px] text-slate-500 mt-0.5">
                    {acc.desc}
                  </div>
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
