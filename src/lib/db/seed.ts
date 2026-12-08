import type { DbClient } from "./client";
import { hashPassword } from "../auth/password";
import { DEFAULT_ROLE_PERMISSIONS } from "../auth/permissions";

/**
 * 初期シード投入（すべて架空データ・冪等実行）
 * 既に組織データが存在する場合は重複投入せずスキップする。
 */
export async function seedInitialData(db: DbClient): Promise<void> {
  const existingOrg = await db.query<{ id: string }>(
    `SELECT id FROM organizations WHERE code = $1 LIMIT 1`,
    ["aoba-sample-org"]
  );
  if (existingOrg.rows.length > 0) {
    return;
  }

  // 1. 組織・拠点（架空サンプル）
  const orgRes = await db.query<{ id: string }>(
    `INSERT INTO organizations (name, code, timezone, settings_json)
     VALUES ($1, $2, 'Asia/Tokyo', $3::jsonb)
     RETURNING id`,
    [
      "あおば接骨院グループ（架空サンプル）",
      "aoba-sample-org",
      JSON.stringify({ is_sample_data: true }),
    ]
  );
  const orgId = orgRes.rows[0].id;

  const worksiteRes = await db.query<{ id: string }>(
    `INSERT INTO worksites (organization_id, name, code, slot_interval_minutes, settings_json)
     VALUES ($1, $2, $3, 30, $4::jsonb)
     RETURNING id`,
    [
      orgId,
      "あおば接骨院 本院（サンプル）",
      "aoba-main",
      JSON.stringify({
        bands: {
          AM: { label: "AM", start_minute: 540, end_minute: 720 },
          MID: { label: "中行", start_minute: 720, end_minute: 900 },
          PM: { label: "PM", start_minute: 900, end_minute: 1080 },
        },
        note: "サンプル設定（管理画面から変更可能）",
      }),
    ]
  );
  const worksiteId = worksiteRes.rows[0].id;

  // 2. ロール定義（管理者 / シフト担当者 / スタッフ）
  const roleMap: Record<string, string> = {};
  const roleDefs = [
    {
      code: "admin",
      name: "管理者",
      description: "すべての機能・設定・権限管理を利用できます。",
      is_system_role: true,
      permissions: DEFAULT_ROLE_PERMISSIONS.admin,
    },
    {
      code: "shift_manager",
      name: "シフト担当者",
      description:
        "管理者から許可された範囲でシフト作成・調整・希望確認を行えます（権限変更可）。",
      is_system_role: true,
      permissions: DEFAULT_ROLE_PERMISSIONS.shift_manager,
    },
    {
      code: "staff",
      name: "スタッフ",
      description: "自分の希望入力・提出状況確認・公開シフト閲覧のみ利用できます。",
      is_system_role: true,
      permissions: DEFAULT_ROLE_PERMISSIONS.staff,
    },
  ];

  for (const r of roleDefs) {
    const res = await db.query<{ id: string }>(
      `INSERT INTO user_roles (organization_id, code, name, description, is_system_role, permissions)
       VALUES ($1, $2, $3, $4, $5, $6::jsonb)
       RETURNING id`,
      [orgId, r.code, r.name, r.description, r.is_system_role, JSON.stringify(r.permissions)]
    );
    roleMap[r.code] = res.rows[0].id;
  }

  // 3. 架空テストアカウント（ローカル検証用）
  const userMap: Record<string, string> = {};
  const userDefs = [
    {
      key: "admin",
      email: "admin@example.local",
      password: process.env.SEED_ADMIN_PASSWORD || "Admin1234!",
      display_name: "山田 太郎（院長・管理者）",
      role_code: "admin",
    },
    {
      key: "manager",
      email: "manager@example.local",
      password: process.env.SEED_MANAGER_PASSWORD || "Manager1234!",
      display_name: "佐藤 花子（シフト担当者）",
      role_code: "shift_manager",
    },
    {
      key: "staff1",
      email: "staff1@example.local",
      password: process.env.SEED_STAFF_PASSWORD || "Staff1234!",
      display_name: "鈴木 一郎（スタッフ）",
      role_code: "staff",
    },
    {
      key: "staff2",
      email: "staff2@example.local",
      password: process.env.SEED_STAFF_PASSWORD || "Staff1234!",
      display_name: "高橋 美咲（スタッフ）",
      role_code: "staff",
    },
  ];

  for (const u of userDefs) {
    const res = await db.query<{ id: string }>(
      `INSERT INTO app_users (organization_id, role_id, email, password_hash, display_name, is_active)
       VALUES ($1, $2, $3, $4, $5, TRUE)
       RETURNING id`,
      [orgId, roleMap[u.role_code], u.email, hashPassword(u.password), u.display_name]
    );
    userMap[u.key] = res.rows[0].id;
  }

  // 4. 資格・役割マスタ
  const skillMap: Record<string, string> = {};
  const skillDefs = [
    { category: "qualification", code: "judo_therapist", name: "柔道整復師" },
    { category: "qualification", code: "acupuncturist", name: "鍼灸師" },
    { category: "qualification", code: "physical_therapist", name: "理学療法士" },
    { category: "role", code: "reception", name: "受付担当" },
    { category: "role", code: "lecturer", name: "講座講師" },
    { category: "role", code: "shift_lead", name: "現場リーダー" },
  ];

  for (const sk of skillDefs) {
    const res = await db.query<{ id: string }>(
      `INSERT INTO skills (organization_id, category, code, name)
       VALUES ($1, $2, $3, $4)
       RETURNING id`,
      [orgId, sk.category, sk.code, sk.name]
    );
    skillMap[sk.code] = res.rows[0].id;
  }

  // 5. 架空スタッフ8名（在籍6名・休職1名・退職1名）
  const staffDefs = [
    {
      code: "STF-001",
      full_name: "山田 太郎",
      display_name: "山田",
      department: "施術部",
      job_title: "柔道整復師",
      role_title: "院長",
      hire_date: "2020-04-01",
      retire_date: null,
      status: "active",
      order: 10,
      user_key: "admin",
      skills: ["judo_therapist", "lecturer", "shift_lead"],
      workable_weekdays: [1, 2, 3, 4, 5, 6],
      fixed_holidays: [0],
      monthly_target: 21,
      monthly_max: 23,
      notes: "架空サンプル：院長・講座講師兼務",
    },
    {
      code: "STF-002",
      full_name: "佐藤 花子",
      display_name: "佐藤",
      department: "施術部",
      job_title: "柔道整復師",
      role_title: "副院長・シフト担当",
      hire_date: "2021-04-01",
      retire_date: null,
      status: "active",
      order: 20,
      user_key: "manager",
      skills: ["judo_therapist", "shift_lead"],
      workable_weekdays: [1, 2, 3, 4, 5, 6],
      fixed_holidays: [0],
      monthly_target: 20,
      monthly_max: 22,
      notes: "架空サンプル：シフト作成担当者",
    },
    {
      code: "STF-003",
      full_name: "鈴木 一郎",
      display_name: "鈴木",
      department: "施術部",
      job_title: "鍼灸師",
      role_title: "施術スタッフ",
      hire_date: "2022-06-01",
      retire_date: null,
      status: "active",
      order: 30,
      user_key: "staff1",
      skills: ["acupuncturist", "lecturer"],
      workable_weekdays: [1, 2, 3, 4, 5, 6],
      fixed_holidays: [0, 3],
      monthly_target: 18,
      monthly_max: 20,
      notes: "架空サンプル：水曜固定休設定例",
    },
    {
      code: "STF-004",
      full_name: "高橋 美咲",
      display_name: "高橋",
      department: "施術部",
      job_title: "柔道整復師",
      role_title: "施術スタッフ",
      hire_date: "2023-04-01",
      retire_date: null,
      status: "active",
      order: 40,
      user_key: "staff2",
      skills: ["judo_therapist"],
      workable_weekdays: [1, 2, 3, 4, 5],
      fixed_holidays: [0, 6],
      monthly_target: 18,
      monthly_max: 20,
      notes: "架空サンプル：土日勤務不可設定例",
    },
    {
      code: "STF-005",
      full_name: "田中 健太",
      display_name: "田中",
      department: "施術部",
      job_title: "理学療法士",
      role_title: "リハビリ担当",
      hire_date: "2023-10-01",
      retire_date: null,
      status: "active",
      order: 50,
      user_key: null,
      skills: ["physical_therapist"],
      workable_weekdays: [1, 2, 4, 5, 6],
      fixed_holidays: [0, 3],
      monthly_target: 16,
      monthly_max: 18,
      notes: "架空サンプル：非常勤・午前午後シフト対応",
    },
    {
      code: "STF-006",
      full_name: "伊藤 結衣",
      display_name: "伊藤",
      department: "受付・事務",
      job_title: "受付事務",
      role_title: "受付リーダー",
      hire_date: "2022-01-15",
      retire_date: null,
      status: "active",
      order: 60,
      user_key: null,
      skills: ["reception"],
      workable_weekdays: [1, 2, 3, 4, 5, 6],
      fixed_holidays: [0],
      monthly_target: 19,
      monthly_max: 21,
      notes: "架空サンプル：受付専任スタッフ",
    },
    {
      code: "STF-007",
      full_name: "渡辺 翔太",
      display_name: "渡辺",
      department: "施術部",
      job_title: "鍼灸師",
      role_title: "施術スタッフ",
      hire_date: "2021-09-01",
      retire_date: null,
      status: "leave",
      order: 70,
      user_key: null,
      skills: ["acupuncturist"],
      workable_weekdays: [1, 2, 3, 4, 5],
      fixed_holidays: [0, 6],
      monthly_target: 16,
      monthly_max: 18,
      notes: "架空サンプル：休職中（在籍履歴表示確認用）",
    },
    {
      code: "STF-008",
      full_name: "小林 彩香",
      display_name: "小林",
      department: "受付・事務",
      job_title: "受付事務",
      role_title: "受付スタッフ",
      hire_date: "2021-04-01",
      retire_date: "2026-09-30",
      status: "retired",
      order: 80,
      user_key: null,
      skills: ["reception"],
      workable_weekdays: [1, 2, 3, 4, 5],
      fixed_holidays: [0, 6],
      monthly_target: 15,
      monthly_max: 17,
      notes: "架空サンプル：退職済み（過去月シフト保全確認用）",
    },
  ];

  for (const st of staffDefs) {
    const staffRes = await db.query<{ id: string }>(
      `INSERT INTO staff (
         organization_id, worksite_id, user_id, staff_code, full_name, display_name,
         department, job_title, role_title, hire_date, retire_date, employment_status,
         display_order, notes
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)
       RETURNING id`,
      [
        orgId,
        worksiteId,
        st.user_key ? userMap[st.user_key] : null,
        st.code,
        st.full_name,
        st.display_name,
        st.department,
        st.job_title,
        st.role_title,
        st.hire_date,
        st.retire_date,
        st.status,
        st.order,
        st.notes,
      ]
    );
    const staffId = staffRes.rows[0].id;

    // 在籍履歴
    if (st.status === "leave") {
      await db.query(
        `INSERT INTO staff_employment_periods (staff_id, start_date, end_date, status, note)
         VALUES ($1, $2, '2026-10-31', 'active', '通常在籍'),
                ($1, '2026-11-01', NULL, 'leave', '休職期間（サンプル）')`,
        [staffId, st.hire_date]
      );
    } else if (st.status === "retired") {
      await db.query(
        `INSERT INTO staff_employment_periods (staff_id, start_date, end_date, status, note)
         VALUES ($1, $2, $3, 'active', '在籍期間'),
                ($1, $3, $3, 'retired', '退職（サンプル）')`,
        [staffId, st.hire_date, st.retire_date]
      );
    } else {
      await db.query(
        `INSERT INTO staff_employment_periods (staff_id, start_date, end_date, status, note)
         VALUES ($1, $2, NULL, 'active', '在籍中')`,
        [staffId, st.hire_date]
      );
    }

    // 個別勤務条件（適用開始日管理）
    await db.query(
      `INSERT INTO staff_contract_rules (
         staff_id, effective_from, workable_weekdays, fixed_holidays_json,
         standard_daily_minutes, monthly_work_days_target, monthly_work_days_max,
         monthly_holidays_min, max_consecutive_work_days, max_daily_minutes, max_weekly_minutes, notes
       ) VALUES ($1, $2, $3::jsonb, $4::jsonb, 480, $5, $6, 8, 5, 540, 2400, $7)`,
      [
        staffId,
        st.hire_date,
        JSON.stringify(st.workable_weekdays),
        JSON.stringify(st.fixed_holidays),
        st.monthly_target,
        st.monthly_max,
        "初期サンプル個別条件（管理画面で変更可）",
      ]
    );

    // 資格・役割付与
    for (const skCode of st.skills) {
      await db.query(
        `INSERT INTO staff_skills (staff_id, skill_id) VALUES ($1, $2)`,
        [staffId, skillMap[skCode]]
      );
    }
  }

  // 6. 初期14勤務区分（すべて管理画面で追加・編集・無効化可能）
  const attendanceMap: Record<string, string> = {};
  const attendanceDefs = [
    {
      code: "AM",
      name: "AM勤務",
      symbol: "AM",
      bg: "#BAE6FD",
      text: "#0C4A6E",
      start: 540,
      end: 720,
      brk: 0,
      dayMode: "half",
      dayVal: 0.5,
      timeMode: "actual",
      onsite: true,
      am: true,
      pm: false,
      mid: false,
      leave: false,
      prio: 10,
    },
    {
      code: "PM",
      name: "PM勤務",
      symbol: "PM",
      bg: "#FEF08A",
      text: "#713F12",
      start: 900,
      end: 1080,
      brk: 0,
      dayMode: "half",
      dayVal: 0.5,
      timeMode: "actual",
      onsite: true,
      am: false,
      pm: true,
      mid: false,
      leave: false,
      prio: 20,
    },
    {
      code: "MID",
      name: "中行勤務",
      symbol: "中行",
      bg: "#E5E7EB",
      text: "#1F2937",
      start: 720,
      end: 900,
      brk: 0,
      dayMode: "half",
      dayVal: 0.5,
      timeMode: "actual",
      onsite: true,
      am: false,
      pm: false,
      mid: true,
      leave: false,
      prio: 30,
    },
    {
      code: "FULL",
      name: "終日勤務",
      symbol: "○",
      bg: "#DBEAFE",
      text: "#1E3A8A",
      start: 540,
      end: 1080,
      brk: 60,
      dayMode: "full",
      dayVal: 1.0,
      timeMode: "actual",
      onsite: true,
      am: true,
      pm: true,
      mid: true,
      leave: false,
      prio: 40,
    },
    {
      code: "OFF",
      name: "休み",
      symbol: "×",
      bg: "#FFFFFF",
      text: "#6B7280",
      start: null,
      end: null,
      brk: 0,
      dayMode: "none",
      dayVal: 0.0,
      timeMode: "none",
      onsite: false,
      am: false,
      pm: false,
      mid: false,
      leave: true,
      prio: 50,
    },
    {
      code: "REQ_OFF",
      name: "希望休",
      symbol: "希休",
      bg: "#FBCFE8",
      text: "#831843",
      start: null,
      end: null,
      brk: 0,
      dayMode: "none",
      dayVal: 0.0,
      timeMode: "none",
      onsite: false,
      am: false,
      pm: false,
      mid: false,
      leave: true,
      prio: 60,
    },
    {
      code: "PAID_LEAVE",
      name: "有給休暇",
      symbol: "有休",
      bg: "#BBF7D0",
      text: "#14532D",
      start: null,
      end: null,
      brk: 0,
      dayMode: "none",
      dayVal: 0.0,
      timeMode: "none",
      onsite: false,
      am: false,
      pm: false,
      mid: false,
      leave: true,
      prio: 70,
    },
    {
      code: "DEEMED_WORK",
      name: "出勤扱い",
      symbol: "出扱",
      bg: "#E9D5FF",
      text: "#581C87",
      start: 540,
      end: 1080,
      brk: 60,
      dayMode: "full",
      dayVal: 1.0,
      timeMode: "actual",
      onsite: false,
      am: false,
      pm: false,
      mid: false,
      leave: false,
      prio: 80,
    },
    {
      code: "LECTURE",
      name: "講座",
      symbol: "講座",
      bg: "#FED7AA",
      text: "#7C2D12",
      start: 780,
      end: 960,
      brk: 0,
      dayMode: "full",
      dayVal: 1.0,
      timeMode: "actual",
      onsite: false,
      am: false,
      pm: false,
      mid: false,
      leave: false,
      prio: 90,
    },
    {
      code: "TRAINING",
      name: "研修",
      symbol: "研修",
      bg: "#FDE68A",
      text: "#78350F",
      start: 540,
      end: 1020,
      brk: 60,
      dayMode: "full",
      dayVal: 1.0,
      timeMode: "actual",
      onsite: false,
      am: false,
      pm: false,
      mid: false,
      leave: false,
      prio: 100,
    },
    {
      code: "CONFERENCE",
      name: "学会",
      symbol: "学会",
      bg: "#C7D2FE",
      text: "#312E81",
      start: 540,
      end: 1020,
      brk: 60,
      dayMode: "full",
      dayVal: 1.0,
      timeMode: "actual",
      onsite: false,
      am: false,
      pm: false,
      mid: false,
      leave: false,
      prio: 110,
    },
    {
      code: "BUSINESS_TRIP",
      name: "出張",
      symbol: "出張",
      bg: "#DDD6FE",
      text: "#4C1D95",
      start: 540,
      end: 1080,
      brk: 60,
      dayMode: "full",
      dayVal: 1.0,
      timeMode: "actual",
      onsite: false,
      am: false,
      pm: false,
      mid: false,
      leave: false,
      prio: 120,
    },
    {
      code: "MEETING",
      name: "院内会議",
      symbol: "会議",
      bg: "#CCFBF1",
      text: "#134E4A",
      start: 720,
      end: 780,
      brk: 0,
      dayMode: "custom",
      dayVal: 0.25,
      timeMode: "actual",
      onsite: false,
      am: false,
      pm: false,
      mid: false,
      leave: false,
      prio: 130,
    },
    {
      code: "OTHER",
      name: "その他",
      symbol: "他",
      bg: "#F3F4F6",
      text: "#374151",
      start: null,
      end: null,
      brk: 0,
      dayMode: "none",
      dayVal: 0.0,
      timeMode: "actual",
      onsite: false,
      am: false,
      pm: false,
      mid: false,
      leave: false,
      prio: 140,
    },
  ];

  for (const a of attendanceDefs) {
    const res = await db.query<{ id: string }>(
      `INSERT INTO attendance_types (
         worksite_id, code, name, excel_symbol, bg_color, text_color,
         default_start_minute, default_end_minute, default_break_minutes,
         work_day_count_mode, work_day_count_value, work_time_count_mode,
         counts_onsite, counts_am, counts_pm, counts_mid, is_leave_type, display_priority
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18)
       RETURNING id`,
      [
        worksiteId,
        a.code,
        a.name,
        a.symbol,
        a.bg,
        a.text,
        a.start,
        a.end,
        a.brk,
        a.dayMode,
        a.dayVal,
        a.timeMode,
        a.onsite,
        a.am,
        a.pm,
        a.mid,
        a.leave,
        a.prio,
      ]
    );
    attendanceMap[a.code] = res.rows[0].id;
  }

  // 7. サンプル勤務テンプレート（複数時間帯併用含む）
  const tplFull = await db.query<{ id: string }>(
    `INSERT INTO shift_templates (worksite_id, code, name, primary_attendance_type_id, description)
     VALUES ($1, 'TPL_FULL_STD', '終日標準勤務（09:00-18:00 休憩60分）', $2, 'サンプルテンプレート（管理画面で変更可）')
     RETURNING id`,
    [worksiteId, attendanceMap["FULL"]]
  );
  await db.query(
    `INSERT INTO template_segments (shift_template_id, attendance_type_id, start_minute, end_minute, break_minutes, counts_onsite_override, sort_order)
     VALUES ($1, $2, 540, 720, 0, TRUE, 1),
            ($1, $3, 780, 1080, 0, TRUE, 2)`,
    [tplFull.rows[0].id, attendanceMap["AM"], attendanceMap["PM"]]
  );

  const tplMixed = await db.query<{ id: string }>(
    `INSERT INTO shift_templates (worksite_id, code, name, primary_attendance_type_id, description)
     VALUES ($1, 'TPL_CLINIC_LECTURE', '院内勤務＋午後講座（勤務8h／院内5h／講座3h）', $2, '複数勤務区分併用のサンプル')
     RETURNING id`,
    [worksiteId, attendanceMap["LECTURE"]]
  );
  await db.query(
    `INSERT INTO template_segments (shift_template_id, attendance_type_id, start_minute, end_minute, break_minutes, counts_onsite_override, sort_order)
     VALUES ($1, $2, 540, 720, 0, TRUE, 1),
            ($1, $3, 780, 960, 0, FALSE, 2),
            ($1, $4, 960, 1080, 0, TRUE, 3)`,
    [tplMixed.rows[0].id, attendanceMap["AM"], attendanceMap["LECTURE"], attendanceMap["PM"]]
  );

  // 8. 初期共通ルールセット＆リビジョン（すべて変更可能なサンプル値）
  const ruleSetRes = await db.query<{ id: string }>(
    `INSERT INTO rule_sets (worksite_id, scope, name, description)
     VALUES ($1, 'common', '標準共通勤務ルール（サンプル）', '就業規則に合わせて管理画面から数値を設定してください')
     RETURNING id`,
    [worksiteId]
  );
  await db.query(
    `INSERT INTO rule_revisions (
       rule_set_id, revision_no, effective_from, hard_constraints_json, soft_weights_json, notes, created_by_user_id
     ) VALUES ($1, 1, '2026-01-01', $2::jsonb, $3::jsonb, $4, $5)`,
    [
      ruleSetRes.rows[0].id,
      JSON.stringify({
        min_daily_headcount: 2,
        recommended_daily_headcount: 3,
        max_daily_minutes: 540,
        max_weekly_minutes: 2400,
        monthly_work_days_min: 16,
        monthly_work_days_max: 23,
        monthly_holidays_min: 8,
        max_consecutive_work_days: 5,
        min_rest_interval_minutes: 660,
        treat_regular_day_off_request_as_hard: false,
        note: "初期サンプル値（法的基準ではなく管理者が就業規則に基づき設定する項目）",
      }),
      JSON.stringify({
        day_off_request_penalty: 1000,
        work_preference_penalty: 400,
        recommended_headcount_shortage_penalty: 300,
        monthly_days_deviation_penalty: 200,
        weekend_fairness_penalty: 150,
        consecutive_work_penalty: 120,
        band_fairness_penalty: 100,
        workload_concentration_penalty: 80,
      }),
      "フェーズ1 初期シード作成",
      userMap["admin"],
    ]
  );

  // 8-2. サンプル曜日別・時間帯別必要人数（すべて管理画面で編集・削除可能）
  const sampleStaffing = [
    // 日曜は休診サンプル（必要人数0名・管理画面からいつでも変更可能）
    { scope: "weekday", dow: 0, band: "ALL", s: null, e: null, min: 0, rec: 0, skill: null, sc: 0 },
    { scope: "weekday", dow: 1, band: "AM", s: null, e: null, min: 3, rec: 3, skill: "judo_therapist", sc: 1 },
    { scope: "weekday", dow: 1, band: "PM", s: null, e: null, min: 2, rec: 3, skill: "judo_therapist", sc: 1 },
    { scope: "weekday", dow: 2, band: "AM", s: null, e: null, min: 2, rec: 3, skill: "judo_therapist", sc: 1 },
    { scope: "weekday", dow: 2, band: "PM", s: null, e: null, min: 3, rec: 3, skill: "judo_therapist", sc: 1 },
    { scope: "weekday", dow: 3, band: "AM", s: null, e: null, min: 2, rec: 2, skill: "judo_therapist", sc: 1 },
    { scope: "weekday", dow: 3, band: "PM", s: null, e: null, min: 2, rec: 2, skill: "judo_therapist", sc: 1 },
    { scope: "weekday", dow: 4, band: "AM", s: null, e: null, min: 3, rec: 3, skill: "judo_therapist", sc: 1 },
    { scope: "weekday", dow: 4, band: "PM", s: null, e: null, min: 3, rec: 3, skill: "judo_therapist", sc: 1 },
    { scope: "weekday", dow: 5, band: "AM", s: null, e: null, min: 2, rec: 3, skill: "judo_therapist", sc: 1 },
    { scope: "weekday", dow: 5, band: "PM", s: null, e: null, min: 2, rec: 3, skill: "judo_therapist", sc: 1 },
    { scope: "weekday", dow: 6, band: "AM", s: null, e: null, min: 2, rec: 3, skill: "judo_therapist", sc: 1 },
    // 平日（月〜金）の時間帯別必要人数サンプル（日曜休診・土曜AMのみと整合）
    { scope: "time_slot", dow: 1, band: "CUSTOM", s: 540, e: 720, min: 2, rec: 3, skill: null, sc: 0 },
    { scope: "time_slot", dow: 1, band: "CUSTOM", s: 900, e: 1080, min: 2, rec: 3, skill: null, sc: 0 },
    { scope: "time_slot", dow: 2, band: "CUSTOM", s: 540, e: 720, min: 2, rec: 3, skill: null, sc: 0 },
    { scope: "time_slot", dow: 2, band: "CUSTOM", s: 900, e: 1080, min: 2, rec: 3, skill: null, sc: 0 },
    { scope: "time_slot", dow: 4, band: "CUSTOM", s: 720, e: 900, min: 2, rec: 2, skill: null, sc: 0 },
    { scope: "time_slot", dow: 5, band: "CUSTOM", s: 540, e: 720, min: 2, rec: 3, skill: null, sc: 0 },
  ];
  for (const r of sampleStaffing) {
    await db.query(
      `INSERT INTO staffing_requirements (
         worksite_id, scope, day_of_week, band_code, start_minute, end_minute,
         min_headcount, recommended_headcount, required_skill_id, required_skill_count, is_hard
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,TRUE)`,
      [
        worksiteId,
        r.scope,
        r.dow,
        r.band,
        r.s,
        r.e,
        r.min,
        r.rec,
        r.skill ? skillMap[r.skill] : null,
        r.sc,
      ]
    );
  }

  // 8-3. サンプル希望受付期間（2027年1月・受付中）＆架空希望申請
  const winRes = await db.query<{ id: string }>(
    `INSERT INTO request_windows (
       worksite_id, target_year, target_month, title, open_at, close_at,
       max_day_off_requests, allowed_request_types,
       allow_post_deadline_change_request, unsubmitted_policy, status, created_by_user_id
     ) VALUES (
       $1, 2027, 1, '2027年1月 シフト希望受付（サンプル）',
       '2026-12-01T00:00:00Z'::timestamptz, '2026-12-25T15:00:00Z'::timestamptz,
       4, $2::jsonb, TRUE, 'warn_and_allow', 'open', $3
     ) RETURNING id`,
    [
      worksiteId,
      JSON.stringify([
        "day_off",
        "unavailable_all_day",
        "prefer_work",
        "prefer_am",
        "prefer_pm",
        "prefer_full",
        "unavailable_am",
        "unavailable_pm",
        "available_time_window_only",
        "paid_leave",
      ]),
      userMap["admin"],
    ]
  );
  const sampleWindowId = winRes.rows[0].id;

  const staffIdLookup = await db.query<{ id: string; staff_code: string }>(
    `SELECT id, staff_code FROM staff WHERE organization_id = $1`,
    [orgId]
  );
  const stfIdByCode = new Map(staffIdLookup.rows.map((r) => [r.staff_code, r.id]));
  const stf3 = stfIdByCode.get("STF-003");
  const stf4 = stfIdByCode.get("STF-004");

  if (stf3 && stf4) {
    await db.query(
      `INSERT INTO availability_requests (
         request_window_id, staff_id, target_date, request_type, priority_mode,
         status, reason, submitted_by_user_id, submitted_at
       ) VALUES
         ($1, $2, '2027-01-12', 'day_off', 'soft_preferred', 'submitted', '家族の予定のため（サンプル）', $4, NOW()),
         ($1, $2, '2027-01-15', 'paid_leave', 'hard_mandatory', 'approved', '有給消化（サンプル）', $4, NOW()),
         ($1, $3, '2027-01-12', 'day_off', 'soft_preferred', 'submitted', '私用のため（他スタッフ非公開理由）', $5, NOW()),
         ($1, $3, '2027-01-18', 'prefer_am', 'soft_preferred', 'draft', '', $5, NULL)`,
      [sampleWindowId, stf3, stf4, userMap["staff1"], userMap["staff2"]]
    );
  }

  // 8-4. サンプル特別予定（講座・研修：複数スタッフ・現場人数外・固定予定）
  const stf1 = stfIdByCode.get("STF-001");
  const stf2 = stfIdByCode.get("STF-002");
  if (stf1 && stf2 && stf3) {
    const ev1 = await db.query<{ id: string }>(
      `INSERT INTO events (
         worksite_id, title, target_date, start_minute, end_minute, location,
         attendance_type_id, counts_as_attendance, counts_work_time, counts_onsite,
         is_fixed, notes, created_by_user_id
       ) VALUES (
         $1, '地域向け運動療法講座（サンプル）', '2027-01-15', 780, 960, '地域交流センター 2F',
         $2, TRUE, TRUE, FALSE, TRUE, '勤務扱い・院内現場人数外。鈴木の承認済み有休との競合検知デモ付き', $3
       ) RETURNING id`,
      [worksiteId, attendanceMap["LECTURE"], userMap["admin"]]
    );
    await db.query(
      `INSERT INTO event_staff_assignments (event_id, staff_id, role_note, is_fixed)
       VALUES ($1, $2, 'メイン講師', TRUE), ($1, $3, '実技補助', TRUE)`,
      [ev1.rows[0].id, stf1, stf3]
    );

    const ev2 = await db.query<{ id: string }>(
      `INSERT INTO events (
         worksite_id, title, target_date, start_minute, end_minute, location,
         attendance_type_id, counts_as_attendance, counts_work_time, counts_onsite,
         is_fixed, notes, created_by_user_id
       ) VALUES (
         $1, '柔道整復技術研修（外部・サンプル）', '2027-01-21', 540, 1020, '東京研修会場',
         $2, TRUE, TRUE, FALSE, TRUE, '終日研修・出勤扱い・現場人数外', $3
       ) RETURNING id`,
      [worksiteId, attendanceMap["TRAINING"], userMap["admin"]]
    );
    await db.query(
      `INSERT INTO event_staff_assignments (event_id, staff_id, role_note, is_fixed)
       VALUES ($1, $2, '受講者', TRUE)`,
      [ev2.rows[0].id, stf2]
    );
  }

  // 8-5. 過去月シフト確定版（2026年9月：退職済みスタッフSTF-008の過去データ保全サンプル）
  const stf8 = stfIdByCode.get("STF-008");
  if (stf1 && stf3 && stf8) {
    const pastMonthRes = await db.query<{ id: string }>(
      `INSERT INTO schedule_months (worksite_id, year, month, status)
       VALUES ($1, 2026, 9, 'published') RETURNING id`,
      [worksiteId]
    );
    const pastVerRes = await db.query<{ id: string }>(
      `INSERT INTO schedule_versions (
         schedule_month_id, version_no, label, status, is_finalized, is_published,
         finalized_at, finalized_by_user_id, created_by_user_id
       ) VALUES ($1, 1, '確定版（過去月サンプル）', 'finalized', TRUE, TRUE, NOW(), $2, $2)
       RETURNING id`,
      [pastMonthRes.rows[0].id, userMap["admin"]]
    );
    const pastVerId = pastVerRes.rows[0].id;
    await db.query(
      `UPDATE schedule_months SET published_version_id = $1 WHERE id = $2`,
      [pastVerId, pastMonthRes.rows[0].id]
    );

    const pastSamplePairs = [
      { sid: stf1, date: "2026-09-01", code: "FULL" },
      { sid: stf3, date: "2026-09-01", code: "AM" },
      { sid: stf8, date: "2026-09-01", code: "FULL" },
      { sid: stf8, date: "2026-09-30", code: "FULL" },
    ];
    for (const p of pastSamplePairs) {
      const aId = attendanceMap[p.code];
      const daRes = await db.query<{ id: string }>(
        `INSERT INTO daily_assignments (
           schedule_version_id, staff_id, target_date, primary_attendance_type_id,
           display_symbol, is_locked, source, note
         ) VALUES ($1,$2,$3,$4,$5,TRUE,'manual','過去確定シフト')
         RETURNING id`,
        [pastVerId, p.sid, p.date, aId, p.code === "FULL" ? "○" : "AM"]
      );
      await db.query(
        `INSERT INTO assignment_segments (
           daily_assignment_id, attendance_type_id, start_minute, end_minute,
           break_minutes, counts_work_day, counts_work_time, counts_onsite,
           counts_am, counts_pm, counts_mid, is_locked
         ) VALUES ($1,$2,$3,$4,$5,TRUE,TRUE,TRUE,$6,$7,$8,TRUE)`,
        [
          daRes.rows[0].id,
          aId,
          540,
          p.code === "FULL" ? 1080 : 720,
          p.code === "FULL" ? 60 : 0,
          true,
          p.code === "FULL",
          p.code === "FULL",
        ]
      );
    }
  }

  // 9. 既定Excel出力プロファイル（A3横）
  await db.query(
    `INSERT INTO export_profiles (worksite_id, name, paper_size, orientation, max_staff_per_page, include_gross_headcount_col, is_default)
     VALUES ($1, '標準A3横レイアウト', 'A3', 'landscape', 14, FALSE, TRUE),
            ($1, 'A4横コンパクトレイアウト', 'A4', 'landscape', 9, FALSE, FALSE)`,
    [worksiteId]
  );

  // 10. 初期監査ログ
  await db.query(
    `INSERT INTO audit_logs (organization_id, actor_user_id, action, entity_type, summary)
     VALUES ($1, $2, 'system.seed', 'organization', 'フェーズ1初期データベースおよび架空サンプルデータを初期化しました')`,
    [orgId, userMap["admin"]]
  );
}
