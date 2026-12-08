# 月間シフト自動作成・管理アプリ（Shift Manager）

スタッフの希望休・出勤希望・勤務可能時間を収集し，共通ルール・曜日別／時間帯別ルール・スタッフ個別ルール・講座／研修等の特別予定を考慮して月間シフトを自動作成・手動編集・履歴管理・Excel出力するWebアプリケーションです。

## 設計・運用ドキュメント（`docs/`・`solver/`）

- [docs/SHIFT_APP_SPEC.md](docs/SHIFT_APP_SPEC.md) — 正式仕様書・曖昧点整理・権限マトリクス
- [docs/IMPLEMENTATION_PLAN.md](docs/IMPLEMENTATION_PLAN.md) — フェーズ0〜8 段階的開発計画
- [docs/DATABASE_DESIGN.md](docs/DATABASE_DESIGN.md) — 全29テーブルDB設計・ER図・RLS方針
- [docs/UI_SCREEN_MAP.md](docs/UI_SCREEN_MAP.md) — 全16主要画面＋補助画面の画面構成・遷移図
- [docs/SCHEDULING_RULES.md](docs/SCHEDULING_RULES.md) — OR-Tools (CP-SAT) 制約・優先順位・診断設計
- [docs/EXCEL_EXPORT_SPEC.md](docs/EXCEL_EXPORT_SPEC.md) — Excel 4シート構成・日付縦×スタッフ横レイアウト仕様
- [docs/USER_MANUAL.md](docs/USER_MANUAL.md) — 管理者・シフト担当者・スタッフ向け日本語操作マニュアル
- [docs/OPERATIONS_BACKUP_GUIDE.md](docs/OPERATIONS_BACKUP_GUIDE.md) — バックアップ・復元・Supabase移行・Pythonソルバー運用手順
- [docs/FIREBASE_DEPLOY_GUIDE.md](docs/FIREBASE_DEPLOY_GUIDE.md) — Firebase（Firestore + Firebase App Hosting）デプロイ手順書
- [docs/CLOUDFLARE_FIREBASE_DEPLOY_GUIDE.md](docs/CLOUDFLARE_FIREBASE_DEPLOY_GUIDE.md) — **Cloudflare Workers ＋ Firebase Cloud Firestore デプロイ手順書（無料枠対応）**
- [solver/README.md](solver/README.md) — Python FastAPI + Google OR-Tools (CP-SAT) ソルバー起動手順

## ローカル環境での起動手順（外部サービス認証情報不要）

```bash
npm install
npm run db:init
npm run dev
```

ブラウザで `http://127.0.0.1:3000` を開くとログイン画面へ遷移します。  
初回起動時にローカル組込PostgreSQL（`./data/pgdata` のPGlite）へ全29テーブルと架空サンプルデータが自動投入されます。

### ローカル検証用アカウント（架空データ）

| ロール | メールアドレス | パスワード |
| --- | --- | --- |
| 管理者 | `admin@example.local` | `Admin1234!` |
| シフト担当者 | `manager@example.local` | `Manager1234!` |
| スタッフ（鈴木 一郎） | `staff1@example.local` | `Staff1234!` |
| スタッフ（高橋 美咲） | `staff2@example.local` | `Staff1234!` |

## Supabase（本番PostgreSQL / Supabase Auth）接続方法

1. Supabaseプロジェクトを作成し，`supabase/migrations/0001_initial_schema.sql` と `supabase/migrations/0002_rls_policies.sql` をSQL EditorまたはSupabase CLIで適用します。
2. `.env.example` を `.env.local` にコピーし，以下を設定します：
   - `DATABASE_URL`（Supabase PostgreSQL接続文字列）
   - `SESSION_SECRET`（32文字以上のランダム文字列）
   - `AUTH_PROVIDER=supabase` および `NEXT_PUBLIC_SUPABASE_URL` / `NEXT_PUBLIC_SUPABASE_ANON_KEY`
3. アプリを再起動すると自動的にSupabase PostgreSQLへ接続します。

## テスト・検証コマンド

```bash
npm run typecheck
npm test
npm run build
```
