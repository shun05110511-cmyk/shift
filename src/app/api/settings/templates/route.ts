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

const templateSchema = z.object({
  code: z
    .string()
    .trim()
    .min(1, "テンプレートコードを入力してください。")
    .max(40)
    .regex(/^[A-Za-z0-9_-]+$/, "コードは半角英数字・ハイフン・アンダースコアで入力してください。"),
  name: z.string().trim().min(1, "テンプレート名を入力してください。").max(100),
  primaryAttendanceTypeId: z.string().uuid().nullable().optional().default(null),
  description: z.string().trim().max(300).optional().default(""),
  isActive: z.boolean().optional().default(true),
  segments: z.array(segmentSchema).min(1, "時間帯セグメントを1つ以上設定してください。"),
});

export async function GET() {
  try {
    const user = await requirePermission("rules:read");
    if (!user.worksiteId) {
      return NextResponse.json({ templates: [], attendanceTypes: [] });
    }
    const db = await getDb();

    const [tplRes, attRes] = await Promise.all([
      db.query(
        `SELECT
           t.id, t.code, t.name, t.primary_attendance_type_id, t.description, t.is_active,
           COALESCE(
             (SELECT json_agg(
                json_build_object(
                  'id', ts.id,
                  'attendanceTypeId', ts.attendance_type_id,
                  'typeName', at.name,
                  'excelSymbol', at.excel_symbol,
                  'bgColor', at.bg_color,
                  'textColor', at.text_color,
                  'startMinute', ts.start_minute,
                  'endMinute', ts.end_minute,
                  'breakMinutes', ts.break_minutes,
                  'countsOnsiteOverride', ts.counts_onsite_override,
                  'effectiveCountsOnsite', COALESCE(ts.counts_onsite_override, at.counts_onsite),
                  'sortOrder', ts.sort_order
                ) ORDER BY ts.sort_order ASC, ts.start_minute ASC
              )
              FROM template_segments ts
              JOIN attendance_types at ON at.id = ts.attendance_type_id
              WHERE ts.shift_template_id = t.id),
             '[]'::json
           ) AS segments
         FROM shift_templates t
         WHERE t.worksite_id = $1
         ORDER BY t.is_active DESC, t.created_at ASC`,
        [user.worksiteId]
      ),
      db.query(
        `SELECT id, code, name, excel_symbol, bg_color, text_color, counts_onsite, is_active
         FROM attendance_types
         WHERE worksite_id = $1 AND is_active = TRUE
         ORDER BY display_priority ASC`,
        [user.worksiteId]
      ),
    ]);

    return NextResponse.json({
      templates: tplRes.rows,
      attendanceTypes: attRes.rows,
    });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    const user = await requirePermission("rules:write");
    if (!user.worksiteId) {
      return NextResponse.json({ error: "拠点が未設定です。" }, { status: 400 });
    }
    const parsed = templateSchema.parse(await req.json());

    const overlapErr = validateNonOverlappingSegments(parsed.segments);
    if (overlapErr) {
      return NextResponse.json({ error: overlapErr }, { status: 400 });
    }

    const db = await getDb();
    const dup = await db.query(
      `SELECT id FROM shift_templates WHERE worksite_id = $1 AND UPPER(code) = UPPER($2) LIMIT 1`,
      [user.worksiteId, parsed.code]
    );
    if (dup.rows.length > 0) {
      return NextResponse.json(
        { error: `テンプレートコード「${parsed.code}」は既に登録されています。` },
        { status: 409 }
      );
    }

    const inserted = await db.query<{ id: string }>(
      `INSERT INTO shift_templates (
         worksite_id, code, name, primary_attendance_type_id, description, is_active
       ) VALUES ($1,$2,$3,$4,$5,$6)
       RETURNING id`,
      [
        user.worksiteId,
        parsed.code.toUpperCase(),
        parsed.name,
        parsed.primaryAttendanceTypeId,
        parsed.description,
        parsed.isActive,
      ]
    );
    const tplId = inserted.rows[0].id;

    const sortedSegs = [...parsed.segments].sort((a, b) => a.startMinute - b.startMinute);
    for (let i = 0; i < sortedSegs.length; i++) {
      const seg = sortedSegs[i];
      await db.query(
        `INSERT INTO template_segments (
           shift_template_id, attendance_type_id, start_minute, end_minute,
           break_minutes, counts_onsite_override, sort_order
         ) VALUES ($1,$2,$3,$4,$5,$6,$7)`,
        [
          tplId,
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
      action: "shift_template.create",
      entityType: "shift_template",
      entityId: tplId,
      summary: `勤務時間テンプレート「${parsed.name}」（${sortedSegs.length}セグメント）を作成しました`,
      after: parsed,
    });

    return NextResponse.json({ id: tplId }, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}
