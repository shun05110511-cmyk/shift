import { NextResponse } from "next/server";
import { getStore } from "@/lib/db/store";
import { getAuthMode } from "@/lib/auth/session";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const store = await getStore();
    const staffCount = await store.read((r) => r.all("staff").length);
    const authMode = getAuthMode();

    return NextResponse.json({
      status: "ok",
      dbDriver: store.driver,
      tableCount: store.tableCount,
      staffCount,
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
