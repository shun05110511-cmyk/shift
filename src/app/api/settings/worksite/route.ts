import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getStore } from "@/lib/db/store";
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

    const store = await getStore();
    await store.mutate((tx) => {
      const existing = tx.byId<{ settings_json?: Record<string, unknown> }>(
        "worksites",
        user.worksiteId!
      );
      const mergedSettings = {
        ...(existing?.settings_json ?? {}),
        bands: parsed.bands,
      };
      tx.update("worksites", user.worksiteId!, {
        slot_interval_minutes: parsed.slotIntervalMinutes,
        settings_json: mergedSettings,
      });
    });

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
