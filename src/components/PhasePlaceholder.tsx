import React from "react";
import { Clock, CheckCircle2 } from "lucide-react";

interface PhasePlaceholderProps {
  phase: number;
  title: string;
  description: string;
  plannedFeatures: string[];
  children?: React.ReactNode;
}

export function PhasePlaceholder({
  phase,
  title,
  description,
  plannedFeatures,
  children,
}: PhasePlaceholderProps) {
  return (
    <div className="space-y-6">
      <div className="bg-amber-50 border border-amber-200 rounded-xl p-5">
        <div className="flex items-start gap-3">
          <Clock className="h-5 w-5 text-amber-600 mt-0.5 shrink-0" />
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center rounded-full bg-amber-100 px-2.5 py-0.5 text-xs font-semibold text-amber-800">
                フェーズ {phase} 実装予定
              </span>
              <h2 className="text-base font-bold text-slate-900">{title}</h2>
            </div>
            <p className="mt-1.5 text-sm text-slate-700 leading-relaxed">
              {description}
            </p>
            <p className="mt-1 text-xs text-amber-800">
              ※ 現在はフェーズ1（基本システム・DB・認証・権限管理）の段階です。データベーステーブルおよび権限ガードは構築済みです。
            </p>
          </div>
        </div>
      </div>

      <div className="bg-white rounded-xl border border-slate-200 p-5 shadow-sm">
        <h3 className="text-sm font-bold text-slate-900 mb-3">
          この画面で実装予定の機能一覧
        </h3>
        <ul className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          {plannedFeatures.map((feat) => (
            <li
              key={feat}
              className="flex items-start gap-2 text-sm text-slate-700"
            >
              <CheckCircle2 className="h-4 w-4 text-indigo-500 mt-0.5 shrink-0" />
              <span>{feat}</span>
            </li>
          ))}
        </ul>
      </div>

      {children}
    </div>
  );
}
