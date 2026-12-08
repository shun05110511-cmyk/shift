import React from "react";
import { getStore } from "@/lib/db/store";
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

  const store = await getStore();
  const { staffRows, skillOptions } = await store.read((r) => {
    const userEmailById = new Map<string, string>();
    for (const u of r.all<{ id: string; email: string }>("app_users")) {
      userEmailById.set(u.id, u.email);
    }

    const allSkills = r.all<{
      id: string;
      organization_id: string;
      category: string;
      code: string;
      name: string;
      is_active?: boolean;
    }>("skills");
    const skillById = new Map(allSkills.map((sk) => [sk.id, sk]));

    const skillsByStaffId = new Map<string, { id: string; name: string; category: string }[]>();
    for (const ss of r.all<{ staff_id: string; skill_id: string }>("staff_skills")) {
      const sk = skillById.get(ss.skill_id);
      if (!sk) continue;
      const list = skillsByStaffId.get(ss.staff_id) ?? [];
      list.push({ id: sk.id, name: sk.name, category: sk.category });
      skillsByStaffId.set(ss.staff_id, list);
    }

    const staffList: StaffRow[] = r
      .filter<{
        id: string;
        organization_id: string;
        user_id?: string | null;
        staff_code: string;
        full_name: string;
        display_name: string;
        department?: string;
        job_title?: string;
        role_title?: string;
        hire_date: string;
        retire_date?: string | null;
        employment_status: "active" | "leave" | "retired";
        display_order?: number;
        notes?: string;
        lock_version?: number;
      }>("staff", (s) => s.organization_id === user.organizationId)
      .sort(
        (a, b) =>
          Number(a.display_order ?? 100) - Number(b.display_order ?? 100) ||
          String(a.staff_code).localeCompare(String(b.staff_code))
      )
      .map((s) => ({
        id: s.id,
        staff_code: s.staff_code,
        full_name: s.full_name,
        display_name: s.display_name,
        department: s.department ?? "",
        job_title: s.job_title ?? "",
        role_title: s.role_title ?? "",
        hire_date: String(s.hire_date),
        retire_date: s.retire_date ? String(s.retire_date) : null,
        employment_status: s.employment_status,
        display_order: Number(s.display_order ?? 100),
        notes: s.notes ?? "",
        lock_version: Number(s.lock_version ?? 1),
        user_email: s.user_id ? (userEmailById.get(s.user_id) ?? null) : null,
        skills: skillsByStaffId.get(s.id) ?? [],
      }));

    const activeSkills: SkillOption[] = allSkills
      .filter((sk) => sk.organization_id === user.organizationId && sk.is_active !== false)
      .sort(
        (a, b) =>
          String(a.category).localeCompare(String(b.category)) ||
          String(a.name).localeCompare(String(b.name))
      )
      .map((sk) => ({
        id: sk.id,
        category: sk.category,
        code: sk.code,
        name: sk.name,
      }));

    return { staffRows: staffList, skillOptions: activeSkills };
  });

  const canWrite = hasPermission(user.permissions, "staff:write");

  return (
    <AppShell
      user={user}
      pageTitle="スタッフ管理"
      pageSubtitle="追加・編集・休職・復職・退職・再雇用・表示順・在籍履歴管理"
    >
      <StaffDirectoryClient
        initialStaff={staffRows}
        skills={skillOptions}
        canWrite={canWrite}
      />
    </AppShell>
  );
}
