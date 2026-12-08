import type ExcelJS from "exceljs";
import type { LoadedMonthWorkspace } from "../schedules/queries";
import { formatMinute } from "../rules/validators";

export interface ExcelExportOptions {
  organizationName: string;
  worksiteName: string;
  exporterName: string;
  ruleRevisionLabel: string;
  paperSize: "A3" | "A4";
  orientation: "landscape" | "portrait";
  maxStaffPerPage: number;
  includeGrossHeadcountCol: boolean;
}

const WEEKDAYS = ["日", "月", "火", "水", "木", "金", "土"];
const FONT_NAME = "Yu Gothic";

function toArgb(hex: string | undefined, fallback = "FFFFFFFF"): string {
  if (!hex) return fallback;
  const clean = hex.replace("#", "").trim().toUpperCase();
  if (clean.length === 6 && /^[0-9A-F]{6}$/.test(clean)) {
    return `FF${clean}`;
  }
  return fallback;
}

function thinBorder(): Partial<ExcelJS.Borders> {
  const s: Partial<ExcelJS.Border> = { style: "thin", color: { argb: "FFCBD5E1" } };
  return { top: s, bottom: s, left: s, right: s };
}

function headerBorder(): Partial<ExcelJS.Borders> {
  return {
    top: { style: "medium", color: { argb: "FF475569" } },
    bottom: { style: "medium", color: { argb: "FF475569" } },
    left: { style: "thin", color: { argb: "FF94A3B8" } },
    right: { style: "thin", color: { argb: "FF94A3B8" } },
  };
}

function summaryTopBorder(): Partial<ExcelJS.Borders> {
  return {
    top: { style: "double", color: { argb: "FF334155" } },
    bottom: { style: "thin", color: { argb: "FFCBD5E1" } },
    left: { style: "thin", color: { argb: "FFCBD5E1" } },
    right: { style: "thin", color: { argb: "FFCBD5E1" } },
  };
}

function excelPaperSize(size: "A3" | "A4"): ExcelJS.PaperSize {
  // OpenXML PaperSize: A3 = 8, A4 = 9 (ExcelJS の型定義に A3=8 が未列挙のためキャスト)
  return (size === "A3" ? 8 : 9) as ExcelJS.PaperSize;
}

/**
 * 仕様書第13章に準拠した4シート構成のExcelワークブックを生成する。
 * - シート1：月間シフト表（縦＝日付、横＝スタッフ、右＝人数集計、下＝スタッフ別集計）
 * - シート2：時間帯別配置チェック
 * - シート3：スタッフ別集計
 * - シート4：勤務区分凡例・出力条件
 */
async function loadExcelJs(): Promise<typeof ExcelJS> {
  // Cloudflare Workers (unenv) では process.umask が未実装のため安全なフォールバックを設定
  if (typeof process !== "undefined") {
    try {
      process.umask();
    } catch {
      Object.defineProperty(process, "umask", {
        value: () => 0o022,
        configurable: true,
        writable: true,
      });
    }
  }
  const mod = await import("exceljs");
  return (mod.default ?? mod) as unknown as typeof ExcelJS;
}

