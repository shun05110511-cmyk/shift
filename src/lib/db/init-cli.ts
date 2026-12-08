import { getStore } from "./store";

async function main() {
  const store = await getStore();
  const counts = await store.read((r) => ({
    staff: r.all("staff").length,
    users: r.all("app_users").length,
    attendanceTypes: r.all("attendance_types").length,
  }));

  console.log(`DB Driver: ${store.driver}`);
  console.log(`Collections initialized: ${store.tableCount}`);
  console.log(`Seeded users: ${counts.users}`);
  console.log(`Seeded staff: ${counts.staff}`);
  console.log(`Seeded attendance_types: ${counts.attendanceTypes}`);
}

main().catch((err) => {
  console.error("DB初期化エラー:", err);
  process.exit(1);
});
