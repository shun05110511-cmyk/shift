import { NextRequest, NextResponse } from "next/server";
import { getStore } from "@/lib/db/store";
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

    const store = await getStore();
    const [{ preflight }, { versions, runs }] = await Promise.all([
      buildSolverPayloadAndPreflight({
        organizationId: user.organizationId,
        worksiteId: user.worksiteId,
        year,
        month,
        baseVersionId,
      }),
      store.read((r) => {
        const monthVersions = r
          .filter("schedule_versions", (sv) => sv.schedule_month_id === monthId)
          .sort((a, b) => Number(b.version_no) - Number(a.version_no));

        const versionById = new Map(monthVersions.map((v) => [v.id, v]));
        const versionIds = new Set(monthVersions.map((v) => v.id));

        const lockedCountByVersion = new Map<string, number>();
        for (const da of r.filter(
          "daily_assignments",
          (d) =>
            versionIds.has(String(d.schedule_version_id)) && Boolean(d.is_locked)
        )) {
          const vid = String(da.schedule_version_id);
          lockedCountByVersion.set(vid, (lockedCountByVersion.get(vid) ?? 0) + 1);
        }

        const versionsList = monthVersions.map((sv) => ({
          id: sv.id,
          version_no: Number(sv.version_no),
          label: String(sv.label),
          status: String(sv.status),
          is_finalized: Boolean(sv.is_finalized),
          is_published: Boolean(sv.is_published),
          locked_count: lockedCountByVersion.get(sv.id) ?? 0,
        }));

        const userNameById = new Map<string, string>(
          r.all("app_users").map((u) => [u.id, String(u.display_name)])
        );

        const runsList = r
          .filter("solver_runs", (sr) => sr.schedule_month_id === monthId)
          .sort((a, b) =>
            String(b.created_at ?? "").localeCompare(String(a.created_at ?? ""))
          )
          .slice(0, 15)
          .map((sr) => {
            const rv = sr.result_version_id
              ? versionById.get(String(sr.result_version_id)) ??
                r.byId("schedule_versions", String(sr.result_version_id))
              : undefined;
            return {
              id: sr.id,
              status: sr.status,
              duration_ms:
                sr.duration_ms == null ? null : Number(sr.duration_ms),
              created_at: String(sr.created_at ?? ""),
              diagnostics_json: sr.diagnostics_json ?? {},
              conflicts_json: Array.isArray(sr.conflicts_json)
                ? sr.conflicts_json
                : [],
              result_version_id: (sr.result_version_id as string | null) ?? null,
              executed_by_name: sr.executed_by_user_id
                ? userNameById.get(String(sr.executed_by_user_id)) ?? null
                : null,
              result_version_no: rv ? Number(rv.version_no) : null,
              result_version_label: rv ? String(rv.label) : null,
            };
          });

        return { versions: versionsList, runs: runsList };
      }),
    ]);

    return NextResponse.json({
      year,
      month,
      monthId,
      preflight,
      versions,
      runs,
    });
  } catch (err) {
    return handleApiError(err);
  }
}