export async function buildShiftWorkbook(
  workspace: LoadedMonthWorkspace,
  options: ExcelExportOptions
): Promise<ExcelJS.Workbook> {
  const Excel = await loadExcelJs();
  const wb = new Excel.Workbook();
  wb.creator = options.exporterName || "Shift Manager";
  wb.created = new Date();
  wb.modified = new Date();

  const { scheduleMonth, activeVersion, dates, staff, attendanceTypes, assignments, evaluation } =
    workspace;
  const attById = new Map(attendanceTypes.map((a) => [a.id, a]));
  const assignMap = new Map(assignments.map((a) => [`${a.staff_id}|${a.target_date}`, a]));
  const dailyMap = new Map(evaluation.dailyRows.map((d) => [d.date, d]));
  const summaryByStaff = new Map(evaluation.staffSummaries.map((s) => [s.staffId, s]));

  // =========================================================================
  // シート1：月間シフト表（日付縦 × スタッフ横）
  // =========================================================================
  const ws1 = wb.addWorksheet("月間シフト表", {
    views: [{ state: "frozen", xSplit: 2, ySplit: 3 }],
  });

  const rightHeaders = [
    "AM人数",
    "中行人数",
    "PM人数",
    "合計人数",
    ...(options.includeGrossHeadcountCol ? ["延べ人数"] : []),
    "必要人数",
    "不足人数",
    "備考",
  ];
  const totalCols = 2 + staff.length + rightHeaders.length;

  // Row 1: タイトル行
  ws1.mergeCells(1, 1, 1, totalCols);
  const titleCell = ws1.getCell(1, 1);
  titleCell.value = `${scheduleMonth.year}年${scheduleMonth.month}月 月間シフト表 — ${options.worksiteName}（v${activeVersion.version_no}: ${activeVersion.label}${
    activeVersion.is_finalized ? " / 確定版" : " / 編集案"
  }）`;
  titleCell.font = { name: FONT_NAME, size: 13, bold: true, color: { argb: "FF0F172A" } };
  titleCell.alignment = { vertical: "middle", horizontal: "left" };
  ws1.getRow(1).height = 26;

  // Row 2: サブヘッダ（職種）
  ws1.getCell(2, 1).value = "日付";
  ws1.getCell(2, 2).value = "曜日";
  staff.forEach((st, idx) => {
    const col = 3 + idx;
    const c = ws1.getCell(2, col);
    c.value = st.job_title || "";
    c.font = { name: FONT_NAME, size: 8, color: { argb: "FF475569" } };
    c.alignment = { horizontal: "center", vertical: "middle" };
    c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFF1F5F9" } };
    c.border = thinBorder();
  });
  rightHeaders.forEach((_, idx) => {
    const col = 3 + staff.length + idx;
    const c = ws1.getCell(2, col);
    c.value = idx === 3 ? "院内実人数" : "";
    c.font = { name: FONT_NAME, size: 8, color: { argb: "FF475569" } };
    c.alignment = { horizontal: "center", vertical: "middle" };
    c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFF1F5F9" } };
    c.border = thinBorder();
  });
  ws1.getRow(2).height = 16;

  // Row 3: メイン見出し行（スタッフ名・右側集計ヘッダ）
  const r3Headers = [
    "日付",
    "曜日",
    ...staff.map((st) => st.display_name),
    ...rightHeaders,
  ];
  r3Headers.forEach((text, idx) => {
    const col = idx + 1;
    const c = ws1.getCell(3, col);
    c.value = text;
    c.font = { name: FONT_NAME, size: 10, bold: true, color: { argb: "FF0F172A" } };
    c.alignment = { horizontal: "center", vertical: "middle", wrapText: true };
    const isRightTotal = text === "合計人数";
    const isRightShortage = text === "不足人数";
    c.fill = {
      type: "pattern",
      pattern: "solid",
      fgColor: {
        argb: isRightTotal ? "FFE0E7FF" : isRightShortage ? "FFFFE4E6" : "FFE2E8F0",
      },
    };
    c.border = headerBorder();
  });
  ws1.mergeCells(2, 1, 3, 1);
  ws1.mergeCells(2, 2, 3, 2);
  ws1.getRow(3).height = 24;

  // Row 4..: 1日〜月末日（縦方向）
  dates.forEach((dateStr, dIdx) => {
    const rowIdx = 4 + dIdx;
    const row = ws1.getRow(rowIdx);
    row.height = 22;

    const dInfo = dailyMap.get(dateStr)!;
    const dayNum = Number(dateStr.slice(-2));
    const dow = dInfo.dayOfWeek;
    const isSat = dow === 6;
    const isSunOrHol = dow === 0 || dInfo.isHoliday;
    const dayBg = dInfo.isClosed
      ? "FFE2E8F0"
      : isSunOrHol
        ? "FFFFE4E6"
        : isSat
          ? "FFDBEAFE"
          : "FFFFFFFF";
    const dayFg = isSunOrHol ? "FFBE123C" : isSat ? "FF1D4ED8" : "FF0F172A";

    const cDate = ws1.getCell(rowIdx, 1);
    cDate.value = `${scheduleMonth.month}/${dayNum}`;
    cDate.font = { name: FONT_NAME, size: 10, bold: true, color: { argb: dayFg } };
    cDate.alignment = { horizontal: "center", vertical: "middle" };
    cDate.fill = { type: "pattern", pattern: "solid", fgColor: { argb: dayBg } };
    cDate.border = thinBorder();

    const cDow = ws1.getCell(rowIdx, 2);
    cDow.value = WEEKDAYS[dow];
    cDow.font = { name: FONT_NAME, size: 10, bold: true, color: { argb: dayFg } };
    cDow.alignment = { horizontal: "center", vertical: "middle" };
    cDow.fill = { type: "pattern", pattern: "solid", fgColor: { argb: dayBg } };
    cDow.border = thinBorder();

    // スタッフ別セル
    staff.forEach((st, sIdx) => {
      const col = 3 + sIdx;
      const cell = ws1.getCell(rowIdx, col);
      const assign = assignMap.get(`${st.id}|${dateStr}`);
      const primaryAtt = assign?.primary_attendance_type_id
        ? attById.get(assign.primary_attendance_type_id)
        : undefined;

      cell.value = assign?.display_symbol || "";
      cell.font = {
        name: FONT_NAME,
        size: 10,
        bold: Boolean(assign?.display_symbol),
        color: { argb: toArgb(primaryAtt?.text_color, "FF0F172A") },
      };
      cell.alignment = { horizontal: "center", vertical: "middle" };
      cell.fill = {
        type: "pattern",
        pattern: "solid",
        fgColor: {
          argb: primaryAtt ? toArgb(primaryAtt.bg_color, "FFFFFFFF") : dayBg,
        },
      };
      cell.border = thinBorder();

      if (assign && assign.segments.length > 1) {
        const detail = assign.segments
          .map(
            (s) =>
              `${formatMinute(s.start_minute)}〜${formatMinute(s.end_minute)} ${
                attById.get(s.attendance_type_id)?.name ?? ""
              }`
          )
          .join("\n");
        cell.note = detail;
      }
    });

    // 右側集計列
    const rightValues: (number | string)[] = [
      dInfo.amCount,
      dInfo.midCount,
      dInfo.pmCount,
      dInfo.uniqueOnsiteCount,
      ...(options.includeGrossHeadcountCol ? [dInfo.grossBandCount] : []),
      dInfo.isClosed ? 0 : dInfo.requiredMinHeadcount,
      dInfo.shortageCount,
      dInfo.exceptionNames.join("・"),
    ];

    rightValues.forEach((val, idx) => {
      const col = 3 + staff.length + idx;
      const cell = ws1.getCell(rowIdx, col);
      const headerName = rightHeaders[idx];
      cell.value = val;
      const isShortage = headerName === "不足人数" && typeof val === "number" && val > 0;
      const isTotal = headerName === "合計人数";
      const isNote = headerName === "備考";

      cell.font = {
        name: FONT_NAME,
        size: 10,
        bold: isShortage || isTotal,
        color: { argb: isShortage ? "FF9F1239" : isTotal ? "FF1E3A8A" : "FF0F172A" },
      };
      cell.alignment = {
        horizontal: isNote ? "left" : "center",
        vertical: "middle",
      };
      cell.fill = {
        type: "pattern",
        pattern: "solid",
        fgColor: {
          argb: isShortage ? "FFFECDD3" : isTotal ? "FFEEF2FF" : "FFFFFFFF",
        },
      };
      cell.border = thinBorder();
    });
  });

  // 下部：スタッフ別月間集計行
  const summaryStartRow = 4 + dates.length;
  const bottomRows: { label: string; getter: (staffId: string) => number }[] = [
    { label: "出勤日数", getter: (id) => summaryByStaff.get(id)?.workDays ?? 0 },
    { label: "休日数", getter: (id) => summaryByStaff.get(id)?.offDays ?? 0 },
    { label: "有休日数", getter: (id) => summaryByStaff.get(id)?.paidLeaveDays ?? 0 },
    { label: "AM回数", getter: (id) => summaryByStaff.get(id)?.amCount ?? 0 },
    { label: "中行回数", getter: (id) => summaryByStaff.get(id)?.midCount ?? 0 },
    { label: "PM回数", getter: (id) => summaryByStaff.get(id)?.pmCount ?? 0 },
    { label: "講座回数", getter: (id) => summaryByStaff.get(id)?.lectureCount ?? 0 },
    { label: "出勤扱い日数", getter: (id) => summaryByStaff.get(id)?.deemedWorkDays ?? 0 },
    {
      label: "勤務時間(h)",
      getter: (id) =>
        Number((((summaryByStaff.get(id)?.totalWorkMinutes ?? 0) / 60)).toFixed(1)),
    },
  ];

  bottomRows.forEach((br, idx) => {
    const rIdx = summaryStartRow + idx;
    ws1.getRow(rIdx).height = 20;
    ws1.mergeCells(rIdx, 1, rIdx, 2);
    const lblCell = ws1.getCell(rIdx, 1);
    lblCell.value = br.label;
    lblCell.font = { name: FONT_NAME, size: 9, bold: true, color: { argb: "FF1E293B" } };
    lblCell.alignment = { horizontal: "center", vertical: "middle" };
    lblCell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFF1F5F9" } };
    lblCell.border = idx === 0 ? summaryTopBorder() : thinBorder();
    ws1.getCell(rIdx, 2).border = idx === 0 ? summaryTopBorder() : thinBorder();

    staff.forEach((st, sIdx) => {
      const col = 3 + sIdx;
      const c = ws1.getCell(rIdx, col);
      c.value = br.getter(st.id);
      c.font = { name: FONT_NAME, size: 9, bold: idx === 0, color: { argb: "FF0F172A" } };
      c.alignment = { horizontal: "center", vertical: "middle" };
      c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFF8FAFC" } };
      c.border = idx === 0 ? summaryTopBorder() : thinBorder();
    });

    for (let k = 0; k < rightHeaders.length; k++) {
      const c = ws1.getCell(rIdx, 3 + staff.length + k);
      c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFF8FAFC" } };
      c.border = idx === 0 ? summaryTopBorder() : thinBorder();
    }
  });

  // 列幅設定
  ws1.getColumn(1).width = 9;
  ws1.getColumn(2).width = 6;
  for (let i = 0; i < staff.length; i++) {
    ws1.getColumn(3 + i).width = 9.5;
  }
  rightHeaders.forEach((h, i) => {
    ws1.getColumn(3 + staff.length + i).width = h === "備考" ? 20 : 9.5;
  });

  // 印刷・ページ設定（スタッフ多数の場合は複数ページへ横分割し極端な縮小を防止）
  const maxPerPage = Math.max(4, options.maxStaffPerPage || (options.paperSize === "A3" ? 14 : 9));
  const horizontalPages = Math.max(1, Math.ceil(staff.length / maxPerPage));
  ws1.pageSetup = {
    paperSize: excelPaperSize(options.paperSize),
    orientation: options.orientation,
    fitToPage: true,
    fitToWidth: horizontalPages,
    fitToHeight: 1,
    printTitlesRow: "1:3",
    printTitlesColumn: "A:B",
    margins: {
      left: 0.3,
      right: 0.3,
      top: 0.4,
      bottom: 0.4,
      header: 0.2,
      footer: 0.2,
    },
  };

  // =========================================================================
  // シート2：時間帯別配置チェック
  // =========================================================================
  const ws2 = wb.addWorksheet("時間帯別配置チェック", {
    views: [{ state: "frozen", xSplit: 0, ySplit: 1 }],
  });
  const ws2Headers = [
    "日付",
    "時間帯",
    "必要人数",
    "実際の人数",
    "不足人数",
    "必要資格",
    "必要資格者数",
    "配置資格者数",
    "資格不足",
  ];
  ws2.addRow(ws2Headers);
  ws2.getRow(1).height = 24;
  ws2Headers.forEach((_, idx) => {
    const c = ws2.getCell(1, idx + 1);
    c.font = { name: FONT_NAME, size: 10, bold: true };
    c.alignment = { horizontal: "center", vertical: "middle" };
    c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFE2E8F0" } };
    c.border = headerBorder();
  });

  evaluation.timeSlotChecks.forEach((chk) => {
    const row = ws2.addRow([
      chk.date,
      chk.label,
      chk.requiredHeadcount,
      chk.actualOnsiteCount,
      chk.shortageCount,
      chk.requiredSkillName || "—",
      chk.requiredSkillCount,
      chk.actualSkillCount,
      chk.skillShortageCount,
    ]);
    row.height = 20;
    row.eachCell((c, colNum) => {
      const bad =
        (colNum === 5 && chk.shortageCount > 0) ||
        (colNum === 9 && chk.skillShortageCount > 0);
      c.font = {
        name: FONT_NAME,
        size: 10,
        bold: bad,
        color: { argb: bad ? "FF9F1239" : "FF0F172A" },
      };
      c.alignment = { horizontal: colNum === 2 || colNum === 6 ? "left" : "center", vertical: "middle" };
      if (bad) {
        c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFFECDD3" } };
      }
      c.border = thinBorder();
    });
  });

  [13, 24, 11, 12, 11, 16, 14, 14, 11].forEach((w, i) => {
    ws2.getColumn(i + 1).width = w;
  });
  ws2.pageSetup = {
    paperSize: excelPaperSize(options.paperSize),
    orientation: options.orientation,
    fitToPage: true,
    fitToWidth: 1,
    fitToHeight: 0,
  };

  // =========================================================================
  // シート3：スタッフ別集計
  // =========================================================================
  const ws3 = wb.addWorksheet("スタッフ別集計", {
    views: [{ state: "frozen", xSplit: 0, ySplit: 1 }],
  });
  const ws3Headers = [
    "スタッフID",
    "スタッフ名",
    "職種",
    "出勤日数",
    "休日数",
    "有休日数",
    "AM回数",
    "PM回数",
    "中行回数",
    "講座回数",
    "出勤扱い日数",
    "勤務時間(h)",
    "院内時間(h)",
    "院外・講座時間(h)",
    "最大連続勤務日数",
  ];
  ws3.addRow(ws3Headers);
  ws3.getRow(1).height = 24;
  ws3Headers.forEach((_, idx) => {
    const c = ws3.getCell(1, idx + 1);
    c.font = { name: FONT_NAME, size: 10, bold: true };
    c.alignment = { horizontal: "center", vertical: "middle" };
    c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFE2E8F0" } };
    c.border = headerBorder();
  });

  evaluation.staffSummaries.forEach((s) => {
    const row = ws3.addRow([
      s.staffCode,
      s.fullName,
      s.jobTitle,
      s.workDays,
      s.offDays,
      s.paidLeaveDays,
      s.amCount,
      s.pmCount,
      s.midCount,
      s.lectureCount,
      s.deemedWorkDays,
      Number((s.totalWorkMinutes / 60).toFixed(2)),
      Number((s.onsiteMinutes / 60).toFixed(2)),
      Number((s.offsiteMinutes / 60).toFixed(2)),
      s.maxConsecutiveWorkDays,
    ]);
    row.height = 20;
    row.eachCell((c, colNum) => {
      c.font = { name: FONT_NAME, size: 10, color: { argb: "FF0F172A" } };
      c.alignment = {
        horizontal: colNum <= 3 ? "left" : "center",
        vertical: "middle",
      };
      c.border = thinBorder();
    });
  });

  [12, 16, 15, 11, 10, 10, 10, 10, 10, 10, 13, 13, 13, 17, 16].forEach((w, i) => {
    ws3.getColumn(i + 1).width = w;
  });
  ws3.pageSetup = {
    paperSize: excelPaperSize(options.paperSize),
    orientation: options.orientation,
    fitToPage: true,
    fitToWidth: 1,
    fitToHeight: 1,
  };

  // =========================================================================
  // シート4：勤務区分凡例・出力条件
  // =========================================================================
  const ws4 = wb.addWorksheet("勤務区分凡例・出力条件");
  ws4.addRow(["勤務区分凡例"]);
  ws4.getCell(1, 1).font = { name: FONT_NAME, size: 12, bold: true };

  const legHeaders = [
    "記号",
    "勤務区分名",
    "標準時間帯",
    "勤務日数算入",
    "勤務時間算入",
    "現場人数算入",
    "AM/中行/PM",
  ];
  ws4.addRow(legHeaders);
  legHeaders.forEach((_, idx) => {
    const c = ws4.getCell(2, idx + 1);
    c.font = { name: FONT_NAME, size: 10, bold: true };
    c.alignment = { horizontal: "center", vertical: "middle" };
    c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFE2E8F0" } };
    c.border = headerBorder();
  });

  attendanceTypes.forEach((a) => {
    const timeStr =
      a.default_start_minute !== null && a.default_end_minute !== null
        ? `${formatMinute(a.default_start_minute)}〜${formatMinute(a.default_end_minute)}`
        : "—";
    const bandStr =
      [a.counts_am ? "AM" : "", a.counts_mid ? "中行" : "", a.counts_pm ? "PM" : ""]
        .filter(Boolean)
        .join(" / ") || "—";

    const row = ws4.addRow([
      a.excel_symbol,
      a.name,
      timeStr,
      a.work_day_count_value > 0 ? `${a.work_day_count_value}日` : "算入なし",
      a.work_time_count_mode,
      a.counts_onsite ? "含める" : "含めない",
      bandStr,
    ]);
    row.height = 20;
    row.eachCell((c, colNum) => {
      c.font = {
        name: FONT_NAME,
        size: 10,
        bold: colNum === 1,
        color: { argb: colNum === 1 ? toArgb(a.text_color, "FF0F172A") : "FF0F172A" },
      };
      if (colNum === 1) {
        c.fill = {
          type: "pattern",
          pattern: "solid",
          fgColor: { argb: toArgb(a.bg_color, "FFFFFFFF") },
        };
      }
      c.alignment = { horizontal: colNum === 2 ? "left" : "center", vertical: "middle" };
      c.border = thinBorder();
    });
  });

  ws4.addRow([]);
  const metaTitleRow = ws4.addRow(["出力条件・メタ情報"]);
  metaTitleRow.getCell(1).font = { name: FONT_NAME, size: 12, bold: true };

  const metaRows: [string, string][] = [
    ["組織名", options.organizationName],
    ["拠点名", options.worksiteName],
    ["対象年月", `${scheduleMonth.year}年${scheduleMonth.month}月（${dates.length}日間）`],
    [
      "シフトバージョン",
      `v${activeVersion.version_no}: ${activeVersion.label}（${
        activeVersion.is_published
          ? "確定・公開済み"
          : activeVersion.is_finalized
            ? "確定済み"
            : "編集案"
      }）`,
    ],
    ["使用した勤務ルール", options.ruleRevisionLabel],
    [
      "印刷・出力設定",
      `${options.paperSize}${options.orientation === "landscape" ? "横" : "縦"} / 1ページ最大${maxPerPage}名（横${horizontalPages}ページ） / 延べ人数列:${
        options.includeGrossHeadcountCol ? "あり" : "なし"
      }`,
    ],
    [
      "作成日時",
      new Date().toLocaleString("ja-JP", { timeZone: "Asia/Tokyo" }),
    ],
    ["出力実行者", options.exporterName],
    [
      "重要注記",
      "※ 本Excelファイルを直接編集した内容は、アプリ側のデータには自動反映されません。変更はアプリ画面から行ってください。",
    ],
  ];

  metaRows.forEach(([k, v], idx) => {
    const r = ws4.addRow([k, v]);
    ws4.mergeCells(r.number, 2, r.number, 7);
    r.height = idx === metaRows.length - 1 ? 26 : 20;
    const c1 = r.getCell(1);
    const c2 = r.getCell(2);
    c1.font = { name: FONT_NAME, size: 10, bold: true };
    c1.fill = {
      type: "pattern",
      pattern: "solid",
      fgColor: { argb: idx === metaRows.length - 1 ? "FFFEF3C7" : "FFF1F5F9" },
    };
    c2.font = {
      name: FONT_NAME,
      size: 10,
      bold: idx === metaRows.length - 1,
      color: { argb: idx === metaRows.length - 1 ? "FF92400E" : "FF0F172A" },
    };
    if (idx === metaRows.length - 1) {
      c2.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFFEF3C7" } };
    }
    for (let col = 1; col <= 7; col++) {
      r.getCell(col).border = thinBorder();
    }
  });

  [16, 22, 18, 14, 14, 14, 16].forEach((w, i) => {
    ws4.getColumn(i + 1).width = w;
  });
  ws4.pageSetup = {
    paperSize: excelPaperSize(options.paperSize),
    orientation: options.orientation,
    fitToPage: true,
    fitToWidth: 1,
    fitToHeight: 1,
  };

  return wb;
}
