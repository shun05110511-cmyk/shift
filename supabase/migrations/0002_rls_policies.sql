-- ============================================================================
-- Supabase 本番環境向け Row Level Security (RLS) ポリシー定義
-- 注意: Supabaseへマイグレーション適用時（0001_initial_schema.sql の後）に実行してください。
-- ローカル PGlite モードでは Next.js サーバー側認証・RBAC でアクセス制御を行います。
-- ============================================================================

-- ヘルパー関数: 現在の認証ユーザーの app_users 行を取得
CREATE OR REPLACE FUNCTION public.current_app_user_id()
RETURNS UUID
LANGUAGE SQL
STABLE
SECURITY DEFINER
AS $$
  SELECT id FROM public.app_users WHERE auth_user_id = auth.uid() AND is_active = TRUE LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION public.current_user_org_id()
RETURNS UUID
LANGUAGE SQL
STABLE
SECURITY DEFINER
AS $$
  SELECT organization_id FROM public.app_users WHERE auth_user_id = auth.uid() AND is_active = TRUE LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION public.current_user_role_code()
RETURNS TEXT
LANGUAGE SQL
STABLE
SECURITY DEFINER
AS $$
  SELECT r.code
  FROM public.app_users u
  JOIN public.user_roles r ON r.id = u.role_id
  WHERE u.auth_user_id = auth.uid() AND u.is_active = TRUE
  LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION public.current_user_staff_id()
RETURNS UUID
LANGUAGE SQL
STABLE
SECURITY DEFINER
AS $$
  SELECT s.id
  FROM public.staff s
  JOIN public.app_users u ON u.id = s.user_id
  WHERE u.auth_user_id = auth.uid() AND u.is_active = TRUE
  LIMIT 1;
$$;

-- RLS 有効化（プライバシー保護が特に重要なテーブルを含む主要テーブル）
ALTER TABLE public.organizations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.worksites ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_roles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.app_users ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.staff ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.staff_employment_periods ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.staff_contract_rules ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.availability_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.request_decisions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.schedule_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.daily_assignments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.assignment_segments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.audit_logs ENABLE ROW LEVEL SECURITY;

-- 希望申請（availability_requests）: スタッフは本人分のみ閲覧・編集可（他者の希望理由を完全遮断）
DROP POLICY IF EXISTS availability_requests_self_or_manager_select ON public.availability_requests;
CREATE POLICY availability_requests_self_or_manager_select
ON public.availability_requests
FOR SELECT
USING (
  staff_id = public.current_user_staff_id()
  OR public.current_user_role_code() IN ('admin', 'shift_manager')
);

DROP POLICY IF EXISTS availability_requests_self_insert ON public.availability_requests;
CREATE POLICY availability_requests_self_insert
ON public.availability_requests
FOR INSERT
WITH CHECK (
  staff_id = public.current_user_staff_id()
  OR public.current_user_role_code() IN ('admin', 'shift_manager')
);

DROP POLICY IF EXISTS availability_requests_self_or_manager_update ON public.availability_requests;
CREATE POLICY availability_requests_self_or_manager_update
ON public.availability_requests
FOR UPDATE
USING (
  (staff_id = public.current_user_staff_id() AND status IN ('draft', 'submitted', 'returned'))
  OR public.current_user_role_code() IN ('admin', 'shift_manager')
);

-- スタッフ情報: スタッフは本人行のみ、管理者・シフト担当者は同組織のみ
DROP POLICY IF EXISTS staff_select_policy ON public.staff;
CREATE POLICY staff_select_policy
ON public.staff
FOR SELECT
USING (
  organization_id = public.current_user_org_id()
  AND (
    id = public.current_user_staff_id()
    OR public.current_user_role_code() IN ('admin', 'shift_manager')
  )
);

-- 日別割当: スタッフは公開済みバージョンの自分の割当のみ閲覧可
DROP POLICY IF EXISTS daily_assignments_select_policy ON public.daily_assignments;
CREATE POLICY daily_assignments_select_policy
ON public.daily_assignments
FOR SELECT
USING (
  public.current_user_role_code() IN ('admin', 'shift_manager')
  OR (
    staff_id = public.current_user_staff_id()
    AND EXISTS (
      SELECT 1 FROM public.schedule_versions sv
      WHERE sv.id = daily_assignments.schedule_version_id
        AND sv.is_published = TRUE
    )
  )
);
