import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "月間シフト自動作成・管理システム",
  description:
    "希望休収集・勤務ルール管理・自動シフト作成・手動編集・Excel出力を一貫運用するWebアプリ",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="ja">
      <body className="min-h-screen bg-slate-50 text-slate-900 antialiased">
        {children}
      </body>
    </html>
  );
}
