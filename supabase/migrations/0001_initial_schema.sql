-- ============================================================================
-- 月間シフト自動作成・管理アプリ 初期データベーススキーマ（全29テーブル）
-- 対応DBMS: PostgreSQL 15+ (Supabase PostgreSQL / ローカル PGlite 共通)
-- ============================================================================

-- 1. organizations: 組織情報
CREATE TABLE IF NOT EXISTS organizations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  code TEXT NOT NULL UNIQUE,
  timezone TEXT NOT NULL DEFAULT 'Asia/Tokyo',
  settings_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 2. worksites: 拠点情報
CREATE TABLE IF NOT EXISTS worksites (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  code TEXT NOT NULL,
  slot_interval_minutes INTEGER NOT NULL DEFAULT 30 CHECK (slot_interval_minutes IN (15, 30, 60)),
  settings_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (organization_id, code)
);

-- 3. user_roles: 権限ロール定義
CREATE TABLE IF NOT EXISTS user_roles (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  code TEXT NOT NULL, -- 'admin' | 'shift_manager' | 'staff' | カスタムロール
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  is_system_role BOOLEAN NOT NULL DEFAULT FALSE,
  permissions JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (organization_id, code)
);

-- 4. app_users: アプリ利用者アカウント
CREATE TABLE IF NOT EXISTS app_users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  role_id UUID NOT NULL REFERENCES user_roles(id),
  auth_user_id UUID UNIQUE, -- Supabase Auth連携用UUID
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT, -- ローカル認証モード用 (scrypt)
  display_name TEXT NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  last_login_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 5. staff: スタッフ情報（id / staff_code は不変）
CREATE TABLE IF NOT EXISTS staff (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  worksite_id UUID NOT NULL REFERENCES worksites(id) ON DELETE CASCADE,
  user_id UUID UNIQUE REFERENCES app_users(id) ON DELETE SET NULL,
  staff_code TEXT NOT NULL,
  full_name TEXT NOT NULL,
  display_name TEXT NOT NULL,
  department TEXT NOT NULL DEFAULT '',
  job_title TEXT NOT NULL DEFAULT '',
  role_title TEXT NOT NULL DEFAULT '',
  hire_date DATE NOT NULL,
  retire_date DATE,
  employment_status TEXT NOT NULL DEFAULT 'active' CHECK (employment_status IN ('active', 'leave', 'retired')),
  display_order INTEGER NOT NULL DEFAULT 100,
  notes TEXT NOT NULL DEFAULT '',
  lock_version INTEGER NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (organization_id, staff_code)
);

-- 6. staff_employment_periods: 在籍履歴（休職・復職・退職・再雇用・過去月表示の根拠）
CREATE TABLE IF NOT EXISTS staff_employment_periods (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  staff_id UUID NOT NULL REFERENCES staff(id) ON DELETE CASCADE,
  start_date DATE NOT NULL,
  end_date DATE,
  status TEXT NOT NULL CHECK (status IN ('active', 'leave', 'retired', 'rehired')),
  note TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (end_date IS NULL OR end_date >= start_date)
);

-- 7. staff_contract_rules: スタッフ個別勤務ルール（適用期間管理）
CREATE TABLE IF NOT EXISTS staff_contract_rules (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  staff_id UUID NOT NULL REFERENCES staff(id) ON DELETE CASCADE,
  effective_from DATE NOT NULL,
  effective_to DATE,
  workable_weekdays JSONB NOT NULL DEFAULT '[1,2,3,4,5,6]'::jsonb, -- 0=日..6=土
  workable_time_windows_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  fixed_holidays_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  standard_daily_minutes INTEGER NOT NULL DEFAULT 480,
  monthly_work_days_min INTEGER,
  monthly_work_days_target INTEGER,
  monthly_work_days_max INTEGER,
  monthly_holidays_min INTEGER,
  max_consecutive_work_days INTEGER,
  max_daily_minutes INTEGER,
  max_weekly_minutes INTEGER,
  allowed_attendance_type_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
  special_restrictions_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  notes TEXT NOT NULL DEFAULT '',
  lock_version INTEGER NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (effective_to IS NULL OR effective_to >= effective_from)
);

-- 8. skills: 資格・役割マスタ
CREATE TABLE IF NOT EXISTS skills (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  category TEXT NOT NULL CHECK (category IN ('qualification', 'role')),
  code TEXT NOT NULL,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (organization_id, code)
);

