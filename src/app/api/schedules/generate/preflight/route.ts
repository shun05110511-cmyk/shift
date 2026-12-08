import { NextRequest, NextResponse } from "next/server";
import { getDb } from "@/lib/db/client";
import { requirePermission } from "@/lib/auth/session";
import { buildSolverPayloadAndPreflight } from "@/lib/solver/payload-builder";
import { ensureMonthAndInitialVersion } from "@/lib/schedules/queries";
import { handleApiError } from "@/lib/api/error";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    const user = await requirePermission("schedule:generate");
    if (!user.worksiteId) {
      return NextResponse.json({ error: "拠点が未設定です。" }, { status: 400 });
    }
    const year = Number(req.nextUrl.searchParams.get("year") || 2027);
    const month = Number(req.nextUrl.searchParams.get("month") || 1);
    const baseVersionId = req.nextUrl.searchParams.get("baseVersionId") || null;

    const { monthId } = await ensureMonthAndInitialVersion(
      user.worksiteId,
      year,
      month,
      user.id
    );

    const db = await getDb();
    const [{ preflight }, versionsRes, runsRes] = await Promise.all([
      buildSolverPayloadAndPreflight({
        organizationId: user.organizationId,
        worksiteId: user.worksiteId,
        year,
        month,
        baseVersionId,
      }),
      db.query(
        `SELECT id, version_no, label, status, is_finalized, is_published,
                (SELECT COUNT(*)::int FROM daily_assignments da WHERE da.schedule_version_id = sv.id AND da.is_locked = TRUE) AS locked_count
         FROM schedule_versions sv
         WHERE schedule_month_id = $1
         ORDER BY version_no DESC`,
        [monthId]
      ),
      db.query(
        `SELECT sr.id, sr.status, sr.duration_ms, sr.created_at::text AS created_at,
                sr.diagnostics_json, sr.conflicts_json, sr.result_version_id,
                u.display_name AS executed_by_name,
                rv.version_no AS result_version_no, rv.label AS result_version_label
         FROM solver_runs sr
         LEFT JOIN app_users u ON u.id = sr.executed_by_user_id
         LEFT JOIN schedule_versions rv ON rv.id = sr.result_version_id
         WHERE sr.schedule_month_id = $1
         ORDER BY sr.created_at DESC
         LIMIT 15`,
        [monthId]
      ),
    ]);

    return NextResponse.json({
      year,
      month,
      monthId,
      preflight,
      versions: versionsRes.rows,
      runs: runsRes.rows,
    });
  } catch (err) {
    return handleApiError(err);
  }
}
