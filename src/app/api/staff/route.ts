import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getStore } from "@/lib/db/store";
import { requirePermission, requireSessionUser } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { writeAuditLog } from "@/lib/audit/logger";
import { handleApiError } from "@/lib/api/error";

export const dynamic = "force-dynamic";

const createStaffSchema = z.object({
  staffCode: z
    .string()
    .trim()
    .min(2, "スタッフIDは2文字以上で入力してください。")
    .max(32, "スタッフIDは32文字以内で入力してください。"),
  fullName: z.string().trim().min(1, "氏名を入力してください。").max(100),
  displayName: z
    .string()
    .trim()
    .min(1, "シフト表表示名を入力してください。")
    .max(30),
  department: z.string().trim().max(80).optional().default(""),
  jobTitle: z.string().trim().max(80).optional().default(""),
  roleTitle: z.string().trim().max(80).optional().default(""),
  hireDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "入職日は YYYY-MM-DD 形式で入力してください。"),
  displayOrder: z.number().int().min(1).max(9999).optional().default(100),
  notes: z.string().trim().max(500).optional().default(""),
  skillIds: z.array(z.string().uuid()).optional().default([]),
});

interface StaffDoc {
  id: string;
  organization_id: string;
  worksite_id: string;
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
}

interface SkillDoc {
  id: string;
  organization_id: string;
  category: string;
  code: string;
  name: string;
  is_active?: boolean;
}

export async function GET(req: NextRequest) {
  try {
    const user = await requireSessionUser();
    const store = await getStore();
    const canReadAll = hasPermission(user.permissions, "staff:read");
    const statusFilter = req.nextUrl.searchParams.get("status");

    // スタッフ権限（staff:read 未付与）は本人情報のみ返却し他スタッフの情報を遮断
    if (!canReadAll) {
      if (!user.staffId) {
        return NextResponse.json({ staff: [], scope: "self" });
      }
      const selfStaff = await store.read((r) => {
        const s = r.byId<StaffDoc>("staff", user.staffId!);
        if (!s || s.organization_id !== user.organizationId) return [];

        const skillById = new Map(r.all<SkillDoc>("skills").map((sk) => [sk.id, sk]));
        const skills = r
          .filter<{ staff_id: string; skill_id: string }>("staff_skills", (ss) => ss.staff_id === s.id)
          .flatMap((ss) => {
            const sk = skillById.get(ss.skill_id);
            return sk ? [{ id: sk.id, name: sk.name, category: sk.category }] : [];
          });

        return [
          {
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
            skills,
          },
        ];
      });
      return NextResponse.json({ staff: selfStaff, scope: "self" });
    }

    const { staff, skills } = await store.read((r) => {
      const validStatus =
        statusFilter && ["active", "leave", "retired"].includes(statusFilter) ? statusFilter : null;

      const userEmailById = new Map<string, string>();
      for (const u of r.all<{ id: string; email: string }>("app_users")) {
        userEmailById.set(u.id, u.email);
      }

      const skillById = new Map(r.all<SkillDoc>("skills").map((sk) => [sk.id, sk]));
      const skillsByStaffId = new Map<string, { id: string; name: string; category: string }[]>();
      for (const ss of r.all<{ staff_id: string; skill_id: string }>("staff_skills")) {
        const sk = skillById.get(ss.skill_id);
        if (!sk) continue;
        const list = skillsByStaffId.get(ss.staff_id) ?? [];
        list.push({ id: sk.id, name: sk.name, category: sk.category });
        skillsByStaffId.set(ss.staff_id, list);
      }

      const staffRows = r
        .filter<StaffDoc>(
          "staff",
          (s) =>
            s.organization_id === user.organizationId &&
            (!validStatus || s.employment_status === validStatus)
        )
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

      const activeSkills = r
        .filter<SkillDoc>(
          "skills",
          (sk) => sk.organization_id === user.organizationId && sk.is_active !== false
        )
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

      return { staff: staffRows, skills: activeSkills };
    });

    return NextResponse.json({
      staff,
      skills,
      scope: "organization",
    });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    const user = await requirePermission("staff:write");
    const body = await req.json();
    const parsed = createStaffSchema.parse(body);

    const store = await getStore();
    const outcome = await store.mutate((tx) => {
      let worksiteId = user.worksiteId;
      if (!worksiteId) {
        const ws = tx
          .filter<{ id: string; organization_id: string; created_at?: string }>(
            "worksites",
            (w) => w.organization_id === user.organizationId
          )
          .sort((a, b) => String(a.created_at ?? "").localeCompare(String(b.created_at ?? "")))[0];
        worksiteId = ws?.id ?? null;
      }
      if (!worksiteId) {
        return { kind: "error" as const, status: 400, error: "拠点情報が設定されていません。" };
      }

      const dup = tx.find<StaffDoc>(
        "staff",
        (s) => s.organization_id === user.organizationId && s.staff_code === parsed.staffCode
      );
      if (dup) {
        return {
          kind: "error" as const,
          status: 409,
          error: `スタッフID「${parsed.staffCode}」は既に登録されています。`,
        };
      }

      const inserted = tx.insert("staff", {
        organization_id: user.organizationId,
        worksite_id: worksiteId,
        user_id: null,
        staff_code: parsed.staffCode,
        full_name: parsed.fullName,
        display_name: parsed.displayName,
        department: parsed.department,
        job_title: parsed.jobTitle,
        role_title: parsed.roleTitle,
        hire_date: parsed.hireDate,
        retire_date: null,
        employment_status: "active",
        display_order: parsed.displayOrder,
        notes: parsed.notes,
        lock_version: 1,
      });
      const staffId = inserted.id;

      // 在籍履歴を自動作成
      tx.insert("staff_employment_periods", {
        staff_id: staffId,
        start_date: parsed.hireDate,
        end_date: null,
        status: "active",
        note: "新規登録",
      });

      // 初期個別契約条件を作成（管理画面で後から変更可能）
      tx.insert("staff_contract_rules", {
        staff_id: staffId,
        effective_from: parsed.hireDate,
        effective_to: null,
        workable_weekdays: [1, 2, 3, 4, 5, 6],
        workable_time_windows_json: {},
        fixed_holidays_json: [],
        standard_daily_minutes: 480,
        monthly_work_days_min: null,
        monthly_work_days_target: null,
        monthly_work_days_max: null,
        monthly_holidays_min: null,
        max_consecutive_work_days: null,
        max_daily_minutes: null,
        max_weekly_minutes: null,
        allowed_attendance_type_ids: [],
        special_restrictions_json: {},
        notes: "新規登録時の初期条件",
        lock_version: 1,
      });

      for (const skillId of Array.from(new Set(parsed.skillIds))) {
        tx.insert("staff_skills", {
          staff_id: staffId,
          skill_id: skillId,
          acquired_date: null,
          expires_date: null,
          note: "",
        });
      }

      return {
        kind: "ok" as const,
        staff: {
          id: staffId,
          staff_code: inserted.staff_code,
          full_name: inserted.full_name,
        },
      };
    });

    if (outcome.kind === "error") {
      return NextResponse.json({ error: outcome.error }, { status: outcome.status });
    }

    await writeAuditLog({
      organizationId: user.organizationId,
      actorUserId: user.id,
      action: "staff.create",
      entityType: "staff",
      entityId: outcome.staff.id,
      summary: `スタッフ「${parsed.fullName}（${parsed.staffCode}）」を新規登録しました`,
      after: parsed,
    });

    return NextResponse.json({ id: outcome.staff.id, staff: outcome.staff }, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}
