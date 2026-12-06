# 月間シフト自動作成・管理アプリ データベース設計書

- 文書ID: `DATABASE_DESIGN`
- バージョン: `1.0.0`
- 対象DBMS: PostgreSQL 15+（ローカル開発: PGlite / 本番: Supabase PostgreSQL）
- マイグレーションファイル: `supabase/migrations/0001_initial_schema.sql`, `supabase/migrations/0002_rls_policies.sql`

---

## 1. 設計方針

1. **全29テーブルの網羅**: 仕様書第15章に定義された29テーブルを正確なテーブル名で構築する。
2. **不変IDによる過去データ保全**: スタッフは不変UUID `staff.id` および変更されない業務ID `staff.staff_code` で参照し，氏名変更・退職・再雇用が発生しても過去の割当・集計・履歴を破壊しない。
3. **履歴・バージョン不変性**:
   - ルール変更は `rule_revisions` にスナップショット保存し，`schedule_versions` が適用した `rule_revision_id` および `attendance_type_snapshot_json` を保持する。
   - スタッフの在籍状況は `staff_employment_periods`（開始日・終了日・状態）で時系列管理し，対象月の在籍期間に応じて表示対象スタッフを自動判定する。
   - 個別勤務条件は `staff_contract_rules` の `effective_from` / `effective_to` で適用期間を管理する。
4. **同時編集競合の防止**: 主要エンティティに `lock_version INTEGER NOT NULL DEFAULT 1` を持たせ，楽観的ロックを実装する。
5. **時間帯別セグメントの重複禁止**: `assignment_segments` は開始分・終了分（`0 <= start_minute < end_minute <= 1440`）を保持し，アプリケーション層および検証ロジックで同一スタッフ・同一日の重複を禁止する。

---

## 2. ER図（主要エンティティ関連）

```mermaid
erDiagram
    organizations ||--o{ worksites : has
    organizations ||--o{ app_users : has
    organizations ||--o{ user_roles : defines
    user_roles ||--o{ app_users : assigned_to
    worksites ||--o{ staff : employs
    app_users |o--o| staff : links
    staff ||--o{ staff_employment_periods : has_history
    staff ||--o{ staff_contract_rules : has_rules
    organizations ||--o{ skills : defines
    staff ||--o{ staff_skills : holds
    skills ||--o{ staff_skills : assigned_to

    worksites ||--o{ attendance_types : defines
    worksites ||--o{ shift_templates : defines
    shift_templates ||--o{ template_segments : contains
    attendance_types ||--o{ template_segments : classifies

    worksites ||--o{ rule_sets : configures
    rule_sets ||--o{ rule_revisions : versions
    worksites ||--o{ staffing_requirements : defines
    worksites ||--o{ calendar_exceptions : overrides

    worksites ||--o{ request_windows : opens
    request_windows ||--o{ availability_requests : collects
    staff ||--o{ availability_requests : submits
    availability_requests ||--o{ request_decisions : reviewed_by

    worksites ||--o{ events : schedules
    attendance_types ||--o{ events : categorizes
    events ||--o{ event_staff_assignments : assigns
    staff ||--o{ event_staff_assignments : participates

    worksites ||--o{ schedule_months : manages
    schedule_months ||--o{ schedule_versions : snapshots
    schedule_versions ||--o{ daily_assignments : contains
    staff ||--o{ daily_assignments : assigned
    daily_assignments ||--o{ assignment_segments : splits_into
    schedule_months ||--o{ solver_runs : executes
    worksites ||--o{ export_profiles : saves
    schedule_versions ||--o{ export_history : exported_as
    organizations ||--o{ audit_logs : logs
```

---

## 3. 全29テーブル一覧と役割

### 3-1. 組織・認証・権限（4テーブル）

| # | テーブル名 | 主キー | 主なカラム・役割 |
| :-: | --- | --- | --- |
| 1 | `organizations` | `id` (UUID) | 組織名，タイムゾーン，既定設定JSON |
| 2 | `worksites` | `id` (UUID) | 拠点名，`organization_id`，`slot_interval_minutes`（初期30，15変更可），AM/中行/PM時間区分設定JSON |
| 3 | `user_roles` | `id` (UUID) | ロールコード（`admin` / `shift_manager` / `staff` 等），表示名，システム既定フラグ，細粒度権限配列 `permissions` (JSONB) |
| 4 | `app_users` | `id` (UUID) | `organization_id`，`role_id`，`auth_user_id`（Supabase連携用），`email`（一意），`password_hash`（ローカル認証用），`display_name`，`is_active`，`last_login_at` |

