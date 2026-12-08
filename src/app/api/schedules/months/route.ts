import { NextRequest, NextResponse } from "next/server";
import { requirePermission } from "@/lib/auth/session";
import { loadScheduleMonthWorkspace } from "@/lib/schedules/queries";
import { handleApiError } from "@/lib/api/error";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    const user = await requirePermission("schedule:edit");
    if (!user.worksiteId) {
      return NextResponse.json({ error: "拠点が未設定です。" }, { status: 400 });
    }

    const year = Number(req.nextUrl.searchParams.get("year") || 2027);
    const month = Number(req.nextUrl.searchParams.get("month") || 1);
    const versionId = req.nextUrl.searchParams.get("versionId");

    if (
      !Number.isInteger(year) ||
      year < 2020 ||
      year > 2100 ||
      !Number.isInteger(month) ||
      month < 1 ||
      month > 12
    ) {
      return NextResponse.json({ error: "対象年月の指定が不正です。" }, { status: 400 });
    }

    const data = await loadScheduleMonthWorkspace({
      organizationId: user.organizationId,
      worksiteId: user.worksiteId,
      year,
      month,
      versionId,
      actorUserId: user.id,
    });

    return NextResponse.json(data);
  } catch (err) {
    return handleApiError(err);
  }
}
