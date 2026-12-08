import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getDb } from "@/lib/db/client";
import { requirePermission } from "@/lib/auth/session";
import { loadScheduleMonthWorkspace } from "@/lib/schedules/queries";
import { buildShiftWorkbook } from "@/lib/excel/builder";
import { writeAuditLog } from "@/lib/audit/logger";
import { handleApiError } from "@/lib/api/error";

export const dynamic = "force-dynamic";

const downloadSchema = z.object({
  year: z.number().int().min(2020).max(2100),
  month: z.number().int().min(1).max(12),
  versionId: z.string().uuid().optional(),
  profileId: z.string().uuid().nullable().optional().default(null),
  paperSize: z.enum(["A3", "A4"]).default("A3"),
  orientation: z.enum(["landscape", "portrait"]).default("landscape"),
  maxStaffPerPage: z.number().int().min(4).max(40).default(14),
  includeGrossHeadcountCol: z.boolean().default(false),
});

export async function POST(req: NextRequest) {
  try {
    const user = await requirePermission("excel:export");
    if (!user.worksiteId) {
      return NextResponse.json({ error: "拠点が未設定です。" }, { status: 400 });
    }
    const parsed = downloadSchema.parse(await req.json());
    const db = await getDb();

    const workspace = await loadScheduleMonthWorkspace({
      organizationId: user.organizationId,
      worksiteId: user.worksiteId,
      year: parsed.year,
      month: parsed.month,
      versionId: parsed.versionId,
      actorUserId: user.id,
    });

    let ruleRevisionLabel = "現行共通ルール";
    if (workspace.activeVersion.rule_revision_id) {
      const rv = await db.query<{ revision_no: number; effective_from: string }>(
        `SELECT revision_no, effective_from::text AS effective_from
         FROM rule_revisions WHERE id = $1 LIMIT 1`,
        [workspace.activeVersion.rule_revision_id]
      );
      if (rv.rows[0]) {
        ruleRevisionLabel = `共通ルール 第${rv.rows[0].revision_no}版（適用開始: ${rv.rows[0].effective_from}）`;
      }
    }

    const wb = await buildShiftWorkbook(workspace, {
      organizationName: user.organizationName,
      worksiteName: user.worksiteName || user.organizationName,
      exporterName: user.displayName,
      ruleRevisionLabel,
      paperSize: parsed.paperSize,
      orientation: parsed.orientation,
      maxStaffPerPage: parsed.maxStaffPerPage,
      includeGrossHeadcountCol: parsed.includeGrossHeadcountCol,
    });

    const buffer = Buffer.from(await wb.xlsx.writeBuffer());
    const ym = `${parsed.year}${String(parsed.month).padStart(2, "0")}`;
    const fileName = `shift_${ym}_v${workspace.activeVersion.version_no}.xlsx`;
    const jpFileName = `月間シフト表_${parsed.year}年${parsed.month}月_v${workspace.activeVersion.version_no}.xlsx`;

    await db.query(
      `INSERT INTO export_history (
         schedule_version_id, export_profile_id, file_name, exported_by_user_id, meta_json
       ) VALUES ($1,$2,$3,$4,$5::jsonb)`,
      [
        workspace.activeVersion.id,
        parsed.profileId,
        jpFileName,
        user.id,
        JSON.stringify({
          paperSize: parsed.paperSize,
          orientation: parsed.orientation,
          maxStaffPerPage: parsed.maxStaffPerPage,
          includeGrossHeadcountCol: parsed.includeGrossHeadcountCol,
          staffCount: workspace.staff.length,
          daysInMonth: workspace.dates.length,
        }),
      ]
    );

    await writeAuditLog({
      organizationId: user.organizationId,
      actorUserId: user.id,
      action: "excel.export",
      entityType: "schedule_version",
      entityId: workspace.activeVersion.id,
      summary: `${jpFileName} を出力しました（${parsed.paperSize}横 / ${workspace.staff.length}名）`,
    });

    return new NextResponse(buffer, {
      status: 200,
      headers: {
        "Content-Type":
          "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": `attachment; filename="${fileName}"; filename*=UTF-8''${encodeURIComponent(
          jpFileName
        )}`,
        "Content-Length": String(buffer.length),
      },
    });
  } catch (err) {
    return handleApiError(err);
  }
}