-- 9. staff_skills: スタッフの資格・役割紐付け
CREATE TABLE IF NOT EXISTS staff_skills (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  staff_id UUID NOT NULL REFERENCES staff(id) ON DELETE CASCADE,
  skill_id UUID NOT NULL REFERENCES skills(id) ON DELETE CASCADE,
  acquired_date DATE,
  expires_date DATE,
  note TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (staff_id, skill_id)
);

-- 10. attendance_types: 勤務区分（全項目管理画面で変更可能）
CREATE TABLE IF NOT EXISTS attendance_types (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  worksite_id UUID NOT NULL REFERENCES worksites(id) ON DELETE CASCADE,
  code TEXT NOT NULL,
  name TEXT NOT NULL,
  excel_symbol TEXT NOT NULL,
  bg_color TEXT NOT NULL DEFAULT '#FFFFFF',
  text_color TEXT NOT NULL DEFAULT '#111827',
  default_start_minute INTEGER CHECK (default_start_minute IS NULL OR (default_start_minute >= 0 AND default_start_minute <= 1440)),
  default_end_minute INTEGER CHECK (default_end_minute IS NULL OR (default_end_minute >= 0 AND default_end_minute <= 1440)),
  default_break_minutes INTEGER NOT NULL DEFAULT 0 CHECK (default_break_minutes >= 0),
  work_day_count_mode TEXT NOT NULL DEFAULT 'full' CHECK (work_day_count_mode IN ('full', 'half', 'none', 'custom')),
  work_day_count_value NUMERIC(4,2) NOT NULL DEFAULT 1.00,
  work_time_count_mode TEXT NOT NULL DEFAULT 'actual' CHECK (work_time_count_mode IN ('actual', 'standard', 'none')),
  counts_onsite BOOLEAN NOT NULL DEFAULT TRUE,
  counts_am BOOLEAN NOT NULL DEFAULT FALSE,
  counts_pm BOOLEAN NOT NULL DEFAULT FALSE,
  counts_mid BOOLEAN NOT NULL DEFAULT FALSE,
  is_leave_type BOOLEAN NOT NULL DEFAULT FALSE,
  display_priority INTEGER NOT NULL DEFAULT 100,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  metadata_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (worksite_id, code)
);

-- 11. shift_templates: 勤務テンプレート
CREATE TABLE IF NOT EXISTS shift_templates (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  worksite_id UUID NOT NULL REFERENCES worksites(id) ON DELETE CASCADE,
  code TEXT NOT NULL,
  name TEXT NOT NULL,
  primary_attendance_type_id UUID REFERENCES attendance_types(id) ON DELETE SET NULL,
  description TEXT NOT NULL DEFAULT '',
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (worksite_id, code)
);

-- 12. template_segments: 勤務テンプレート内の時間帯別明細
CREATE TABLE IF NOT EXISTS template_segments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  shift_template_id UUID NOT NULL REFERENCES shift_templates(id) ON DELETE CASCADE,
  attendance_type_id UUID NOT NULL REFERENCES attendance_types(id),
  start_minute INTEGER NOT NULL CHECK (start_minute >= 0 AND start_minute < 1440),
  end_minute INTEGER NOT NULL CHECK (end_minute > start_minute AND end_minute <= 1440),
  break_minutes INTEGER NOT NULL DEFAULT 0 CHECK (break_minutes >= 0),
  counts_onsite_override BOOLEAN,
  sort_order INTEGER NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 13. rule_sets: 共通・個別ルールセット
