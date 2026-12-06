import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getDb } from "@/lib/db/client";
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

export async function GET(
  _req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const user = await requirePermission("staff:read");
    const { id } = await context.params;
    const db = await getDb();

    const staffRes = await db.query(
      `SELECT
         s.id, s.staff_code, s.full_name, s.display_name, s.department,
         s.job_title, s.role_title, s.hire_date::text AS hire_date,
         s.retire_date::text AS retire_date, s.employment_status,
         s.display_order, s.notes, s.lock_version,
         COALESCE(
           (SELECT json_agg(json_build_object('id', sk.id, 'name', sk.name, 'category', sk.category))
            FROM staff_skills ss JOIN skills sk ON sk.id = ss.skill_id
            WHERE ss.staff_id = s.id),
           '[]'::json
         ) AS skills
       FROM staff s
       WHERE s.id = $1 AND s.organization_id = $2
       LIMIT 1`,
      [id, user.organizationId]
    );
    if (staffRes.rows.length === 0) {
      return NextResponse.json({ error: "対象スタッフが見つかりません。" }, { status: 404 });
    }

    const periodsRes = await db.query(
      `SELECT id, start_date::text AS start_date, end_date::text AS end_date, status, note, created_at::text AS created_at
       FROM staff_employment_periods
       WHERE staff_id = $1
       ORDER BY start_date DESC, created_at DESC`,
      [id]
    );

    const contractRes = await db.query(
      `SELECT id, effective_from::text AS effective_from, effective_to::text AS effective_to,
              workable_weekdays, fixed_holidays_json, standard_daily_minutes,
              monthly_work_days_min, monthly_work_days_target, monthly_work_days_max,
              monthly_holidays_min, max_consecutive_work_days, max_daily_minutes, max_weekly_minutes, notes
       FROM staff_contract_rules
       WHERE staff_id = $1
       ORDER BY effective_from DESC`,
      [id]
    );

    return NextResponse.json({
      staff: staffRes.rows[0],
      employmentPeriods: periodsRes.rows,
      contractRules: contractRes.rows,
    });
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
    const db = await getDb();

    const existingRes = await db.query<{
      id: string;
      staff_code: string;
      full_name: string;
      display_name: string;
      lock_version: number;
    }>(
      `SELECT id, staff_code, full_name, display_name, lock_version
       FROM staff
       WHERE id = $1 AND organization_id = $2
       LIMIT 1`,
      [id, user.organizationId]
    );
    const existing = existingRes.rows[0];
    if (!existing) {
      return NextResponse.json({ error: "対象スタッフが見つかりません。" }, { status: 404 });
    }

    if (existing.lock_version !== parsed.lockVersion) {
      return NextResponse.json(
        {
          error:
            "他のユーザーが先にこのスタッフ情報を更新しました。画面を再読み込みして最新内容を確認してください。",
          code: "OPTIMISTIC_LOCK_CONFLICT",
        },
        { status: 409 }
      );
    }

    const updated = await db.query<{ lock_version: number }>(
      `UPDATE staff
       SET full_name = $1,
           display_name = $2,
           department = $3,
           job_title = $4,
           role_title = $5,
           hire_date = $6,
           display_order = $7,
           notes = $8,
           lock_version = lock_version + 1,
           updated_at = NOW()
       WHERE id = $9 AND organization_id = $10 AND lock_version = $11
       RETURNING lock_version`,
      [
        parsed.fullName,
        parsed.displayName,
        parsed.department,
        parsed.jobTitle,
        parsed.roleTitle,
        parsed.hireDate,
        parsed.displayOrder,
        parsed.notes,
        id,
        user.organizationId,
        parsed.lockVersion,
      ]
    );

    if (updated.rows.length === 0) {
      return NextResponse.json(
        { error: "同時編集が競合しました。再読み込みして再度お試しください。" },
        { status: 409 }
      );
    }

    // 資格・役割を更新
    await db.query(`DELETE FROM staff_skills WHERE staff_id = $1`, [id]);
    for (const skillId of parsed.skillIds) {
      await db.query(
        `INSERT INTO staff_skills (staff_id, skill_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`,
        [id, skillId]
      );
    }

    await writeAuditLog({
      organizationId: user.organizationId,
      actorUserId: user.id,
      action: "staff.update",
      entityType: "staff",
      entityId: id,
      summary: `スタッフ「${parsed.fullName}（${existing.staff_code}）」の基本情報を更新しました`,
      before: existing,
      after: parsed,
    });

    return NextResponse.json({
      id,
      lockVersion: updated.rows[0].lock_version,
    });
  } catch (err) {
    return handleApiError(err);
  }
}
