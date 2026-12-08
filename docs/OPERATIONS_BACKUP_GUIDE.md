# 運用・バックアップ・復元・外部連携ガイド

- 対象システム: 月間シフト自動作成・管理アプリ（Shift Manager）
- バージョン: `1.0.0`

---

## 1. 環境構成の切り替え（ローカル運用 ⇔ 本番Supabase運用）

本アプリは環境変数（`.env.local`）の有無により、以下の2モードを自動判定します。

| 項目 | ローカル完結モード（既定） | 本番クラウドモード（Supabase + Python Solver） |
| --- | --- | --- |
| データベース | 組込PostgreSQL (`@electric-sql/pglite`)<br>保存先: `./data/pgdata` | PostgreSQL / Supabase (`DATABASE_URL` 設定時) |
| 認証 | ローカルDB署名Cookie (`scrypt` + HMAC-SHA256) | Supabase Auth (`AUTH_PROVIDER=supabase`) |
| 自動作成エンジン | 内蔵決定論的制約ソルバー（外部通信なし） | Python FastAPI + Google OR-Tools CP-SAT (`SOLVER_API_URL` 設定時) |

---

## 2. バックアップおよび復元手順

### 2-1. ローカル運用（PGlite `./data/pgdata`）のバックアップ

1. **アプリサーバーを停止**します（データファイル書き込み中の不整合を防ぐため）。
2. プロジェクト直下の `data/pgdata` フォルダ丸ごとを、日付付きの安全な保管先へコピーまたはZIP圧縮します。

```powershell
# PowerShell バックアップ例
$ts = Get-Date -Format "yyyyMMdd_HHmmss"
Compress-Archive -Path ".\data\pgdata" -DestinationPath "..\backups\shift_pgdata_$ts.zip"
```

#### ローカル復元手順
1. アプリサーバーを停止します。
2. 現在の `data/pgdata` を別名に退避します（例：`data/pgdata_before_restore`）。
3. バックアップZIPを `data/pgdata` へ展開します。
4. アプリを起動し、ダッシュボードと過去月シフト・スタッフ一覧が正常に閲覧できることを確認します。

---

### 2-2. 本番運用（PostgreSQL / Supabase）のバックアップ

#### 自動バックアップ（Supabase管理画面）
- Supabase Pro プラン以上では Daily Backups / Point-in-Time Recovery (PITR) を有効化してください。

#### 手動論理バックアップ（`pg_dump`）
```bash
# カスタム形式（推奨：復元時にテーブル単位選択や並列復元が可能）
pg_dump "$DATABASE_URL" --format=custom --no-owner --no-acl -f "shift_backup_$(date +%Y%m%d_%H%M%S).dump"

# プレーンSQL形式
pg_dump "$DATABASE_URL" --no-owner --no-acl -f "shift_backup_$(date +%Y%m%d_%H%M%S).sql"
```

#### 本番復元手順（`pg_restore` / `psql`）
> **注意**: 本番環境へ直接リストアする前に、必ずステージングDBまたは別スキーマで復元検証を行ってください。

```bash
# カスタム形式からの復元
pg_restore --clean --if-exists --no-owner --no-acl -d "$TARGET_DATABASE_URL" shift_backup_YYYYMMDD_HHMMSS.dump

# プレーンSQL形式からの復元
psql "$TARGET_DATABASE_URL" -f shift_backup_YYYYMMDD_HHMMSS.sql
```

復元後に確認すべき項目：
- 全29テーブルが存在すること（`/api/health` およびダッシュボードのテーブル数表示）
- 過去月の確定済みシフト（`schedule_versions.status = 'finalized'`）が破損なく表示されること
- 監査ログ（`audit_logs`）および出力履歴（`export_history`）が保持されていること

---

## 3. Supabase 本番移行手順

1. Supabase で新規プロジェクトを作成します。
2. Supabase SQL Editor（または `psql` / Supabase CLI）で以下2ファイルを順番に実行します：
   - [supabase/migrations/0001_initial_schema.sql](../supabase/migrations/0001_initial_schema.sql)（全29テーブル・インデックス・制約）
   - [supabase/migrations/0002_rls_policies.sql](../supabase/migrations/0002_rls_policies.sql)（Row Level Security ポリシー）
3. `.env.example` を `.env.local` にコピーし、以下を設定します：
   ```env
   DATABASE_URL=postgresql://postgres:<PASSWORD>@db.<PROJECT_REF>.supabase.co:5432/postgres
   SESSION_SECRET=<32文字以上のランダム秘密鍵>
   COOKIE_SECURE=true
   AUTH_PROVIDER=supabase
   NEXT_PUBLIC_SUPABASE_URL=https://<PROJECT_REF>.supabase.co
   NEXT_PUBLIC_SUPABASE_ANON_KEY=<ANON_KEY>
   SUPABASE_SERVICE_ROLE_KEY=<SERVICE_ROLE_KEY>
   ```
4. 初期組織・拠点・ロール・勤務区分を投入する場合は `npm run db:init` を実行し、本番移行前にサンプルアカウントを無効化または実運用アカウントへ差し替えてください。

---

## 4. Python + OR-Tools (CP-SAT) ソルバー起動手順

大規模スタッフ数や複雑なソフト制約最適化を Google OR-Tools CP-SAT で実行する場合は、`solver/` マイクロサービスを起動して接続します。

### 4-1. Python 直接起動（Python 3.11+）
```bash
cd solver
python -m venv .venv
# Windows: .venv\Scripts\activate  /  macOS・Linux: source .venv/bin/activate
pip install -r requirements.txt
uvicorn app:app --host 127.0.0.1 --port 8000
```

### 4-2. Docker 起動
```bash
cd solver
docker build -t shift-solver .
docker run -d --name shift-solver -p 8000:8000 shift-solver
```

### 4-3. Next.js アプリ側への接続設定
`.env.local` に以下を追記してアプリを再起動します：
```env
SOLVER_API_URL=http://127.0.0.1:8000
SOLVER_TIMEOUT_MS=25000
```
- 疎通確認：`GET http://127.0.0.1:8000/health` が `{"status":"ok","engine":"ortools-cp-sat"}` を返せば連携完了です。
- `SOLVER_API_URL` 未設定時はアプリ内蔵の決定論的制約ソルバーが動作します（いずれもハード制約を無断緩和しません）。

---

## 5. セキュリティ・運用上の注意

- **Cookie セキュリティ**: HTTPS 配信環境（Vercel / リバースプロキシ配下）では必ず `COOKIE_SECURE=true` を設定してください。ローカル LAN 上の HTTP でスマホから検証する場合のみ `COOKIE_SECURE=false` とします。
- **秘密鍵管理**: `.env.local` および `data/pgdata` は `.gitignore` 済みです。絶対に Git リポジトリへコミットしないでください。
- **外部通知・課金**: 本アプリには無断で外部メール送信・LINE通知・課金実行を行う処理は含まれていません。通知機能を追加する場合は必ず管理者の明示承認のもとで設定してください。
- **データ保護**: 開発・検証環境では実在のスタッフ氏名・連絡先・健康情報を登録しないでください。
