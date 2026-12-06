import { getDb } from "./client";

async function main() {
  const db = await getDb();
  const tables = await db.query<{ table_name: string }>(
    `SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' ORDER BY table_name`
  );
  const staffCount = await db.query<{ count: string }>(`SELECT COUNT(*)::text AS count FROM staff`);
  const userCount = await db.query<{ count: string }>(`SELECT COUNT(*)::text AS count FROM app_users`);
  const attCount = await db.query<{ count: string }>(
    `SELECT COUNT(*)::text AS count FROM attendance_types`
  );

  console.log(`DB Driver: ${db.driver}`);
  console.log(`Tables created: ${tables.rows.length}`);
  console.log(`Seeded users: ${userCount.rows[0].count}`);
  console.log(`Seeded staff: ${staffCount.rows[0].count}`);
  console.log(`Seeded attendance_types: ${attCount.rows[0].count}`);
  await db.close();
}

main().catch((err) => {
  console.error("DB初期化エラー:", err);
  process.exit(1);
});
