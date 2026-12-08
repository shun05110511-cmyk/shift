import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getStore } from "@/lib/db/store";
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
    const store = await getStore();

    const createdId = await store.mutate((tx) => {
      if (parsed.isDefault) {
        const existingDefaults = tx.filter(
          "export_profiles",
          (p) => p.worksite_id === user.worksiteId && Boolean(p.is_default)
        );
        for (const prof of existingDefaults) {
          tx.update("export_profiles", prof.id, { is_default: false });
        }
      }

      const ins = tx.insert("export_profiles", {
        worksite_id: user.worksiteId,
        name: parsed.name,
        paper_size: parsed.paperSize,
        orientation: parsed.orientation,
        max_staff_per_page: parsed.maxStaffPerPage,
        include_gross_headcount_col: parsed.includeGrossHeadcountCol,
        is_default: parsed.isDefault,
      });

      return ins.id;
    });

    await writeAuditLog({
      organizationId: user.organizationId,
      actorUserId: user.id,
      action: "export_profile.create",
      entityType: "export_profile",
      entityId: createdId,
      summary: `Excel出力プロファイル「${parsed.name}（${parsed.paperSize}横）」を保存しました`,
      after: parsed,
    });

    return NextResponse.json({ id: createdId }, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}
