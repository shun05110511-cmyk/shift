import { NextRequest, NextResponse } from "next/server";
import { getDb } from "@/lib/db/client";
import { requirePermission } from "@/lib/auth/session";
import { loadScheduleMonthWorkspace } from "@/lib/schedules/queries";
import { handleApiError } from "@/lib/api/error";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    const user = await requirePermission("excel:export");
    if (!user.worksiteId) {
      return NextResponse.json({ error: "拠点が未設定です。" }, { status: 400 });
    }
    const year = Number(req.nextUrl.searchParams.get("year") || 2027);
    const month = Number(req.nextUrl.searchParams.get("month") || 2);
    const versionId = req.nextUrl.searchParams.get("versionId");

    const db = await getDb();
    const [workspace, profilesRes, historyRes] = await Promise.all([
      loadScheduleMonthWorkspace({
        organizationId: user.organizationId,
        worksiteId: user.worksiteId,
        year,
        month,
        versionId,
        actorUserId: user.id,
      }),
      db.query(
        `SELECT id, name, paper_size, orientation, max_staff_per_page,
                include_gross_headcount_col, is_default
         FROM export_profiles
         WHERE worksite_id = $1
         ORDER BY is_default DESC, created_at ASC`,
        [user.worksiteId]
      ),
      db.query(
        `SELECT eh.id, eh.file_name, eh.exported_at::text AS exported_at, eh.meta_json,
                u.display_name AS exported_by_name,
                sv.version_no, sv.label AS version_label, sm.year, sm.month
         FROM export_history eh
         JOIN schedule_versions sv ON sv.id = eh.schedule_version_id
         JOIN schedule_months sm ON sm.id = sv.schedule_month_id
         LEFT JOIN app_users u ON u.id = eh.exported_by_user_id
         WHERE sm.worksite_id = $1
         ORDER BY eh.exported_at DESC
         LIMIT 20`,
        [user.worksiteId]
      ),
    ]);

    return NextResponse.json({
      workspace,
      profiles: profilesRes.rows,
      history: historyRes.rows,
    });
  } catch (err) {
    return handleApiError(err);
  }
}