CREATE TABLE IF NOT EXISTS rule_sets (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  worksite_id UUID NOT NULL REFERENCES worksites(id) ON DELETE CASCADE,
  scope TEXT NOT NULL CHECK (scope IN ('common', 'staff')),
  staff_id UUID REFERENCES staff(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  lock_version INTEGER NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 14. rule_revisions: ルール変更履歴（過去シフト再現用スナップショット）
CREATE TABLE IF NOT EXISTS rule_revisions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  rule_set_id UUID NOT NULL REFERENCES rule_sets(id) ON DELETE CASCADE,
  revision_no INTEGER NOT NULL,
  effective_from DATE NOT NULL,
  effective_to DATE,
  hard_constraints_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  soft_weights_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  notes TEXT NOT NULL DEFAULT '',
  created_by_user_id UUID REFERENCES app_users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (rule_set_id, revision_no)
);

-- 15. staffing_requirements: 必要人数・必要資格者数（共通/曜日/時間帯/祝日/特定日）
CREATE TABLE IF NOT EXISTS staffing_requirements (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  worksite_id UUID NOT NULL REFERENCES worksites(id) ON DELETE CASCADE,
  scope TEXT NOT NULL CHECK (scope IN ('common', 'weekday', 'time_slot', 'holiday', 'specific_date')),
  day_of_week INTEGER CHECK (day_of_week IS NULL OR (day_of_week >= 0 AND day_of_week <= 6)),
  target_date DATE,
  band_code TEXT NOT NULL DEFAULT 'ALL' CHECK (band_code IN ('ALL', 'AM', 'MID', 'PM', 'CUSTOM')),
  start_minute INTEGER CHECK (start_minute IS NULL OR (start_minute >= 0 AND start_minute < 1440)),
  end_minute INTEGER CHECK (end_minute IS NULL OR (end_minute > 0 AND end_minute <= 1440)),
  min_headcount INTEGER NOT NULL DEFAULT 0 CHECK (min_headcount >= 0),
  recommended_headcount INTEGER NOT NULL DEFAULT 0 CHECK (recommended_headcount >= 0),
  required_skill_id UUID REFERENCES skills(id) ON DELETE SET NULL,
  required_skill_count INTEGER NOT NULL DEFAULT 0 CHECK (required_skill_count >= 0),
  is_hard BOOLEAN NOT NULL DEFAULT TRUE,
  effective_from DATE,
  effective_to DATE,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 16. calendar_exceptions: 祝日・臨時休業・特別営業日・特定日例外
CREATE TABLE IF NOT EXISTS calendar_exceptions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  worksite_id UUID NOT NULL REFERENCES worksites(id) ON DELETE CASCADE,
  target_date DATE NOT NULL,
  exception_type TEXT NOT NULL CHECK (
    exception_type IN ('holiday', 'closed', 'special_open', 'lecture_day', 'school_event', 'custom_staffing')
  ),
  name TEXT NOT NULL,
  is_closed BOOLEAN NOT NULL DEFAULT FALSE,
  override_config_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  notes TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (worksite_id, target_date, exception_type)
);

-- 17. request_windows: 希望受付期間設定
CREATE TABLE IF NOT EXISTS request_windows (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  worksite_id UUID NOT NULL REFERENCES worksites(id) ON DELETE CASCADE,
  target_year INTEGER NOT NULL CHECK (target_year >= 2020 AND target_year <= 2100),
  target_month INTEGER NOT NULL CHECK (target_month >= 1 AND target_month <= 12),
  title TEXT NOT NULL,
  open_at TIMESTAMPTZ NOT NULL,
  close_at TIMESTAMPTZ NOT NULL,
  target_staff_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
  max_day_off_requests INTEGER,
  allowed_request_types JSONB NOT NULL DEFAULT '[]'::jsonb,
  allow_post_deadline_change_request BOOLEAN NOT NULL DEFAULT TRUE,
  unsubmitted_policy TEXT NOT NULL DEFAULT 'warn_and_allow' CHECK (unsubmitted_policy IN ('warn_and_allow', 'block_generation')),
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'open', 'closed')),
  created_by_user_id UUID REFERENCES app_users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (worksite_id, target_year, target_month)
);

-- 18. availability_requests: スタッフ希望申請
CREATE TABLE IF NOT EXISTS availability_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  request_window_id UUID NOT NULL REFERENCES request_windows(id) ON DELETE CASCADE,
  staff_id UUID NOT NULL REFERENCES staff(id) ON DELETE CASCADE,
  target_date DATE NOT NULL,
  request_type TEXT NOT NULL CHECK (
    request_type IN (
      'day_off',
      'unavailable_all_day',
      'prefer_work',
      'prefer_am',
      'prefer_pm',
      'prefer_full',
      'unavailable_am',
      'unavailable_pm',
      'available_time_window_only',
      'paid_leave'
    )
  ),
  start_minute INTEGER CHECK (start_minute IS NULL OR (start_minute >= 0 AND start_minute < 1440)),
  end_minute INTEGER CHECK (end_minute IS NULL OR (end_minute > 0 AND end_minute <= 1440)),
  priority_mode TEXT NOT NULL DEFAULT 'soft_preferred' CHECK (priority_mode IN ('hard_mandatory', 'soft_preferred')),
  status TEXT NOT NULL DEFAULT 'draft' CHECK (
    status IN ('draft', 'submitted', 'approved', 'partially_approved', 'returned', 'rejected')
  ),
  reason TEXT NOT NULL DEFAULT '', -- 任意入力・他スタッフ閲覧不可
  is_post_deadline_change BOOLEAN NOT NULL DEFAULT FALSE,
  submitted_by_user_id UUID REFERENCES app_users(id) ON DELETE SET NULL,
  submitted_at TIMESTAMPTZ,
  lock_version INTEGER NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 19. request_decisions: 希望承認・差戻し・却下・修正履歴
