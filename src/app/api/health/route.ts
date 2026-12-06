import { NextResponse } from "next/server";
import { getDb } from "@/lib/db/client";
import { getAuthMode } from "@/lib/auth/session";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const db = await getDb();
    const tableRes = await db.query<{ count: string }>(
      `SELECT COUNT(*)::text AS count FROM information_schema.tables WHERE table_schema = 'public'`
    );
    const staffRes = await db.query<{ count: string }>(
      `SELECT COUNT(*)::text AS count FROM staff`
    );
    const authMode = getAuthMode();

    return NextResponse.json({
      status: "ok",
      dbDriver: db.driver,
      tableCount: Number(tableRes.rows[0]?.count ?? 0),
      staffCount: Number(staffRes.rows[0]?.count ?? 0),
      authProvider: authMode.provider,
      supabaseConfigured: authMode.supabaseConfigured,
      timestamp: new Date().toISOString(),
    });
  } catch (err) {
    console.error("Health check error:", err);
    return NextResponse.json(
      { status: "error", error: "データベース接続に失敗しました。" },
      { status: 500 }
    );
  }
}
