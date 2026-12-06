import React from "react";
import { getDb } from "@/lib/db/client";
import {
  checkPagePermission,
  renderAccessDenied,
  requirePageUser,
} from "@/lib/auth/page-guard";
import { hasPermission } from "@/lib/auth/permissions";
import { AppShell } from "@/components/AppShell";
import {
  StaffDirectoryClient,
  type SkillOption,
  type StaffRow,
} from "@/components/StaffDirectoryClient";

export const dynamic = "force-dynamic";

export default async function StaffPage() {
  const user = await requirePageUser();
  if (!checkPagePermission(user, "staff:read")) {
    return renderAccessDenied(user, "スタッフ管理", "staff:read");
  }

  const db = await getDb();
  const [staffRes, skillsRes] = await Promise.all([
    db.query<StaffRow>(
      `SELECT
         s.id,
         s.staff_code,
         s.full_name,
         s.display_name,
         s.department,
         s.job_title,
         s.role_title,
         s.hire_date::text AS hire_date,
         s.retire_date::text AS retire_date,
         s.employment_status,
         s.display_order,
         s.notes,
         s.lock_version,
         u.email AS user_email,
         COALESCE(
           (SELECT json_agg(json_build_object('id', sk.id, 'name', sk.name, 'category', sk.category))
            FROM staff_skills ss JOIN skills sk ON sk.id = ss.skill_id
            WHERE ss.staff_id = s.id),
           '[]'::json
         ) AS skills
       FROM staff s
       LEFT JOIN app_users u ON u.id = s.user_id
       WHERE s.organization_id = $1
       ORDER BY s.display_order ASC, s.staff_code ASC`,
      [user.organizationId]
    ),
    db.query<SkillOption>(
      `SELECT id, category, code, name
       FROM skills
       WHERE organization_id = $1 AND is_active = TRUE
       ORDER BY category, name`,
      [user.organizationId]
    ),
  ]);

  const canWrite = hasPermission(user.permissions, "staff:write");

  return (
    <AppShell
      user={user}
      pageTitle="スタッフ管理"
      pageSubtitle="追加・編集・休職・復職・退職・再雇用・表示順・在籍履歴管理"
    >
      <StaffDirectoryClient
        initialStaff={staffRes.rows}
        skills={skillsRes.rows}
        canWrite={canWrite}
      />
    </AppShell>
  );
}
