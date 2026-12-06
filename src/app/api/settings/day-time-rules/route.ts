import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getDb } from "@/lib/db/client";
import { requirePermission } from "@/lib/auth/session";
import { writeAuditLog } from "@/lib/audit/logger";
import { handleApiError } from "@/lib/api/error";

export const dynamic = "force-dynamic";

const requirementSchema = z.object({
  scope: z.enum(["common", "weekday", "time_slot", "holiday", "specific_date"]),
  dayOfWeek: z.number().int().min(0).max(6).nullable().optional().default(null),
  targetDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .nullable()
    .optional()
    .default(null),
  bandCode: z.enum(["ALL", "AM", "MID", "PM", "CUSTOM"]).default("ALL"),
  startMinute: z.number().int().min(0).max(1439).nullable().optional().default(null),
  endMinute: z.number().int().min(1).max(1440).nullable().optional().default(null),
  minHeadcount: z.number().int().min(0).max(200),
  recommendedHeadcount: z.number().int().min(0).max(200),
  requiredSkillId: z.string().uuid().nullable().optional().default(null),
  requiredSkillCount: z.number().int().min(0).max(100).default(0),
  isHard: z.boolean().default(true),
  isActive: z.boolean().default(true),
});

export async function GET() {
  try {
    const user = await requirePermission("rules:read");
    if (!user.worksiteId) {
      return NextResponse.json({
        worksite: null,
        requirements: [],
        exceptions: [],
        skills: [],
      });
    }
    const db = await getDb();

    const [wsRes, reqRes, excRes, skillRes] = await Promise.all([
      db.query(
        `SELECT id, name, slot_interval_minutes, settings_json
         FROM worksites WHERE id = $1 LIMIT 1`,
        [user.worksiteId]
      ),
      db.query(
        `SELECT
           sr.id, sr.scope, sr.day_of_week, sr.target_date::text AS target_date,
           sr.band_code, sr.start_minute, sr.end_minute, sr.min_headcount,
           sr.recommended_headcount, sr.required_skill_id, sk.name AS required_skill_name,
           sr.required_skill_count, sr.is_hard, sr.is_active
         FROM staffing_requirements sr
         LEFT JOIN skills sk ON sk.id = sr.required_skill_id
         WHERE sr.worksite_id = $1
         ORDER BY
           CASE sr.scope
             WHEN 'specific_date' THEN 1
             WHEN 'holiday' THEN 2
             WHEN 'weekday' THEN 3
             WHEN 'time_slot' THEN 4
             ELSE 5
           END,
           sr.target_date ASC NULLS LAST,
           sr.day_of_week ASC NULLS LAST,
           sr.start_minute ASC NULLS LAST,
           sr.band_code ASC`,
        [user.worksiteId]
      ),
      db.query(
        `SELECT id, target_date::text AS target_date, exception_type, name, is_closed, notes
         FROM calendar_exceptions
         WHERE worksite_id = $1
         ORDER BY target_date ASC`,
        [user.worksiteId]
      ),
      db.query(
        `SELECT id, category, code, name
         FROM skills WHERE organization_id = $1 AND is_active = TRUE
         ORDER BY category, name`,
        [user.organizationId]
      ),
    ]);

    return NextResponse.json({
      worksite: wsRes.rows[0] ?? null,
      requirements: reqRes.rows,
      exceptions: excRes.rows,
      skills: skillRes.rows,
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
    const parsed = requirementSchema.parse(await req.json());

    if (parsed.scope === "weekday" && parsed.dayOfWeek === null) {
      return NextResponse.json({ error: "曜日別設定では曜日を指定してください。" }, { status: 400 });
    }
    if (parsed.scope === "specific_date" && !parsed.targetDate) {
      return NextResponse.json({ error: "特定日設定では対象日を指定してください。" }, { status: 400 });
    }
    if (parsed.scope === "time_slot") {
      if (
        parsed.startMinute === null ||
        parsed.endMinute === null ||
        parsed.startMinute >= parsed.endMinute
      ) {
        return NextResponse.json(
          { error: "時間帯別設定では正しい開始・終了時刻を指定してください。" },
          { status: 400 }
        );
      }
    }
    if (parsed.recommendedHeadcount < parsed.minHeadcount) {
      return NextResponse.json(
        { error: "推奨人数は最低人数以上の値にしてください。" },
        { status: 400 }
      );
    }

    const db = await getDb();
    const inserted = await db.query<{ id: string }>(
      `INSERT INTO staffing_requirements (
         worksite_id, scope, day_of_week, target_date, band_code,
         start_minute, end_minute, min_headcount, recommended_headcount,
         required_skill_id, required_skill_count, is_hard, is_active
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)
       RETURNING id`,
      [
        user.worksiteId,
        parsed.scope,
        parsed.dayOfWeek,
        parsed.targetDate,
        parsed.bandCode,
        parsed.startMinute,
        parsed.endMinute,
        parsed.minHeadcount,
        parsed.recommendedHeadcount,
        parsed.requiredSkillId,
        parsed.requiredSkillId ? parsed.requiredSkillCount : 0,
        parsed.isHard,
        parsed.isActive,
      ]
    );

    await writeAuditLog({
      organizationId: user.organizationId,
      actorUserId: user.id,
      action: "staffing_requirement.create",
      entityType: "staffing_requirement",
      entityId: inserted.rows[0].id,
      summary: `必要人数ルール（${parsed.scope} / ${parsed.bandCode} / 最低${parsed.minHeadcount}名）を追加しました`,
      after: parsed,
    });

    return NextResponse.json({ id: inserted.rows[0].id }, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}
