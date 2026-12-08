import { hashPassword } from "../auth/password";
import { DEFAULT_ROLE_PERMISSIONS } from "../auth/permissions";
import type { StoreTx } from "./store";

/**
 * 全29コレクション初期シード（すべて架空サンプルデータ・冪等実行）
 */
export function seedStoreData(tx: StoreTx): void {
  if (tx.find("organizations", (o) => o.code === "aoba-sample-org")) {
    return;
  }

  const now = new Date().toISOString();

  // 1. 組織・拠点
  const org = tx.insert("organizations", {
    name: "あおば接骨院グループ（架空サンプル）",
    code: "aoba-sample-org",
    timezone: "Asia/Tokyo",
    settings_json: { is_sample_data: true },
  });

  const worksite = tx.insert("worksites", {
    organization_id: org.id,
    name: "あおば接骨院 本院（サンプル）",
    code: "aoba-main",
    slot_interval_minutes: 30,
    is_active: true,
    settings_json: {
      bands: {
        AM: { label: "AM", start_minute: 540, end_minute: 720 },
        MID: { label: "中行", start_minute: 720, end_minute: 900 },
        PM: { label: "PM", start_minute: 900, end_minute: 1080 },
      },
      note: "サンプル設定（管理画面から変更可能）",
    },
  });

  // 2. ロール定義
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
    const rec = tx.insert("user_roles", {
      organization_id: org.id,
      code: r.code,
      name: r.name,
      description: r.description,
      is_system_role: r.is_system_role,
      permissions: [...r.permissions],
      lock_version: 1,
    });
    roleMap[r.code] = rec.id;
  }

  // 3. 架空アカウント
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
    const rec = tx.insert("app_users", {
      organization_id: org.id,
      role_id: roleMap[u.role_code],
      email: u.email,
      password_hash: hashPassword(u.password),
      display_name: u.display_name,
      is_active: true,
      last_login_at: null,
    });
    userMap[u.key] = rec.id;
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
    const rec = tx.insert("skills", {
      organization_id: org.id,
      category: sk.category,
      code: sk.code,
      name: sk.name,
      is_active: true,
    });
    skillMap[sk.code] = rec.id;
  }

  // 5. 架空スタッフ8名
  const stfIdByCode = new Map<string, string>();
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
    const staffRec = tx.insert("staff", {
      organization_id: org.id,
      worksite_id: worksite.id,
      user_id: st.user_key ? userMap[st.user_key] : null,
      staff_code: st.code,
      full_name: st.full_name,
      display_name: st.display_name,
      department: st.department,
      job_title: st.job_title,
      role_title: st.role_title,
      hire_date: st.hire_date,
      retire_date: st.retire_date,
      employment_status: st.status,
      display_order: st.order,
      notes: st.notes,
      lock_version: 1,
    });
    stfIdByCode.set(st.code, staffRec.id);

    if (st.status === "leave") {
      tx.insert("staff_employment_periods", {
        staff_id: staffRec.id,
        start_date: st.hire_date,
        end_date: "2026-10-31",
        status: "active",
        note: "通常在籍",
      });
      tx.insert("staff_employment_periods", {
        staff_id: staffRec.id,
        start_date: "2026-11-01",
        end_date: null,
        status: "leave",
        note: "休職期間（サンプル）",
      });
    } else if (st.status === "retired") {
      tx.insert("staff_employment_periods", {
        staff_id: staffRec.id,
        start_date: st.hire_date,
        end_date: st.retire_date,
        status: "active",
        note: "在籍期間",
      });
      tx.insert("staff_employment_periods", {
        staff_id: staffRec.id,
        start_date: st.retire_date,
        end_date: st.retire_date,
        status: "retired",
        note: "退職（サンプル）",
      });
    } else {
      tx.insert("staff_employment_periods", {
        staff_id: staffRec.id,
        start_date: st.hire_date,
        end_date: null,
        status: "active",
        note: "在籍中",
      });
    }

    tx.insert("staff_contract_rules", {
      staff_id: staffRec.id,
      effective_from: st.hire_date,
      effective_to: null,
      workable_weekdays: st.workable_weekdays,
      fixed_holidays_json: st.fixed_holidays,
      workable_time_windows_json: {},
      standard_daily_minutes: 480,
      monthly_work_days_min: null,
      monthly_work_days_target: st.monthly_target,
      monthly_work_days_max: st.monthly_max,
      monthly_holidays_min: 8,
      max_consecutive_work_days: 5,
      max_daily_minutes: 540,
      max_weekly_minutes: 2400,
      allowed_attendance_type_ids: [],
      special_restrictions_json: {},
      notes: "初期サンプル個別条件（管理画面で変更可）",
      lock_version: 1,
    });

    for (const skCode of st.skills) {
      tx.insert("staff_skills", {
        staff_id: staffRec.id,
        skill_id: skillMap[skCode],
      });
    }
  }

  // 6. 初期14勤務区分
  const attendanceMap: Record<string, string> = {};
  const attendanceDefs = [
    { code: "AM", name: "AM勤務", symbol: "AM", bg: "#BAE6FD", text: "#0C4A6E", start: 540, end: 720, brk: 0, dayMode: "half", dayVal: 0.5, timeMode: "actual", onsite: true, am: true, pm: false, mid: false, leave: false, prio: 10 },
    { code: "PM", name: "PM勤務", symbol: "PM", bg: "#FEF08A", text: "#713F12", start: 900, end: 1080, brk: 0, dayMode: "half", dayVal: 0.5, timeMode: "actual", onsite: true, am: false, pm: true, mid: false, leave: false, prio: 20 },
    { code: "MID", name: "中行勤務", symbol: "中行", bg: "#E5E7EB", text: "#1F2937", start: 720, end: 900, brk: 0, dayMode: "half", dayVal: 0.5, timeMode: "actual", onsite: true, am: false, pm: false, mid: true, leave: false, prio: 30 },
    { code: "FULL", name: "終日勤務", symbol: "○", bg: "#DBEAFE", text: "#1E3A8A", start: 540, end: 1080, brk: 60, dayMode: "full", dayVal: 1.0, timeMode: "actual", onsite: true, am: true, pm: true, mid: true, leave: false, prio: 40 },
    { code: "OFF", name: "休み", symbol: "×", bg: "#FFFFFF", text: "#6B7280", start: null, end: null, brk: 0, dayMode: "none", dayVal: 0.0, timeMode: "none", onsite: false, am: false, pm: false, mid: false, leave: true, prio: 50 },
    { code: "REQ_OFF", name: "希望休", symbol: "希休", bg: "#FBCFE8", text: "#831843", start: null, end: null, brk: 0, dayMode: "none", dayVal: 0.0, timeMode: "none", onsite: false, am: false, pm: false, mid: false, leave: true, prio: 60 },
    { code: "PAID_LEAVE", name: "有給休暇", symbol: "有休", bg: "#BBF7D0", text: "#14532D", start: null, end: null, brk: 0, dayMode: "none", dayVal: 0.0, timeMode: "none", onsite: false, am: false, pm: false, mid: false, leave: true, prio: 70 },
    { code: "DEEMED_WORK", name: "出勤扱い", symbol: "出扱", bg: "#E9D5FF", text: "#581C87", start: 540, end: 1080, brk: 60, dayMode: "full", dayVal: 1.0, timeMode: "actual", onsite: false, am: false, pm: false, mid: false, leave: false, prio: 80 },
    { code: "LECTURE", name: "講座", symbol: "講座", bg: "#FED7AA", text: "#7C2D12", start: 780, end: 960, brk: 0, dayMode: "full", dayVal: 1.0, timeMode: "actual", onsite: false, am: false, pm: false, mid: false, leave: false, prio: 90 },
    { code: "TRAINING", name: "研修", symbol: "研修", bg: "#FDE68A", text: "#78350F", start: 540, end: 1020, brk: 60, dayMode: "full", dayVal: 1.0, timeMode: "actual", onsite: false, am: false, pm: false, mid: false, leave: false, prio: 100 },
    { code: "CONFERENCE", name: "学会", symbol: "学会", bg: "#C7D2FE", text: "#312E81", start: 540, end: 1020, brk: 60, dayMode: "full", dayVal: 1.0, timeMode: "actual", onsite: false, am: false, pm: false, mid: false, leave: false, prio: 110 },
    { code: "BUSINESS_TRIP", name: "出張", symbol: "出張", bg: "#DDD6FE", text: "#4C1D95", start: 540, end: 1080, brk: 60, dayMode: "full", dayVal: 1.0, timeMode: "actual", onsite: false, am: false, pm: false, mid: false, leave: false, prio: 120 },
    { code: "MEETING", name: "院内会議", symbol: "会議", bg: "#CCFBF1", text: "#134E4A", start: 720, end: 780, brk: 0, dayMode: "custom", dayVal: 0.25, timeMode: "actual", onsite: false, am: false, pm: false, mid: false, leave: false, prio: 130 },
    { code: "OTHER", name: "その他", symbol: "他", bg: "#F3F4F6", text: "#374151", start: null, end: null, brk: 0, dayMode: "none", dayVal: 0.0, timeMode: "actual", onsite: false, am: false, pm: false, mid: false, leave: false, prio: 140 },
  ];
  for (const a of attendanceDefs) {
    const rec = tx.insert("attendance_types", {
      worksite_id: worksite.id,
      code: a.code,
      name: a.name,
      excel_symbol: a.symbol,
      bg_color: a.bg,
      text_color: a.text,
      default_start_minute: a.start,
      default_end_minute: a.end,
      default_break_minutes: a.brk,
      work_day_count_mode: a.dayMode,
      work_day_count_value: a.dayVal,
      work_time_count_mode: a.timeMode,
      counts_onsite: a.onsite,
      counts_am: a.am,
      counts_pm: a.pm,
      counts_mid: a.mid,
      is_leave_type: a.leave,
      display_priority: a.prio,
      is_active: true,
    });
    attendanceMap[a.code] = rec.id;
  }

  // 7. サンプル勤務テンプレート
  const tplFull = tx.insert("shift_templates", {
    worksite_id: worksite.id,
    code: "TPL_FULL_STD",
    name: "終日標準勤務（09:00-18:00 休憩60分）",
    primary_attendance_type_id: attendanceMap["FULL"],
    description: "サンプルテンプレート（管理画面で変更可）",
    is_active: true,
  });
  tx.insert("template_segments", {
    shift_template_id: tplFull.id,
    attendance_type_id: attendanceMap["AM"],
    start_minute: 540,
    end_minute: 720,
    break_minutes: 0,
    counts_onsite_override: true,
    sort_order: 1,
  });
  tx.insert("template_segments", {
    shift_template_id: tplFull.id,
    attendance_type_id: attendanceMap["PM"],
    start_minute: 780,
    end_minute: 1080,
    break_minutes: 0,
    counts_onsite_override: true,
    sort_order: 2,
  });

  const tplMixed = tx.insert("shift_templates", {
    worksite_id: worksite.id,
    code: "TPL_CLINIC_LECTURE",
    name: "院内勤務＋午後講座（勤務8h／院内5h／講座3h）",
    primary_attendance_type_id: attendanceMap["LECTURE"],
    description: "複数勤務区分併用のサンプル",
    is_active: true,
  });
  tx.insert("template_segments", {
    shift_template_id: tplMixed.id,
    attendance_type_id: attendanceMap["AM"],
    start_minute: 540,
    end_minute: 720,
    break_minutes: 0,
    counts_onsite_override: true,
    sort_order: 1,
  });
  tx.insert("template_segments", {
    shift_template_id: tplMixed.id,
    attendance_type_id: attendanceMap["LECTURE"],
    start_minute: 780,
    end_minute: 960,
    break_minutes: 0,
    counts_onsite_override: false,
    sort_order: 2,
  });
  tx.insert("template_segments", {
    shift_template_id: tplMixed.id,
    attendance_type_id: attendanceMap["PM"],
    start_minute: 960,
    end_minute: 1080,
    break_minutes: 0,
    counts_onsite_override: true,
    sort_order: 3,
  });

  // 8. 共通ルールセット＆リビジョン
  const ruleSet = tx.insert("rule_sets", {
    worksite_id: worksite.id,
    scope: "common",
    name: "標準共通勤務ルール（サンプル）",
    description: "就業規則に合わせて管理画面から数値を設定してください",
    is_active: true,
    lock_version: 1,
  });
  tx.insert("rule_revisions", {
    rule_set_id: ruleSet.id,
    revision_no: 1,
    effective_from: "2026-01-01",
    effective_to: null,
    hard_constraints_json: {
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
    },
    soft_weights_json: {
      day_off_request_penalty: 1000,
      work_preference_penalty: 400,
      recommended_headcount_shortage_penalty: 300,
      monthly_days_deviation_penalty: 200,
      weekend_fairness_penalty: 150,
      consecutive_work_penalty: 120,
      band_fairness_penalty: 100,
      workload_concentration_penalty: 80,
    },
    notes: "フェーズ1 初期シード作成",
    created_by_user_id: userMap["admin"],
  });

  // 8-2. 曜日別・時間帯別必要人数（日曜0名明示）
  const sampleStaffing = [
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
    { scope: "time_slot", dow: 1, band: "CUSTOM", s: 540, e: 720, min: 2, rec: 3, skill: null, sc: 0 },
    { scope: "time_slot", dow: 1, band: "CUSTOM", s: 900, e: 1080, min: 2, rec: 3, skill: null, sc: 0 },
    { scope: "time_slot", dow: 2, band: "CUSTOM", s: 540, e: 720, min: 2, rec: 3, skill: null, sc: 0 },
    { scope: "time_slot", dow: 2, band: "CUSTOM", s: 900, e: 1080, min: 2, rec: 3, skill: null, sc: 0 },
    { scope: "time_slot", dow: 4, band: "CUSTOM", s: 720, e: 900, min: 2, rec: 2, skill: null, sc: 0 },
    { scope: "time_slot", dow: 5, band: "CUSTOM", s: 540, e: 720, min: 2, rec: 3, skill: null, sc: 0 },
  ];
  for (const r of sampleStaffing) {
    tx.insert("staffing_requirements", {
      worksite_id: worksite.id,
      scope: r.scope,
      day_of_week: r.dow,
      target_date: null,
      band_code: r.band,
      start_minute: r.s,
      end_minute: r.e,
      min_headcount: r.min,
      recommended_headcount: r.rec,
      required_skill_id: r.skill ? skillMap[r.skill] : null,
      required_skill_count: r.sc,
      is_hard: true,
      is_active: true,
      notes: "",
    });
  }

  // 8-3. サンプル希望受付期間（2027年1月・受付中）
  const win = tx.insert("request_windows", {
    worksite_id: worksite.id,
    target_year: 2027,
    target_month: 1,
    title: "2027年1月 シフト希望受付（サンプル）",
    open_at: "2026-12-01T00:00:00.000Z",
    close_at: "2026-12-25T15:00:00.000Z",
    target_staff_ids: [],
    max_day_off_requests: 4,
    allowed_request_types: [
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
    ],
    allow_post_deadline_change_request: true,
    unsubmitted_policy: "warn_and_allow",
    status: "open",
    created_by_user_id: userMap["admin"],
    lock_version: 1,
  });

  const stf1 = stfIdByCode.get("STF-001")!;
  const stf2 = stfIdByCode.get("STF-002")!;
  const stf3 = stfIdByCode.get("STF-003")!;
  const stf4 = stfIdByCode.get("STF-004")!;
  const stf8 = stfIdByCode.get("STF-008")!;

  tx.insert("availability_requests", {
    request_window_id: win.id,
    staff_id: stf3,
    target_date: "2027-01-12",
    request_type: "day_off",
    start_minute: null,
    end_minute: null,
    priority_mode: "soft_preferred",
    status: "submitted",
    reason: "家族の予定のため（サンプル）",
    is_post_deadline_change: false,
    is_proxy_input: false,
    submitted_by_user_id: userMap["staff1"],
    submitted_at: now,
    lock_version: 1,
  });
  tx.insert("availability_requests", {
    request_window_id: win.id,
    staff_id: stf3,
    target_date: "2027-01-15",
    request_type: "paid_leave",
    start_minute: null,
    end_minute: null,
    priority_mode: "hard_mandatory",
    status: "approved",
    reason: "有給消化（サンプル）",
    is_post_deadline_change: false,
    is_proxy_input: false,
    submitted_by_user_id: userMap["staff1"],
    submitted_at: now,
    lock_version: 1,
  });
  tx.insert("availability_requests", {
    request_window_id: win.id,
    staff_id: stf4,
    target_date: "2027-01-12",
    request_type: "day_off",
    start_minute: null,
    end_minute: null,
    priority_mode: "soft_preferred",
    status: "submitted",
    reason: "私用のため（他スタッフ非公開理由）",
    is_post_deadline_change: false,
    is_proxy_input: false,
    submitted_by_user_id: userMap["staff2"],
    submitted_at: now,
    lock_version: 1,
  });
  tx.insert("availability_requests", {
    request_window_id: win.id,
    staff_id: stf4,
    target_date: "2027-01-18",
    request_type: "prefer_am",
    start_minute: null,
    end_minute: null,
    priority_mode: "soft_preferred",
    status: "draft",
    reason: "",
    is_post_deadline_change: false,
    is_proxy_input: false,
    submitted_by_user_id: userMap["staff2"],
    submitted_at: null,
    lock_version: 1,
  });

  // 8-4. サンプル特別予定
  const ev1 = tx.insert("events", {
    worksite_id: worksite.id,
    title: "地域向け運動療法講座（サンプル）",
    target_date: "2027-01-15",
    start_minute: 780,
    end_minute: 960,
    location: "地域交流センター 2F",
    attendance_type_id: attendanceMap["LECTURE"],
    counts_as_attendance: true,
    counts_work_time: true,
    counts_onsite: false,
    is_fixed: true,
    notes: "勤務扱い・院内現場人数外。鈴木の承認済み有休との競合検知デモ付き",
    created_by_user_id: userMap["admin"],
    lock_version: 1,
  });
  tx.insert("event_staff_assignments", {
    event_id: ev1.id,
    staff_id: stf1,
    role_note: "メイン講師",
    is_fixed: true,
  });
  tx.insert("event_staff_assignments", {
    event_id: ev1.id,
    staff_id: stf3,
    role_note: "実技補助",
    is_fixed: true,
  });

  const ev2 = tx.insert("events", {
    worksite_id: worksite.id,
    title: "柔道整復技術研修（外部・サンプル）",
    target_date: "2027-01-21",
    start_minute: 540,
    end_minute: 1020,
    location: "東京研修会場",
    attendance_type_id: attendanceMap["TRAINING"],
    counts_as_attendance: true,
    counts_work_time: true,
    counts_onsite: false,
    is_fixed: true,
    notes: "終日研修・出勤扱い・現場人数外",
    created_by_user_id: userMap["admin"],
    lock_version: 1,
  });
  tx.insert("event_staff_assignments", {
    event_id: ev2.id,
    staff_id: stf2,
    role_note: "受講者",
    is_fixed: true,
  });

  // 8-5. 過去月シフト確定版（2026年9月）
  const pastMonth = tx.insert("schedule_months", {
    worksite_id: worksite.id,
    year: 2026,
    month: 9,
    status: "published",
    published_version_id: null,
    lock_version: 1,
  });
  const pastVer = tx.insert("schedule_versions", {
    schedule_month_id: pastMonth.id,
    version_no: 1,
    label: "確定版（過去月サンプル）",
    status: "finalized",
    parent_version_id: null,
    rule_revision_id: null,
    attendance_types_snapshot: [],
    summary_metrics_json: {},
    is_finalized: true,
    is_published: true,
    finalized_at: now,
    finalized_by_user_id: userMap["admin"],
    created_by_user_id: userMap["admin"],
    lock_version: 1,
  });
  tx.update("schedule_months", pastMonth.id, { published_version_id: pastVer.id });

  const pastSamplePairs = [
    { sid: stf1, date: "2026-09-01", code: "FULL" },
    { sid: stf3, date: "2026-09-01", code: "AM" },
    { sid: stf8, date: "2026-09-01", code: "FULL" },
    { sid: stf8, date: "2026-09-30", code: "FULL" },
  ];
  for (const p of pastSamplePairs) {
    const aId = attendanceMap[p.code];
    const da = tx.insert("daily_assignments", {
      schedule_version_id: pastVer.id,
      staff_id: p.sid,
      target_date: p.date,
      primary_attendance_type_id: aId,
      display_symbol: p.code === "FULL" ? "○" : "AM",
      is_locked: true,
      source: "manual",
      note: "過去確定シフト",
      lock_version: 1,
    });
    tx.insert("assignment_segments", {
      daily_assignment_id: da.id,
      attendance_type_id: aId,
      start_minute: 540,
      end_minute: p.code === "FULL" ? 1080 : 720,
      break_minutes: p.code === "FULL" ? 60 : 0,
      counts_work_day: true,
      counts_work_time: true,
      counts_onsite: true,
      counts_am: true,
      counts_pm: p.code === "FULL",
      counts_mid: p.code === "FULL",
      is_locked: true,
    });
  }

  // 9. 既定Excel出力プロファイル
  tx.insert("export_profiles", {
    worksite_id: worksite.id,
    name: "標準A3横レイアウト",
    paper_size: "A3",
    orientation: "landscape",
    max_staff_per_page: 14,
    include_gross_headcount_col: false,
    is_default: true,
  });
  tx.insert("export_profiles", {
    worksite_id: worksite.id,
    name: "A4横コンパクトレイアウト",
    paper_size: "A4",
    orientation: "landscape",
    max_staff_per_page: 9,
    include_gross_headcount_col: false,
    is_default: false,
  });

  // 10. 初期監査ログ
  tx.insert("audit_logs", {
    organization_id: org.id,
    actor_user_id: userMap["admin"],
    action: "system.seed",
    entity_type: "organization",
    entity_id: null,
    summary: "初期データベース（29コレクション）および架空サンプルデータを初期化しました",
    before_json: null,
    after_json: null,
    ip_address: null,
  });
}
