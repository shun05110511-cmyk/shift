import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getStore } from "@/lib/db/store";
import { requirePermission } from "@/lib/auth/session";
import { writeAuditLog } from "@/lib/audit/logger";
import { handleApiError } from "@/lib/api/error";

export const dynamic = "force-dynamic";

const updateStaffSchema = z.object({
  fullName: z.string().trim().min(1, "氏名を入力してください。").max(100),
  displayName: z.string().trim().min(1, "シフト表表示名を入力してください。").max(30),
  department: z.string().trim().max(80).default(""),
  jobTitle: z.string().trim().max(80).default(""),
  roleTitle: z.string().trim().max(80).default(""),
  hireDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "入職日は YYYY-MM-DD 形式で入力してください。"),
  displayOrder: z.number().int().min(1).max(9999),
  notes: z.string().trim().max(1000).default(""),
  skillIds: z.array(z.string().uuid()).default([]),
  lockVersion: z.number().int().min(1),
});

interface StaffDoc {
  id: string;
  organization_id: string;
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

export async function GET(
  _req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const user = await requirePermission("staff:read");
    const { id } = await context.params;
    const store = await getStore();

    const data = await store.read((r) => {
      const s = r.byId<StaffDoc>("staff", id);
      if (!s || s.organization_id !== user.organizationId) {
        return null;
      }

      const skillById = new Map(
        r
          .all<{ id: string; name: string; category: string }>("skills")
          .map((sk) => [sk.id, sk])
      );
      const skills = r
        .filter<{ staff_id: string; skill_id: string }>("staff_skills", (ss) => ss.staff_id === s.id)
        .flatMap((ss) => {
          const sk = skillById.get(ss.skill_id);
          return sk ? [{ id: sk.id, name: sk.name, category: sk.category }] : [];
        });

      const staff = {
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
        skills,
      };

      const employmentPeriods = r
        .filter<{
          id: string;
          staff_id: string;
          start_date: string;
          end_date?: string | null;
          status: string;
          note?: string;
          created_at?: string;
        }>("staff_employment_periods", (p) => p.staff_id === id)
        .sort(
          (a, b) =>
            String(b.start_date).localeCompare(String(a.start_date)) ||
            String(b.created_at ?? "").localeCompare(String(a.created_at ?? ""))
        )
        .map((p) => ({
          id: p.id,
          start_date: String(p.start_date),
          end_date: p.end_date ? String(p.end_date) : null,
          status: p.status,
          note: p.note ?? "",
          created_at: String(p.created_at ?? ""),
        }));

      const contractRules = r
        .filter<{
          id: string;
          staff_id: string;
          effective_from: string;
          effective_to?: string | null;
          workable_weekdays?: number[];
          fixed_holidays_json?: number[];
          standard_daily_minutes?: number;
          monthly_work_days_min?: number | null;
          monthly_work_days_target?: number | null;
          monthly_work_days_max?: number | null;
          monthly_holidays_min?: number | null;
          max_consecutive_work_days?: number | null;
          max_daily_minutes?: number | null;
          max_weekly_minutes?: number | null;
          notes?: string;
        }>("staff_contract_rules", (c) => c.staff_id === id)
        .sort((a, b) => String(b.effective_from).localeCompare(String(a.effective_from)))
        .map((c) => ({
          id: c.id,
          effective_from: String(c.effective_from),
          effective_to: c.effective_to ? String(c.effective_to) : null,
          workable_weekdays: c.workable_weekdays ?? [1, 2, 3, 4, 5, 6],
          fixed_holidays_json: c.fixed_holidays_json ?? [],
          standard_daily_minutes: Number(c.standard_daily_minutes ?? 480),
          monthly_work_days_min: c.monthly_work_days_min ?? null,
          monthly_work_days_target: c.monthly_work_days_target ?? null,
          monthly_work_days_max: c.monthly_work_days_max ?? null,
          monthly_holidays_min: c.monthly_holidays_min ?? null,
          max_consecutive_work_days: c.max_consecutive_work_days ?? null,
          max_daily_minutes: c.max_daily_minutes ?? null,
          max_weekly_minutes: c.max_weekly_minutes ?? null,
          notes: c.notes ?? "",
        }));

      return { staff, employmentPeriods, contractRules };
    });

    if (!data) {
      return NextResponse.json({ error: "対象スタッフが見つかりません。" }, { status: 404 });
    }

    return NextResponse.json(data);
  } catch (err) {
    return handleApiError(err);
  }
}

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const user = await requirePermission("staff:write");
    const { id } = await context.params;
    const parsed = updateStaffSchema.parse(await req.json());
    const store = await getStore();

    const outcome = await store.mutate((tx) => {
      const existing = tx.byId<StaffDoc>("staff", id);
      if (!existing || existing.organization_id !== user.organizationId) {
        return { kind: "not_found" as const };
      }

      const currentLock = Number(existing.lock_version ?? 1);
      if (currentLock !== parsed.lockVersion) {
        return { kind: "conflict" as const };
      }

      const updated = tx.update<StaffDoc>(
        "staff",
        id,
        {
          full_name: parsed.fullName,
          display_name: parsed.displayName,
          department: parsed.department,
          job_title: parsed.jobTitle,
          role_title: parsed.roleTitle,
          hire_date: parsed.hireDate,
          display_order: parsed.displayOrder,
          notes: parsed.notes,
        },
        parsed.lockVersion
      );

      if (!updated) {
        return { kind: "race_conflict" as const };
      }

      // 資格・役割を更新
      tx.deleteWhere<{ staff_id: string }>("staff_skills", (ss) => ss.staff_id === id);
      for (const skillId of Array.from(new Set(parsed.skillIds))) {
        tx.insert("staff_skills", {
          staff_id: id,
          skill_id: skillId,
          acquired_date: null,
          expires_date: null,
          note: "",
        });
      }

      return {
        kind: "ok" as const,
        before: {
          id: existing.id,
          staff_code: existing.staff_code,
          full_name: existing.full_name,
          display_name: existing.display_name,
          lock_version: currentLock,
        },
        lockVersion: Number(updated.lock_version ?? currentLock + 1),
      };
    });

    if (outcome.kind === "not_found") {
      return NextResponse.json({ error: "対象スタッフが見つかりません。" }, { status: 404 });
    }

    if (outcome.kind === "conflict") {
      return NextResponse.json(
        {
          error:
            "他のユーザーが先にこのスタッフ情報を更新しました。画面を再読み込みして最新内容を確認してください。",
          code: "OPTIMISTIC_LOCK_CONFLICT",
        },
        { status: 409 }
      );
    }

    if (outcome.kind === "race_conflict") {
      return NextResponse.json(
        { error: "同時編集が競合しました。再読み込みして再度お試しください。" },
        { status: 409 }
      );
    }

    await writeAuditLog({
      organizationId: user.organizationId,
      actorUserId: user.id,
      action: "staff.update",
      entityType: "staff",
      entityId: id,
      summary: `スタッフ「${parsed.fullName}（${outcome.before.staff_code}）」の基本情報を更新しました`,
      before: outcome.before,
      after: parsed,
    });

    return NextResponse.json({
      id,
      lockVersion: outcome.lockVersion,
    });
  } catch (err) {
    return handleApiError(err);
  }
}