### 3-2. スタッフ・資格・在籍・個別条件（5テーブル）

| # | テーブル名 | 主キー | 主なカラム・役割 |
| :-: | --- | --- | --- |
| 5 | `staff` | `id` (UUID) | 不変の `staff_code`，`worksite_id`，`user_id`，氏名，シフト表示名，所属，職種，役割，入職日，退職日，在籍状況（`active`/`leave`/`retired`），表示順，備考，`lock_version` |
| 6 | `staff_employment_periods` | `id` (UUID) | スタッフの在籍履歴（`start_date`，`end_date`，`status`：`active`/`leave`/`retired`/`rehired`，備考）。退職後の再雇用や過去月表示の基準 |
| 7 | `staff_contract_rules` | `id` (UUID) | 適用期間（`effective_from`, `effective_to`），勤務可能曜日・時間帯JSON，固定休日JSON，標準勤務時間，月間勤務日数（目標・上限），月間休日数，最大連勤数，担当可能勤務区分，特別制限JSON，`lock_version` |
| 8 | `skills` | `id` (UUID) | 資格・役割マスタ（種別：`qualification` / `role`，名称，コード，有効フラグ）例：柔道整復師，鍼灸師，受付リーダー |
| 9 | `staff_skills` | `id` (UUID) | スタッフと資格・役割の多対多関連（取得日，失効日，メモ） |

### 3-3. 勤務区分・テンプレート（3テーブル）

| # | テーブル名 | 主キー | 主なカラム・役割 |
| :-: | --- | --- | --- |
| 10 | `attendance_types` | `id` (UUID) | 勤務区分コード・名称，Excel記号，背景色・文字色，標準開始/終了分，休憩分，**算入設定**（勤務日数算入方法，勤務時間算入方法，現場人数算入，AM/PM/中行人数算入），表示優先順位，有効フラグ，カスタム属性JSON |
| 11 | `shift_templates` | `id` (UUID) | 勤務パターン名（例：「終日標準」「AM+午後講座」），代表勤務区分，説明，有効フラグ |
| 12 | `template_segments` | `id` (UUID) | テンプレート内の時間帯別明細（`start_minute`, `end_minute`, `break_minutes`, `attendance_type_id`, `counts_onsite`, `sort_order`） |

### 3-4. ルール・必要人数・例外日（4テーブル）

| # | テーブル名 | 主キー | 主なカラム・役割 |
| :-: | --- | --- | --- |
| 13 | `rule_sets` | `id` (UUID) | 共通ルールまたは個別ルールセット（`scope`: `common`/`staff`，名称，有効フラグ，最新リビジョン参照，`lock_version`） |
| 14 | `rule_revisions` | `id` (UUID) | ルール変更履歴（`revision_no`, `effective_from`, `effective_to`, `hard_constraints_json`, `soft_weights_json`, `legal_disclaimer_ack`, 作成者・作成日時） |
| 15 | `staffing_requirements` | `id` (UUID) | 必要人数ルール（`scope`: `common`/`weekday`/`time_slot`/`holiday`/`specific_date`，`day_of_week`，`target_date`，`start_minute`，`end_minute`，`band_code`（AM/PM/MID/ALL），`min_headcount`，`recommended_headcount`，`required_skill_id`，`required_skill_count`，`is_hard`） |
| 16 | `calendar_exceptions` | `id` (UUID) | 特定日例外（`target_date`, `exception_type`: `holiday`/`closed`/`special_open`/`lecture_day`/`school_event`/`custom_staffing`, 名称，休業フラグ，上書き設定JSON） |

### 3-5. 希望受付・申請・承認（3テーブル）

| # | テーブル名 | 主キー | 主なカラム・役割 |
| :-: | --- | --- | --- |
| 17 | `request_windows` | `id` (UUID) | 対象年月（`target_year`, `target_month`），受付開始・締切日時，対象スタッフID配列，希望休上限件数，申請可能区分配列，締切後変更方針，未提出者扱い，受付状態 |
| 18 | `availability_requests` | `id` (UUID) | 申請単位（`request_window_id`, `staff_id`, `target_date`, `request_type` 10種, `start_minute`, `end_minute`, `priority_mode`: `hard_mandatory`/`soft_preferred`, `status`: `draft`/`submitted`/`approved`/`partially_approved`/`returned`/`rejected`, `reason`（他スタッフ非公開）, `is_post_deadline_change`, `submitted_by_user_id`, `lock_version`） |
| 19 | `request_decisions` | `id` (UUID) | 承認・差戻し・却下・修正・代理入力の履歴（`availability_request_id`, `action`, `previous_status`, `new_status`, `decided_by_user_id`, `decision_note`, `override_payload_json`, `decided_at`） |

