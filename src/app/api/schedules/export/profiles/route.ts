import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getDb } from "@/lib/db/client";
import { requirePermission } from "@/lib/auth/session";
import { writeAuditLog } from "@/lib/audit/logger";
import { handleApiError } from "@/lib/api/error";

export const dynamic = "force-dynamic";

const profileSchema = z.object({
  name: z.string().trim().min(1, "プロファイル名を入力してください。").max(80),
  paperSize: z.enum(["A3", "A4"]).default("A3"),
  orientation: z.enum(["landscape", "portrait"]).default("landscape"),
  maxStaffPerPage: z.number().int().min(4).max(40).default(14),
  includeGrossHeadcountCol: z.boolean().default(false),
  isDefault: z.boolean().default(false),
});

export async function POST(req: NextRequest) {
  try {
    const user = await requirePermission("excel:export");
    if (!user.worksiteId) {
      return NextResponse.json({ error: "拠点が未設定です。" }, { status: 400 });
    }
    const parsed = profileSchema.parse(await req.json());
    const db = await getDb();

    if (parsed.isDefault) {
      await db.query(
        `UPDATE export_profiles SET is_default = FALSE WHERE worksite_id = $1`,
        [user.worksiteId]
      );
    }

    const ins = await db.query<{ id: string }>(
      `INSERT INTO export_profiles (
         worksite_id, name, paper_size, orientation, max_staff_per_page,
         include_gross_headcount_col, is_default
       ) VALUES ($1,$2,$3,$4,$5,$6,$7)
       RETURNING id`,
      [
        user.worksiteId,
        parsed.name,
        parsed.paperSize,
        parsed.orientation,
        parsed.maxStaffPerPage,
        parsed.includeGrossHeadcountCol,
        parsed.isDefault,
      ]
    );

    await writeAuditLog({
      organizationId: user.organizationId,
      actorUserId: user.id,
      action: "export_profile.create",
      entityType: "export_profile",
      entityId: ins.rows[0].id,
      summary: `Excel出力プロファイル「${parsed.name}（${parsed.paperSize}横）」を保存しました`,
      after: parsed,
    });

    return NextResponse.json({ id: ins.rows[0].id }, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}
