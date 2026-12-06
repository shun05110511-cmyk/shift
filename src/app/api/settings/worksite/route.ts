import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getDb } from "@/lib/db/client";
import { requirePermission } from "@/lib/auth/session";
import { writeAuditLog } from "@/lib/audit/logger";
import { handleApiError } from "@/lib/api/error";

export const dynamic = "force-dynamic";

const bandSchema = z.object({
  label: z.string().trim().min(1).max(20),
  start_minute: z.number().int().min(0).max(1439),
  end_minute: z.number().int().min(1).max(1440),
});

const worksiteSchema = z.object({
  slotIntervalMinutes: z.union([z.literal(15), z.literal(30), z.literal(60)]),
  bands: z.object({
    AM: bandSchema,
    MID: bandSchema,
    PM: bandSchema,
  }),
});

export async function PATCH(req: NextRequest) {
  try {
    const user = await requirePermission("rules:write");
    if (!user.worksiteId) {
      return NextResponse.json({ error: "拠点が未設定です。" }, { status: 400 });
    }
    const parsed = worksiteSchema.parse(await req.json());
    for (const [key, b] of Object.entries(parsed.bands)) {
      if (b.start_minute >= b.end_minute) {
        return NextResponse.json(
          { error: `${key} の終了時刻は開始時刻より後にしてください。` },
          { status: 400 }
        );
      }
    }

    const db = await getDb();
    const existing = await db.query<{ settings_json: Record<string, unknown> }>(
      `SELECT settings_json FROM worksites WHERE id = $1 LIMIT 1`,
      [user.worksiteId]
    );
    const mergedSettings = {
      ...(existing.rows[0]?.settings_json ?? {}),
      bands: parsed.bands,
    };

    await db.query(
      `UPDATE worksites
       SET slot_interval_minutes = $1, settings_json = $2::jsonb, updated_at = NOW()
       WHERE id = $3`,
      [parsed.slotIntervalMinutes, JSON.stringify(mergedSettings), user.worksiteId]
    );

    await writeAuditLog({
      organizationId: user.organizationId,
      actorUserId: user.id,
      action: "worksite.update_time_settings",
      entityType: "worksite",
      entityId: user.worksiteId,
      summary: `拠点の時間帯判定間隔（${parsed.slotIntervalMinutes}分）およびAM/中行/PM時間区分を更新しました`,
      after: parsed,
    });

    return NextResponse.json({ ok: true });
  } catch (err) {
    return handleApiError(err);
  }
}
