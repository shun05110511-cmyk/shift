import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  serverExternalPackages: ["@electric-sql/pglite", "pg", "exceljs", "firebase-admin"],
  outputFileTracingIncludes: {
    "/**": ["./supabase/migrations/0001_initial_schema.sql"],
  },
};

export default nextConfig;
