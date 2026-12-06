import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getDb } from "@/lib/db/client";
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

export async function GET(req: NextRequest) {
  try {
    const user = await requireSessionUser();
    const db = await getDb();
    const canReadAll = hasPermission(user.permissions, "staff:read");
    const statusFilter = req.nextUrl.searchParams.get("status");

    // スタッフ権限（staff:read 未付与）は本人情報のみ返却し他スタッフの情報を遮断
    if (!canReadAll) {
      if (!user.staffId) {
        return NextResponse.json({ staff: [], scope: "self" });
      }
      const selfRes = await db.query(
        `SELECT
           s.id, s.staff_code, s.full_name, s.display_name, s.department,
           s.job_title, s.role_title, s.hire_date::text AS hire_date,
           s.retire_date::text AS retire_date, s.employment_status, s.display_order,
           COALESCE(
             (SELECT json_agg(json_build_object('id', sk.id, 'name', sk.name, 'category', sk.category))
              FROM staff_skills ss JOIN skills sk ON sk.id = ss.skill_id
              WHERE ss.staff_id = s.id),
             '[]'::json
           ) AS skills
         FROM staff s
         WHERE s.id = $1 AND s.organization_id = $2`,
        [user.staffId, user.organizationId]
      );
      return NextResponse.json({ staff: selfRes.rows, scope: "self" });
    }

    const params: unknown[] = [user.organizationId];
    let statusClause = "";
    if (statusFilter && ["active", "leave", "retired"].includes(statusFilter)) {
      params.push(statusFilter);
      statusClause = `AND s.employment_status = $${params.length}`;
    }

    const res = await db.query(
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
       WHERE s.organization_id = $1 ${statusClause}
       ORDER BY s.display_order ASC, s.staff_code ASC`,
      params
    );

    const skillsRes = await db.query(
      `SELECT id, category, code, name FROM skills WHERE organization_id = $1 AND is_active = TRUE ORDER BY category, name`,
      [user.organizationId]
    );

    return NextResponse.json({
      staff: res.rows,
      skills: skillsRes.rows,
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

    const db = await getDb();
    let worksiteId = user.worksiteId;
    if (!worksiteId) {
      const wsRes = await db.query<{ id: string }>(
        `SELECT id FROM worksites WHERE organization_id = $1 ORDER BY created_at ASC LIMIT 1`,
        [user.organizationId]
      );
      worksiteId = wsRes.rows[0]?.id ?? null;
    }
    if (!worksiteId) {
      return NextResponse.json(
        { error: "拠点情報が設定されていません。" },
        { status: 400 }
      );
    }

    const dup = await db.query<{ id: string }>(
      `SELECT id FROM staff WHERE organization_id = $1 AND staff_code = $2 LIMIT 1`,
      [user.organizationId, parsed.staffCode]
    );
    if (dup.rows.length > 0) {
      return NextResponse.json(
        { error: `スタッフID「${parsed.staffCode}」は既に登録されています。` },
        { status: 409 }
      );
    }

    const inserted = await db.query<{ id: string; staff_code: string; full_name: string }>(
      `INSERT INTO staff (
         organization_id, worksite_id, staff_code, full_name, display_name,
         department, job_title, role_title, hire_date, employment_status,
         display_order, notes
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,'active',$10,$11)
       RETURNING id, staff_code, full_name`,
      [
        user.organizationId,
        worksiteId,
        parsed.staffCode,
        parsed.fullName,
        parsed.displayName,
        parsed.department,
        parsed.jobTitle,
        parsed.roleTitle,
        parsed.hireDate,
        parsed.displayOrder,
        parsed.notes,
      ]
    );
    const staffId = inserted.rows[0].id;

    // 在籍履歴を自動作成
    await db.query(
      `INSERT INTO staff_employment_periods (staff_id, start_date, status, note)
       VALUES ($1, $2, 'active', '新規登録')`,
      [staffId, parsed.hireDate]
    );

    // 初期個別契約条件を作成（管理画面で後から変更可能）
    await db.query(
      `INSERT INTO staff_contract_rules (staff_id, effective_from, notes)
       VALUES ($1, $2, '新規登録時の初期条件')`,
      [staffId, parsed.hireDate]
    );

    for (const skillId of parsed.skillIds) {
      await db.query(
        `INSERT INTO staff_skills (staff_id, skill_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`,
        [staffId, skillId]
      );
    }

    await writeAuditLog({
      organizationId: user.organizationId,
      actorUserId: user.id,
      action: "staff.create",
      entityType: "staff",
      entityId: staffId,
      summary: `スタッフ「${parsed.fullName}（${parsed.staffCode}）」を新規登録しました`,
      after: parsed,
    });

    return NextResponse.json({ id: staffId, staff: inserted.rows[0] }, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}
