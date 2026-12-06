import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getDb } from "@/lib/db/client";
import { requirePermission } from "@/lib/auth/session";
import { writeAuditLog } from "@/lib/audit/logger";
import { handleApiError } from "@/lib/api/error";

export const dynamic = "force-dynamic";

const statusActionSchema = z.object({
  action: z.enum(["leave", "return_to_work", "retire", "rehire"]),
  effectiveDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "適用日は YYYY-MM-DD 形式で入力してください。"),
  note: z.string().trim().max(300).optional().default(""),
});

function prevDay(dateStr: string): string {
  const [y, m, d] = dateStr.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  dt.setUTCDate(dt.getUTCDate() - 1);
  return dt.toISOString().slice(0, 10);
}

const ACTION_LABEL: Record<z.infer<typeof statusActionSchema>["action"], string> = {
  leave: "休職処理",
  return_to_work: "復職処理",
  retire: "退職処理",
  rehire: "再雇用処理",
};

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const user = await requirePermission("staff:write");
    const { id } = await context.params;
    const parsed = statusActionSchema.parse(await req.json());
    const db = await getDb();

    const staffRes = await db.query<{
      id: string;
      staff_code: string;
      full_name: string;
      employment_status: "active" | "leave" | "retired";
      hire_date: string;
      retire_date: string | null;
    }>(
      `SELECT id, staff_code, full_name, employment_status,
              hire_date::text AS hire_date, retire_date::text AS retire_date
       FROM staff
       WHERE id = $1 AND organization_id = $2
       LIMIT 1`,
      [id, user.organizationId]
    );
    const staff = staffRes.rows[0];
    if (!staff) {
      return NextResponse.json({ error: "対象スタッフが見つかりません。" }, { status: 404 });
    }

    // 状態遷移バリデーション
    if (parsed.action === "leave" && staff.employment_status !== "active") {
      return NextResponse.json(
        { error: "休職処理は「在籍中」のスタッフにのみ実行できます。" },
        { status: 400 }
      );
    }
    if (parsed.action === "return_to_work" && staff.employment_status !== "leave") {
      return NextResponse.json(
        { error: "復職処理は「休職中」のスタッフにのみ実行できます。" },
        { status: 400 }
      );
    }
    if (parsed.action === "retire" && staff.employment_status === "retired") {
      return NextResponse.json(
        { error: "このスタッフは既に退職処理済みです。" },
        { status: 400 }
      );
    }
    if (parsed.action === "rehire" && staff.employment_status !== "retired") {
      return NextResponse.json(
        { error: "再雇用処理は「退職済み」のスタッフにのみ実行できます。" },
        { status: 400 }
      );
    }

    // 現在開いている在籍履歴（end_date IS NULL）を閉じる
    const openPeriodRes = await db.query<{ id: string; start_date: string }>(
      `SELECT id, start_date::text AS start_date
       FROM staff_employment_periods
       WHERE staff_id = $1 AND end_date IS NULL
       ORDER BY start_date DESC LIMIT 1`,
      [id]
    );
    const openPeriod = openPeriodRes.rows[0];
    if (openPeriod) {
      const closeDate =
        parsed.action === "retire"
          ? parsed.effectiveDate
          : prevDay(parsed.effectiveDate) >= openPeriod.start_date
            ? prevDay(parsed.effectiveDate)
            : openPeriod.start_date;
      await db.query(
        `UPDATE staff_employment_periods SET end_date = $1, updated_at = NOW() WHERE id = $2`,
        [closeDate, openPeriod.id]
      );
    }

    let nextStatus: "active" | "leave" | "retired" = "active";
    let nextRetireDate: string | null = staff.retire_date;

    if (parsed.action === "leave") {
      nextStatus = "leave";
      await db.query(
        `INSERT INTO staff_employment_periods (staff_id, start_date, end_date, status, note)
         VALUES ($1, $2, NULL, 'leave', $3)`,
        [id, parsed.effectiveDate, parsed.note || "休職開始"]
      );
    } else if (parsed.action === "return_to_work") {
      nextStatus = "active";
      await db.query(
        `INSERT INTO staff_employment_periods (staff_id, start_date, end_date, status, note)
         VALUES ($1, $2, NULL, 'active', $3)`,
        [id, parsed.effectiveDate, parsed.note || "復職"]
      );
    } else if (parsed.action === "retire") {
      nextStatus = "retired";
      nextRetireDate = parsed.effectiveDate;
      await db.query(
        `INSERT INTO staff_employment_periods (staff_id, start_date, end_date, status, note)
         VALUES ($1, $2, $2, 'retired', $3)`,
        [id, parsed.effectiveDate, parsed.note || "退職（過去シフト保全）"]
      );
    } else if (parsed.action === "rehire") {
      nextStatus = "active";
      nextRetireDate = null;
      await db.query(
        `INSERT INTO staff_employment_periods (staff_id, start_date, end_date, status, note)
         VALUES ($1, $2, NULL, 'rehired', $3)`,
        [id, parsed.effectiveDate, parsed.note || "再雇用"]
      );
    }

    await db.query(
      `UPDATE staff
       SET employment_status = $1,
           retire_date = $2,
           lock_version = lock_version + 1,
           updated_at = NOW()
       WHERE id = $3`,
      [nextStatus, nextRetireDate, id]
    );

    await writeAuditLog({
      organizationId: user.organizationId,
      actorUserId: user.id,
      action: `staff.${parsed.action}`,
      entityType: "staff",
      entityId: id,
      summary: `スタッフ「${staff.full_name}（${staff.staff_code}）」に${ACTION_LABEL[parsed.action]}（適用日: ${parsed.effectiveDate}）を実施しました`,
      before: { employmentStatus: staff.employment_status, retireDate: staff.retire_date },
      after: { employmentStatus: nextStatus, retireDate: nextRetireDate, note: parsed.note },
    });

    return NextResponse.json({
      id,
      employmentStatus: nextStatus,
      retireDate: nextRetireDate,
    });
  } catch (err) {
    return handleApiError(err);
  }
}
