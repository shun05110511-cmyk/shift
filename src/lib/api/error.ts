import { NextResponse } from "next/server";
import { ZodError } from "zod";
import { AuthError } from "../auth/session";

export function handleApiError(err: unknown): NextResponse {
  if (err instanceof AuthError) {
    return NextResponse.json({ error: err.message }, { status: err.statusCode });
  }
  if (err instanceof ZodError) {
    const first = err.issues[0];
    return NextResponse.json(
      {
        error: first?.message || "入力内容に誤りがあります。",
        details: err.issues.map((i) => ({
          path: i.path.join("."),
          message: i.message,
        })),
      },
      { status: 400 }
    );
  }
  console.error("API Error:", err);
  return NextResponse.json(
    { error: "サーバー内部でエラーが発生しました。時間をおいて再度お試しください。" },
    { status: 500 }
  );
}
