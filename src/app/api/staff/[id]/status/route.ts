import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getStore } from "@/lib/db/store";
import { requirePermission } from "@/lib/auth/session";
import { writeAuditLog } from "@/lib/audit/logger";
import { handleApiError } from "@/lib/api/error";

export const dynamic = "force-dynamic";

const statusActionSchema = z.object({
  action: z.enum(["leave", "return_to_work", "retire", "rehire"]),
  effectiveDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "適用日は YYYY-MM-DD 形式で入力してください。"),
  note: z.string().trim().max(300).optional().default(""),
});

function prevDay(dateStr: string): string {
  const [y, m, d] = dateStr.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  dt.setUTCDate(dt.getUTCDate() - 1);
  return dt.toISOString().slice(0, 10);
}

const ACTION_LABEL: Record<z.infer<typeof statusActionSchema>["action"], string> = {
  leave: "休職処理",
  return_to_work: "復職処理",
  retire: "退職処理",
  rehire: "再雇用処理",
};

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const user = await requirePermission("staff:write");
    const { id } = await context.params;
    const parsed = statusActionSchema.parse(await req.json());
    const store = await getStore();

    const outcome = await store.mutate((tx) => {
      const staff = tx.byId<{
        id: string;
        organization_id: string;
        staff_code: string;
        full_name: string;
        employment_status: "active" | "leave" | "retired";
        hire_date: string;
        retire_date?: string | null;
        lock_version?: number;
      }>("staff", id);

      if (!staff || staff.organization_id !== user.organizationId) {
        return { kind: "error" as const, status: 404, error: "対象スタッフが見つかりません。" };
      }

      // 状態遷移バリデーション
      if (parsed.action === "leave" && staff.employment_status !== "active") {
        return {
          kind: "error" as const,
          status: 400,
          error: "休職処理は「在籍中」のスタッフにのみ実行できます。",
        };
      }
      if (parsed.action === "return_to_work" && staff.employment_status !== "leave") {
        return {
          kind: "error" as const,
          status: 400,
          error: "復職処理は「休職中」のスタッフにのみ実行できます。",
        };
      }
      if (parsed.action === "retire" && staff.employment_status === "retired") {
        return {
          kind: "error" as const,
          status: 400,
          error: "このスタッフは既に退職処理済みです。",
        };
      }
      if (parsed.action === "rehire" && staff.employment_status !== "retired") {
        return {
          kind: "error" as const,
          status: 400,
          error: "再雇用処理は「退職済み」のスタッフにのみ実行できます。",
        };
      }

      // 現在開いている在籍履歴（end_date IS NULL）を閉じる
      const openPeriod = tx
        .filter<{
          id: string;
          staff_id: string;
          start_date: string;
          end_date?: string | null;
        }>(
          "staff_employment_periods",
          (p) => p.staff_id === id && (p.end_date === null || p.end_date === undefined)
        )
        .sort((a, b) => String(b.start_date).localeCompare(String(a.start_date)))[0];

      if (openPeriod) {
        const closeDate =
          parsed.action === "retire"
            ? parsed.effectiveDate
            : prevDay(parsed.effectiveDate) >= openPeriod.start_date
              ? prevDay(parsed.effectiveDate)
              : openPeriod.start_date;
        tx.update("staff_employment_periods", openPeriod.id, { end_date: closeDate });
      }

      let nextStatus: "active" | "leave" | "retired" = "active";
      let nextRetireDate: string | null = staff.retire_date ? String(staff.retire_date) : null;

      if (parsed.action === "leave") {
        nextStatus = "leave";
        tx.insert("staff_employment_periods", {
          staff_id: id,
          start_date: parsed.effectiveDate,
          end_date: null,
          status: "leave",
          note: parsed.note || "休職開始",
        });
      } else if (parsed.action === "return_to_work") {
        nextStatus = "active";
        tx.insert("staff_employment_periods", {
          staff_id: id,
          start_date: parsed.effectiveDate,
          end_date: null,
          status: "active",
          note: parsed.note || "復職",
        });
      } else if (parsed.action === "retire") {
        nextStatus = "retired";
        nextRetireDate = parsed.effectiveDate;
        tx.insert("staff_employment_periods", {
          staff_id: id,
          start_date: parsed.effectiveDate,
          end_date: parsed.effectiveDate,
          status: "retired",
          note: parsed.note || "退職（過去シフト保全）",
        });
      } else if (parsed.action === "rehire") {
        nextStatus = "active";
        nextRetireDate = null;
        tx.insert("staff_employment_periods", {
          staff_id: id,
          start_date: parsed.effectiveDate,
          end_date: null,
          status: "rehired",
          note: parsed.note || "再雇用",
        });
      }

      tx.update("staff", id, {
        employment_status: nextStatus,
        retire_date: nextRetireDate,
        lock_version: Number(staff.lock_version ?? 1) + 1,
      });

      return {
        kind: "ok" as const,
        staffCode: staff.staff_code,
        fullName: staff.full_name,
        beforeStatus: staff.employment_status,
        beforeRetireDate: staff.retire_date ? String(staff.retire_date) : null,
        nextStatus,
        nextRetireDate,
      };
    });

    if (outcome.kind === "error") {
      return NextResponse.json({ error: outcome.error }, { status: outcome.status });
    }

    await writeAuditLog({
      organizationId: user.organizationId,
      actorUserId: user.id,
      action: `staff.${parsed.action}`,
      entityType: "staff",
      entityId: id,
      summary: `スタッフ「${outcome.fullName}（${outcome.staffCode}）」に${ACTION_LABEL[parsed.action]}（適用日: ${parsed.effectiveDate}）を実施しました`,
      before: {
        employmentStatus: outcome.beforeStatus,
        retireDate: outcome.beforeRetireDate,
      },
      after: {
        employmentStatus: outcome.nextStatus,
        retireDate: outcome.nextRetireDate,
        note: parsed.note,
      },
    });

    return NextResponse.json({
      id,
      employmentStatus: outcome.nextStatus,
      retireDate: outcome.nextRetireDate,
    });
  } catch (err) {
    return handleApiError(err);
  }
}
