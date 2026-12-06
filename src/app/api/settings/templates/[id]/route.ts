import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getDb } from "@/lib/db/client";
import { requirePermission } from "@/lib/auth/session";
import { validateNonOverlappingSegments } from "@/lib/rules/validators";
import { writeAuditLog } from "@/lib/audit/logger";
import { handleApiError } from "@/lib/api/error";

export const dynamic = "force-dynamic";

const segmentSchema = z.object({
  attendanceTypeId: z.string().uuid(),
  startMinute: z.number().int().min(0).max(1439),
  endMinute: z.number().int().min(1).max(1440),
  breakMinutes: z.number().int().min(0).max(360).default(0),
  countsOnsiteOverride: z.boolean().nullable().optional().default(null),
});

const updateTemplateSchema = z.object({
  name: z.string().trim().min(1, "テンプレート名を入力してください。").max(100),
  primaryAttendanceTypeId: z.string().uuid().nullable().optional().default(null),
  description: z.string().trim().max(300).optional().default(""),
  isActive: z.boolean(),
  segments: z.array(segmentSchema).min(1, "時間帯セグメントを1つ以上設定してください。"),
});

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const user = await requirePermission("rules:write");
    if (!user.worksiteId) {
      return NextResponse.json({ error: "拠点が未設定です。" }, { status: 400 });
    }
    const { id } = await context.params;
    const parsed = updateTemplateSchema.parse(await req.json());

    const overlapErr = validateNonOverlappingSegments(parsed.segments);
    if (overlapErr) {
      return NextResponse.json({ error: overlapErr }, { status: 400 });
    }

    const db = await getDb();
    const existingRes = await db.query(
      `SELECT id, code, name, is_active FROM shift_templates WHERE id = $1 AND worksite_id = $2 LIMIT 1`,
      [id, user.worksiteId]
    );
    if (existingRes.rows.length === 0) {
      return NextResponse.json({ error: "対象テンプレートが見つかりません。" }, { status: 404 });
    }

    await db.query(
      `UPDATE shift_templates
       SET name = $1, primary_attendance_type_id = $2, description = $3, is_active = $4, updated_at = NOW()
       WHERE id = $5 AND worksite_id = $6`,
      [
        parsed.name,
        parsed.primaryAttendanceTypeId,
        parsed.description,
        parsed.isActive,
        id,
        user.worksiteId,
      ]
    );

    await db.query(`DELETE FROM template_segments WHERE shift_template_id = $1`, [id]);
    const sortedSegs = [...parsed.segments].sort((a, b) => a.startMinute - b.startMinute);
    for (let i = 0; i < sortedSegs.length; i++) {
      const seg = sortedSegs[i];
      await db.query(
        `INSERT INTO template_segments (
           shift_template_id, attendance_type_id, start_minute, end_minute,
           break_minutes, counts_onsite_override, sort_order
         ) VALUES ($1,$2,$3,$4,$5,$6,$7)`,
        [
          id,
          seg.attendanceTypeId,
          seg.startMinute,
          seg.endMinute,
          seg.breakMinutes,
          seg.countsOnsiteOverride,
          i + 1,
        ]
      );
    }

    await writeAuditLog({
      organizationId: user.organizationId,
      actorUserId: user.id,
      action: "shift_template.update",
      entityType: "shift_template",
      entityId: id,
      summary: `勤務時間テンプレート「${parsed.name}」を更新しました`,
      before: existingRes.rows[0],
      after: parsed,
    });

    return NextResponse.json({ ok: true, id });
  } catch (err) {
    return handleApiError(err);
  }
}