CREATE TABLE IF NOT EXISTS request_decisions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  availability_request_id UUID NOT NULL REFERENCES availability_requests(id) ON DELETE CASCADE,
  action TEXT NOT NULL CHECK (action IN ('approve', 'partial_approve', 'return', 'reject', 'modify', 'proxy_create')),
  previous_status TEXT,
  new_status TEXT NOT NULL,
  decided_by_user_id UUID NOT NULL REFERENCES app_users(id),
  decision_note TEXT NOT NULL DEFAULT '',
  override_payload_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  decided_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 20. events: 講座・研修・学会・出勤扱い等の特別予定
CREATE TABLE IF NOT EXISTS events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  worksite_id UUID NOT NULL REFERENCES worksites(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  target_date DATE NOT NULL,
  start_minute INTEGER NOT NULL CHECK (start_minute >= 0 AND start_minute < 1440),
  end_minute INTEGER NOT NULL CHECK (end_minute > start_minute AND end_minute <= 1440),
  location TEXT NOT NULL DEFAULT '',
  attendance_type_id UUID NOT NULL REFERENCES attendance_types(id),
  counts_as_attendance BOOLEAN NOT NULL DEFAULT TRUE,
  counts_work_time BOOLEAN NOT NULL DEFAULT TRUE,
  counts_onsite BOOLEAN NOT NULL DEFAULT FALSE,
  is_fixed BOOLEAN NOT NULL DEFAULT TRUE,
  notes TEXT NOT NULL DEFAULT '',
  created_by_user_id UUID REFERENCES app_users(id) ON DELETE SET NULL,
  lock_version INTEGER NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 21. event_staff_assignments: 特別予定担当スタッフ（複数名対応）
CREATE TABLE IF NOT EXISTS event_staff_assignments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id UUID NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  staff_id UUID NOT NULL REFERENCES staff(id) ON DELETE CASCADE,
  role_note TEXT NOT NULL DEFAULT '',
  is_fixed BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (event_id, staff_id)
);

-- 22. schedule_months: 対象月管理
CREATE TABLE IF NOT EXISTS schedule_months (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  worksite_id UUID NOT NULL REFERENCES worksites(id) ON DELETE CASCADE,
  year INTEGER NOT NULL CHECK (year >= 2020 AND year <= 2100),
  month INTEGER NOT NULL CHECK (month >= 1 AND month <= 12),
  status TEXT NOT NULL DEFAULT 'preparing' CHECK (status IN ('preparing', 'drafting', 'review', 'finalized', 'published')),
  published_version_id UUID,
  inherited_from_month_id UUID REFERENCES schedule_months(id) ON DELETE SET NULL,
  notes TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (worksite_id, year, month)
);

-- 23. schedule_versions: シフトバージョン（第1案・修正版・確定版等）
CREATE TABLE IF NOT EXISTS schedule_versions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  schedule_month_id UUID NOT NULL REFERENCES schedule_months(id) ON DELETE CASCADE,
  version_no INTEGER NOT NULL,
  label TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'candidate', 'finalized', 'archived')),
  parent_version_id UUID REFERENCES schedule_versions(id) ON DELETE SET NULL,
  rule_revision_id UUID REFERENCES rule_revisions(id) ON DELETE SET NULL,
  attendance_types_snapshot JSONB NOT NULL DEFAULT '[]'::jsonb,
  summary_metrics_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  is_finalized BOOLEAN NOT NULL DEFAULT FALSE,
  is_published BOOLEAN NOT NULL DEFAULT FALSE,
  finalized_at TIMESTAMPTZ,
  finalized_by_user_id UUID REFERENCES app_users(id) ON DELETE SET NULL,
  created_by_user_id UUID REFERENCES app_users(id) ON DELETE SET NULL,
  lock_version INTEGER NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (schedule_month_id, version_no)
);

-- 24. daily_assignments: 日別割当
CREATE TABLE IF NOT EXISTS daily_assignments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  schedule_version_id UUID NOT NULL REFERENCES schedule_versions(id) ON DELETE CASCADE,
  staff_id UUID NOT NULL REFERENCES staff(id),
  target_date DATE NOT NULL,
  primary_attendance_type_id UUID REFERENCES attendance_types(id),
  display_symbol TEXT NOT NULL DEFAULT '',
  is_locked BOOLEAN NOT NULL DEFAULT FALSE,
  source TEXT NOT NULL DEFAULT 'manual' CHECK (source IN ('solver', 'manual', 'event', 'leave')),
  note TEXT NOT NULL DEFAULT '',
  lock_version INTEGER NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (schedule_version_id, staff_id, target_date)
);

