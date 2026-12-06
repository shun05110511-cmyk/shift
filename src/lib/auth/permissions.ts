export const PERMISSION_KEYS = [
  "dashboard:view",
  "staff:read",
  "staff:write",
  "rules:read",
  "rules:write",
  "requests:read_all",
  "requests:approve",
  "requests:submit_own",
  "events:write",
  "schedule:generate",
  "schedule:edit",
  "schedule:finalize",
  "excel:export",
  "roles:manage",
  "audit:read",
] as const;

export type PermissionKey = (typeof PERMISSION_KEYS)[number];

export interface PermissionMeta {
  key: PermissionKey;
  label: string;
  category: string;
  description: string;
}

export const PERMISSION_CATALOG: PermissionMeta[] = [
  {
    key: "dashboard:view",
    label: "ダッシュボード閲覧",
    category: "基本",
    description: "ホーム画面および権限範囲内のサマリー閲覧",
  },
  {
    key: "staff:read",
    label: "スタッフ一覧・詳細閲覧",
    category: "スタッフ管理",
    description: "全スタッフの基本情報・在籍状況・資格の閲覧",
  },
  {
    key: "staff:write",
    label: "スタッフ追加・編集・退職処理",
    category: "スタッフ管理",
    description: "スタッフの新規追加・情報変更・休職・復職・退職・表示順変更",
  },
  {
    key: "rules:read",
    label: "勤務区分・ルール閲覧",
    category: "勤務条件・ルール",
    description: "勤務区分・勤務テンプレート・共通/曜日/個別ルールの閲覧",
  },
  {
    key: "rules:write",
    label: "勤務区分・ルール変更",
    category: "勤務条件・ルール",
    description: "勤務区分・テンプレート・共通/曜日/時間帯/個別ルールの作成・変更",
  },
  {
    key: "requests:read_all",
    label: "全スタッフ希望閲覧",
    category: "希望申請・承認",
    description: "提出状況・スタッフ別希望一覧・希望理由・集中日の確認",
  },
  {
    key: "requests:approve",
    label: "希望承認・差戻し・代理入力",
    category: "希望申請・承認",
    description: "希望受付期間設定・希望の承認/差戻し/却下/修正・代理登録",
  },
  {
    key: "requests:submit_own",
    label: "自分の希望入力・提出",
    category: "スタッフ本人",
    description: "自分の希望休・勤務希望・勤務不可時間の入力と提出",
  },
  {
    key: "events:write",
    label: "講座・特別予定管理",
    category: "特別予定",
    description: "講座・研修・学会・出勤扱い等の予定登録と担当割当",
  },
  {
    key: "schedule:generate",
    label: "シフト自動作成実行",
    category: "シフト作成・運用",
    description: "最適化エンジンによる月間シフト自動作成・部分再計算の実行",
  },
  {
    key: "schedule:edit",
    label: "シフト手動編集・固定・保存",
    category: "シフト作成・運用",
    description: "月間シフト表での手動修正・セル固定・バージョン保存",
  },
  {
    key: "schedule:finalize",
    label: "シフト確定・公開",
    category: "シフト作成・運用",
    description: "シフトの確定処理・スタッフへの公開・前月ルール引継ぎ",
  },
  {
    key: "excel:export",
    label: "Excel出力",
    category: "シフト作成・運用",
    description: "シフト表Excel出力プロファイル管理とダウンロード",
  },
  {
    key: "roles:manage",
    label: "権限・アカウント管理",
    category: "システム管理",
    description: "シフト担当者等の権限範囲変更・ユーザーロール割当",
  },
  {
    key: "audit:read",
    label: "操作・監査ログ閲覧",
    category: "システム管理",
    description: "変更履歴および操作ログの確認",
  },
];

export const DEFAULT_ROLE_PERMISSIONS: Record<string, PermissionKey[]> = {
  admin: [...PERMISSION_KEYS],
  shift_manager: [
    "dashboard:view",
    "staff:read",
    "rules:read",
    "requests:read_all",
    "requests:approve",
    "requests:submit_own",
    "events:write",
    "schedule:generate",
    "schedule:edit",
    "excel:export",
  ],
  staff: ["dashboard:view", "requests:submit_own"],
};

export function hasPermission(
  permissions: readonly string[],
  required: PermissionKey
): boolean {
  return permissions.includes(required);
}

export function hasAnyPermission(
  permissions: readonly string[],
  required: readonly PermissionKey[]
): boolean {
  return required.some((p) => permissions.includes(p));
}