### 3-6. 講座・研修・特別予定（2テーブル）

| # | テーブル名 | 主キー | 主なカラム・役割 |
| :-: | --- | --- | --- |
| 20 | `events` | `id` (UUID) | 予定名，日付，開始/終了分，場所，`attendance_type_id`，出勤扱いフラグ，勤務時間算入，現場人数算入，固定予定フラグ，備考 |
| 21 | `event_staff_assignments` | `id` (UUID) | 予定担当スタッフ多対多（`event_id`, `staff_id`, `role_note`, `is_fixed`, 競合検知フラグ） |

### 3-7. 月間シフト・バージョン・割当・自動作成（5テーブル）

| # | テーブル名 | 主キー | 主なカラム・役割 |
| :-: | --- | --- | --- |
| 22 | `schedule_months` | `id` (UUID) | 対象拠点・年月（`year`, `month`, `status`: `preparing`/`drafting`/`review`/`finalized`/`published`, `published_version_id`, `inherited_from_month_id`） |
| 23 | `schedule_versions` | `id` (UUID) | シフトバージョン（`version_no`, `label` 例：「第1案」「修正版」「確定版」, `status`, `parent_version_id`, `rule_revision_id`, `attendance_types_snapshot`, `summary_metrics_json`, `is_finalized`, `is_published`, `lock_version`） |
| 24 | `daily_assignments` | `id` (UUID) | 1スタッフ×1日の割当ヘッダ（`schedule_version_id`, `staff_id`, `target_date`, `primary_attendance_type_id`, `display_symbol`, `is_locked`（固定セル）, `source`（`solver`/`manual`/`event`/`leave`）, `note`, `lock_version`） |
| 25 | `assignment_segments` | `id` (UUID) | 1日の中の複数時間帯セグメント（`daily_assignment_id`, `attendance_type_id`, `event_id`, `start_minute`, `end_minute`, `break_minutes`, `counts_work_day`, `counts_work_time`, `counts_onsite`, `counts_am`, `counts_pm`, `counts_mid`, `is_locked`） |
| 26 | `solver_runs` | `id` (UUID) | 自動作成実行履歴（`schedule_month_id`, `base_version_id`, `result_version_id`, `status`: `optimal`/`feasible`/`infeasible`/`unknown`/`error`, `input_snapshot_json`, `diagnostics_json`, `diagnostics_conflicts_json`, `duration_ms`, `executed_by_user_id`） |

### 3-8. Excel出力・監査ログ（3テーブル）

| # | テーブル名 | 主キー | 主なカラム・役割 |
| :-: | --- | --- | --- |
| 27 | `export_profiles` | `id` (UUID) | Excel出力設定（名称，用紙サイズ `A3`/`A4`，向き `landscape`，印刷分割列数，延べ人数列表示有無，色設定上書きJSON，既定フラグ） |
| 28 | `export_history` | `id` (UUID) | 出力履歴（`schedule_version_id`, `export_profile_id`, `file_name`, `exported_by_user_id`, `exported_at`, `meta_json`） |
| 29 | `audit_logs` | `id` (UUID) | 変更・操作履歴（`organization_id`, `actor_user_id`, `action`, `entity_type`, `entity_id`, `before_json`, `after_json`, `ip_address`, `created_at`） |

---

## 4. Supabase RLS（行レベルセキュリティ）設計方針

本番のSupabase環境では，アプリケーションサーバー（BFF）の権限検証に加えて，`supabase/migrations/0002_rls_policies.sql` によりデータベース側でも以下を強制する。

1. すべてのテーブルで `ALTER TABLE ... ENABLE ROW LEVEL SECURITY;` を有効化。
2. `staff` ロールは `availability_requests` のうち自身の `staff_id` の行のみ `SELECT / INSERT / UPDATE` 可能。他スタッフの `reason` カラムは一切閲覧不可。
3. `staff` ロールは `schedule_versions.is_published = TRUE` の確定公開シフトのうち自身に紐づく `daily_assignments` のみ閲覧可能。
4. `admin` / `shift_manager` は `app_users` と `user_roles.permissions` に基づくサーバー側検証＋組織スコープ制約（`organization_id` 一致）を適用する。