-- 25. assignment_segments: 時間帯別割当（1日複数セグメント併用・重複禁止）
CREATE TABLE IF NOT EXISTS assignment_segments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  daily_assignment_id UUID NOT NULL REFERENCES daily_assignments(id) ON DELETE CASCADE,
  attendance_type_id UUID NOT NULL REFERENCES attendance_types(id),
  event_id UUID REFERENCES events(id) ON DELETE SET NULL,
  start_minute INTEGER NOT NULL CHECK (start_minute >= 0 AND start_minute < 1440),
  end_minute INTEGER NOT NULL CHECK (end_minute > start_minute AND end_minute <= 1440),
  break_minutes INTEGER NOT NULL DEFAULT 0 CHECK (break_minutes >= 0),
  counts_work_day BOOLEAN NOT NULL DEFAULT TRUE,
  counts_work_time BOOLEAN NOT NULL DEFAULT TRUE,
  counts_onsite BOOLEAN NOT NULL DEFAULT TRUE,
  counts_am BOOLEAN NOT NULL DEFAULT FALSE,
  counts_pm BOOLEAN NOT NULL DEFAULT FALSE,
  counts_mid BOOLEAN NOT NULL DEFAULT FALSE,
  is_locked BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 26. solver_runs: 自動作成実行履歴
CREATE TABLE IF NOT EXISTS solver_runs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  schedule_month_id UUID NOT NULL REFERENCES schedule_months(id) ON DELETE CASCADE,
  base_version_id UUID REFERENCES schedule_versions(id) ON DELETE SET NULL,
  result_version_id UUID REFERENCES schedule_versions(id) ON DELETE SET NULL,
  status TEXT NOT NULL CHECK (status IN ('optimal', 'feasible', 'infeasible', 'unknown', 'error')),
  input_snapshot_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  diagnostics_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  conflicts_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  duration_ms INTEGER,
  executed_by_user_id UUID REFERENCES app_users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 27. export_profiles: Excel出力設定プロファイル
CREATE TABLE IF NOT EXISTS export_profiles (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  worksite_id UUID NOT NULL REFERENCES worksites(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  paper_size TEXT NOT NULL DEFAULT 'A3' CHECK (paper_size IN ('A3', 'A4')),
  orientation TEXT NOT NULL DEFAULT 'landscape' CHECK (orientation IN ('landscape', 'portrait')),
  max_staff_per_page INTEGER NOT NULL DEFAULT 14 CHECK (max_staff_per_page >= 4 AND max_staff_per_page <= 40),
  include_gross_headcount_col BOOLEAN NOT NULL DEFAULT FALSE,
  style_overrides_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  is_default BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 28. export_history: Excel出力履歴
CREATE TABLE IF NOT EXISTS export_history (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  schedule_version_id UUID NOT NULL REFERENCES schedule_versions(id) ON DELETE CASCADE,
  export_profile_id UUID REFERENCES export_profiles(id) ON DELETE SET NULL,
  file_name TEXT NOT NULL,
  exported_by_user_id UUID REFERENCES app_users(id) ON DELETE SET NULL,
  meta_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  exported_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 29. audit_logs: 変更・操作履歴
CREATE TABLE IF NOT EXISTS audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  actor_user_id UUID REFERENCES app_users(id) ON DELETE SET NULL,
  action TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id TEXT,
  summary TEXT NOT NULL DEFAULT '',
  before_json JSONB,
  after_json JSONB,
  ip_address TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 主要インデックス
CREATE INDEX IF NOT EXISTS idx_staff_worksite_order ON staff(worksite_id, display_order);
CREATE INDEX IF NOT EXISTS idx_staff_emp_periods_staff ON staff_employment_periods(staff_id, start_date);
CREATE INDEX IF NOT EXISTS idx_staff_contract_rules_staff ON staff_contract_rules(staff_id, effective_from);
CREATE INDEX IF NOT EXISTS idx_attendance_types_worksite ON attendance_types(worksite_id, display_priority);
CREATE INDEX IF NOT EXISTS idx_availability_requests_window_staff ON availability_requests(request_window_id, staff_id, target_date);
CREATE INDEX IF NOT EXISTS idx_events_worksite_date ON events(worksite_id, target_date);
CREATE INDEX IF NOT EXISTS idx_daily_assignments_version_date ON daily_assignments(schedule_version_id, target_date);
CREATE INDEX IF NOT EXISTS idx_assignment_segments_daily ON assignment_segments(daily_assignment_id, start_minute);
CREATE INDEX IF NOT EXISTS idx_audit_logs_org_created ON audit_logs(organization_id, created_at DESC);
