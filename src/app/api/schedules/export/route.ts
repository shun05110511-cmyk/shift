import { NextRequest, NextResponse } from "next/server";
import { getStore } from "@/lib/db/store";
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

    const store = await getStore();
    const [workspace, { profiles, history }] = await Promise.all([
      loadScheduleMonthWorkspace({
        organizationId: user.organizationId,
        worksiteId: user.worksiteId,
        year,
        month,
        versionId,
        actorUserId: user.id,
      }),
      store.read((r) => {
        const profilesList = r
          .filter("export_profiles", (p) => p.worksite_id === user.worksiteId)
          .sort(
            (a, b) =>
              (Boolean(b.is_default) ? 1 : 0) -
                (Boolean(a.is_default) ? 1 : 0) ||
              String(a.created_at ?? "").localeCompare(String(b.created_at ?? ""))
          )
          .map((p) => ({
            id: p.id,
            name: String(p.name),
            paper_size: p.paper_size,
            orientation: p.orientation,
            max_staff_per_page: Number(p.max_staff_per_page),
            include_gross_headcount_col: Boolean(p.include_gross_headcount_col),
            is_default: Boolean(p.is_default),
          }));

        const monthsById = new Map(
          r
            .filter("schedule_months", (sm) => sm.worksite_id === user.worksiteId)
            .map((sm) => [sm.id, sm])
        );
        const versionsById = new Map(
          r
            .filter("schedule_versions", (sv) =>
              monthsById.has(String(sv.schedule_month_id))
            )
            .map((sv) => [sv.id, sv])
        );
        const userNameById = new Map<string, string>(
          r.all("app_users").map((u) => [u.id, String(u.display_name)])
        );

        const historyList = r
          .filter("export_history", (eh) =>
            versionsById.has(String(eh.schedule_version_id))
          )
          .sort((a, b) =>
            String(b.exported_at ?? b.created_at ?? "").localeCompare(
              String(a.exported_at ?? a.created_at ?? "")
            )
          )
          .slice(0, 20)
          .map((eh) => {
            const sv = versionsById.get(String(eh.schedule_version_id))!;
            const sm = monthsById.get(String(sv.schedule_month_id))!;
            return {
              id: eh.id,
              file_name: String(eh.file_name),
              exported_at: String(eh.exported_at ?? eh.created_at ?? ""),
              meta_json: eh.meta_json ?? {},
              exported_by_name: eh.exported_by_user_id
                ? userNameById.get(String(eh.exported_by_user_id)) ?? null
                : null,
              version_no: Number(sv.version_no),
              version_label: String(sv.label),
              year: Number(sm.year),
              month: Number(sm.month),
            };
          });

        return { profiles: profilesList, history: historyList };
      }),
    ]);

    return NextResponse.json({
      workspace,
      profiles,
      history,
    });
  } catch (err) {
    return handleApiError(err);
  }
}
