/**
 * excelExport.ts
 * Tạo file Excel (.xlsx) với ExcelJS (tải động khi cần):
 * - Công thức Excel thật (=SUM, =SUMIF, =SUMIFS, =IF, tồn lũy kế) kèm cached result
 * - Định dạng chuẩn bảng kế toán, freeze header, A4 Landscape Print Setup
 * - Hỗ trợ Báo cáo Tổng hợp CLB (8 Sheet + tùy chọn tách mỗi thành viên 1 sheet) & Sao kê Cá nhân
 */

import type ExcelJS from 'exceljs';
import type { ClubDataset } from '../services/providers/types';
import { formatDateVN } from './dateFilters';
import {
  prepareClubExportModel,
  preparePersonalExportModel,
  sanitizeSheetName,
  type ClubExportModel,
  type PersonalExportModel,
  type ResolvedExcelRange,
} from './excelExportData';

const VND_FMT = '#,##0;[Red]-#,##0;"-"';
const INT_FMT = '#,##0;-#,##0;"0"';
const DEC_FMT = '#,##0.00';

const NAVY_FILL: ExcelJS.Fill = {
  type: 'pattern',
  pattern: 'solid',
  fgColor: { argb: 'FF113B66' },
};
const HEADER_FILL: ExcelJS.Fill = {
  type: 'pattern',
  pattern: 'solid',
  fgColor: { argb: 'FF047857' },
};
const SUBHEADER_FILL: ExcelJS.Fill = {
  type: 'pattern',
  pattern: 'solid',
  fgColor: { argb: 'FFE2E8F0' },
};
const TOTAL_FILL: ExcelJS.Fill = {
  type: 'pattern',
  pattern: 'solid',
  fgColor: { argb: 'FFECFDF5' },
};
const ALT_FILL: ExcelJS.Fill = {
  type: 'pattern',
  pattern: 'solid',
  fgColor: { argb: 'FFF8FAFC' },
};
const THIN_BORDER: Partial<ExcelJS.Borders> = {
  top: { style: 'thin', color: { argb: 'FFCBD5E1' } },
  left: { style: 'thin', color: { argb: 'FFCBD5E1' } },
  bottom: { style: 'thin', color: { argb: 'FFCBD5E1' } },
  right: { style: 'thin', color: { argb: 'FFCBD5E1' } },
};
const TOTAL_BORDER: Partial<ExcelJS.Borders> = {
  top: { style: 'medium', color: { argb: 'FF047857' } },
  left: { style: 'thin', color: { argb: 'FFCBD5E1' } },
  bottom: { style: 'double', color: { argb: 'FF047857' } },
  right: { style: 'thin', color: { argb: 'FFCBD5E1' } },
};

function toArrayBuffer(raw: unknown): ArrayBuffer {
  if (raw instanceof ArrayBuffer) return raw;
  if (ArrayBuffer.isView(raw)) {
    const view = new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength);
    const copy = new Uint8Array(view.byteLength);
    copy.set(view);
    return copy.buffer;
  }
  throw new Error('Không thể chuyển đổi dữ liệu Excel sang ArrayBuffer.');
}

function colLetter(colIdx1Based: number): string {
  let n = colIdx1Based;
  let out = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    out = String.fromCharCode(65 + rem) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

function fCell(formula: string, result: number): ExcelJS.CellFormulaValue {
  return { formula, result };
}

function applyTitleBanner(
  ws: ExcelJS.Worksheet,
  colCount: number,
  title: string,
  subtitle: string
): void {
  const lastCol = colLetter(colCount);
  ws.mergeCells(`A1:${lastCol}1`);
  const titleCell = ws.getCell('A1');
  titleCell.value = title;
  titleCell.font = { name: 'Segoe UI', size: 13, bold: true, color: { argb: 'FFFFFFFF' } };
  titleCell.fill = NAVY_FILL;
  titleCell.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
  ws.getRow(1).height = 28;

  ws.mergeCells(`A2:${lastCol}2`);
  const subCell = ws.getCell('A2');
  subCell.value = subtitle;
  subCell.font = { name: 'Segoe UI', size: 10, italic: true, color: { argb: 'FF475569' } };
  subCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF1F5F9' } };
  subCell.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
  ws.getRow(2).height = 20;
  ws.getRow(3).height = 8;
}

function styleTableHeaderRow(row: ExcelJS.Row, fill: ExcelJS.Fill = HEADER_FILL): void {
  row.height = 24;
  row.eachCell((cell) => {
    cell.font = {
      name: 'Segoe UI',
      size: 10,
      bold: true,
      color: { argb: fill === SUBHEADER_FILL ? 'FF1E293B' : 'FFFFFFFF' },
    };
    cell.fill = fill;
    cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
    cell.border = THIN_BORDER;
  });
}

function styleDataRow(
  row: ExcelJS.Row,
  isAlt: boolean,
  numFmts: Record<number, string> = {},
  rightAlignCols: number[] = [],
  centerAlignCols: number[] = []
): void {
  row.height = 20;
  row.eachCell({ includeEmpty: true }, (cell, colNumber) => {
    cell.font = { name: 'Segoe UI', size: 10, color: { argb: 'FF1E293B' } };
    if (isAlt) cell.fill = ALT_FILL;
    cell.border = THIN_BORDER;
    if (numFmts[colNumber]) {
      cell.numFmt = numFmts[colNumber];
    }
    const horizontal = centerAlignCols.includes(colNumber)
      ? 'center'
      : rightAlignCols.includes(colNumber) || Boolean(numFmts[colNumber])
      ? 'right'
      : 'left';
    cell.alignment = { vertical: 'middle', horizontal, wrapText: true };
  });
}

function styleTotalRow(row: ExcelJS.Row, numFmts: Record<number, string> = {}): void {
  row.height = 23;
  row.eachCell({ includeEmpty: true }, (cell, colNumber) => {
    cell.font = { name: 'Segoe UI', size: 10, bold: true, color: { argb: 'FF065F46' } };
    cell.fill = TOTAL_FILL;
    cell.border = TOTAL_BORDER;
    if (numFmts[colNumber]) {
      cell.numFmt = numFmts[colNumber];
    }
    cell.alignment = {
      vertical: 'middle',
      horizontal: numFmts[colNumber] ? 'right' : 'left',
    };
  });
}

function finalizeSheetLayout(
  ws: ExcelJS.Worksheet,
  widths: number[],
  freezeRow = 4
): void {
  widths.forEach((w, idx) => {
    ws.getColumn(idx + 1).width = w;
  });
  if (freezeRow > 0) {
    ws.views = [{ state: 'frozen', ySplit: freezeRow }];
  }
  ws.pageSetup = {
    paperSize: 9, // A4
    orientation: 'landscape',
    fitToPage: true,
    fitToWidth: 1,
    fitToHeight: 0,
    margins: {
      left: 0.4,
      right: 0.4,
      top: 0.5,
      bottom: 0.5,
      header: 0.25,
      footer: 0.25,
    },
  };
}

function appendPersonalStatementSheet(
  ws: ExcelJS.Worksheet,
  pm: PersonalExportModel,
  mode: 'STANDALONE_SUMMARY' | 'COMBINED_SINGLE_SHEET'
): void {
  const m = pm.member;
  const colCount = 8;
  applyTitleBanner(
    ws,
    colCount,
    `SAO KÊ CÁ NHÂN: ${m.name.toUpperCase()} (${m.member_id})`,
    `CLB: ${pm.clubName}  •  Kỳ: ${pm.range.label}  •  Thủ quỹ: ${pm.treasurerName}  •  Xuất ngày ${pm.generatedAt}`
  );

  // Bảng chi tiết 1: Buổi chơi & Thu/Chi trong kỳ (Row 4 header)
  const attHeaders = [
    'Ngày',
    'Loại',
    'Hình thức',
    'Tên buổi chơi / Khoản mục',
    'Phải đóng (đ)',
    'Đã ứng / Góp (đ)',
    'Chênh lệch (đ)',
    'Trạng thái',
  ];
  const h1 = ws.getRow(4);
  h1.values = attHeaders;
  styleTableHeaderRow(h1);

  const attStart = 5;
  if (pm.attendances.length === 0) {
    const r = ws.getRow(5);
    r.values = ['—', '—', '—', 'Không có buổi tham gia trong kỳ lọc', 0, 0, fCell('E5-F5', 0), '—'];
    styleDataRow(r, false, { 5: VND_FMT, 6: VND_FMT, 7: VND_FMT }, [], [1, 2, 8]);
  } else {
    pm.attendances.forEach((a, idx) => {
      const rowNum = attStart + idx;
      const r = ws.getRow(rowNum);
      r.values = [
        formatDateVN(a.date),
        a.sessionTypeLabel,
        a.sessionModeLabel,
        a.sessionTitle,
        a.feeAmount,
        a.contributedAmount,
        fCell(`E${rowNum}-F${rowNum}`, a.feeAmount - a.contributedAmount),
        a.statusLabel,
      ];
      styleDataRow(
        r,
        idx % 2 === 1,
        { 5: VND_FMT, 6: VND_FMT, 7: VND_FMT },
        [],
        [1, 2, 8]
      );
    });
  }
  const attEnd = attStart + Math.max(1, pm.attendances.length) - 1;
  const attTotalRowNum = attEnd + 1;
  const attTot = ws.getRow(attTotalRowNum);
  const sumAttFee = pm.attendances.reduce((s, a) => s + a.feeAmount, 0);
  const sumAttContrib = pm.attendances.reduce((s, a) => s + a.contributedAmount, 0);
  attTot.values = [
    'TỔNG BUỔI CHƠI',
    '',
    '',
    `${pm.attendances.length} lượt`,
    fCell(`SUM(E${attStart}:E${attEnd})`, sumAttFee),
    fCell(`SUM(F${attStart}:F${attEnd})`, sumAttContrib),
    fCell(`SUM(G${attStart}:G${attEnd})`, sumAttFee - sumAttContrib),
    '',
  ];
  styleTotalRow(attTot, { 5: VND_FMT, 6: VND_FMT, 7: VND_FMT });

  // Bảng chi tiết 2: Tiền Cầu tháng & Góp cầu / Mua ngoài
  const dueTitleRow = attTotalRowNum + 2;
  ws.mergeCells(`A${dueTitleRow}:H${dueTitleRow}`);
  const dueBanner = ws.getCell(`A${dueTitleRow}`);
  dueBanner.value = 'TIỀN CẦU THÁNG [1] & GÓP CẦU / MUA NGOÀI';
  dueBanner.font = { name: 'Segoe UI', size: 10, bold: true, color: { argb: 'FF1E293B' } };
  dueBanner.fill = SUBHEADER_FILL;
  ws.getRow(dueTitleRow).height = 21;

  const dueHeaderRowNum = dueTitleRow + 1;
  const dueHeader = ws.getRow(dueHeaderRowNum);
  dueHeader.values = [
    'Tháng / Ngày',
    'Loại khoản',
    'Ghi chú / Giảm trừ',
    'Số gốc / Số ống',
    'Phải đóng / Giá trị (đ)',
    'Đã đóng (đ)',
    'Còn thiếu (đ)',
    'Trạng thái',
  ];
  styleTableHeaderRow(dueHeader);

  const dueStart = dueHeaderRowNum + 1;
  const combinedCount = pm.monthlyDues.length + pm.shuttleContribs.length;
  let curRow = dueStart;
  if (combinedCount === 0) {
    const r = ws.getRow(curRow);
    r.values = ['—', '—', 'Không có hóa đơn tháng hay góp cầu trong kỳ', '—', 0, 0, fCell(`E${curRow}-F${curRow}`, 0), '—'];
    styleDataRow(r, false, { 5: VND_FMT, 6: VND_FMT, 7: VND_FMT }, [], [1, 8]);
    curRow += 1;
  } else {
    pm.monthlyDues.forEach((d, idx) => {
      const r = ws.getRow(curRow);
      r.values = [
        d.month,
        '[1] Cầu tháng',
        d.creditNote || (d.creditAmount > 0 ? `Đã trừ góp cầu ${d.creditAmount.toLocaleString('vi-VN')}đ` : ''),
        d.baseAmount,
        d.amount,
        d.paidAmount,
        fCell(`E${curRow}-F${curRow}`, d.unpaidAmount),
        d.statusLabel,
      ];
      styleDataRow(r, idx % 2 === 1, { 4: VND_FMT, 5: VND_FMT, 6: VND_FMT, 7: VND_FMT }, [], [1, 8]);
      curRow += 1;
    });
    pm.shuttleContribs.forEach((c, idx) => {
      const r = ws.getRow(curRow);
      r.values = [
        `${formatDateVN(c.date)}${c.timeStr ? ` ${c.timeStr}` : ''}`,
        c.modeLabel,
        c.note,
        `${c.tubes} ống (${c.pieces} cái)`,
        c.amount,
        0,
        0,
        'Kho cầu',
      ];
      styleDataRow(
        r,
        (pm.monthlyDues.length + idx) % 2 === 1,
        { 5: VND_FMT, 6: VND_FMT, 7: VND_FMT },
        [],
        [1, 4, 8]
      );
      curRow += 1;
    });
  }
  const dueEnd = curRow - 1;
  const dueTotRowNum = curRow;
  const dueTot = ws.getRow(dueTotRowNum);
  const sumMonthlyAmt = pm.monthlyDues.reduce((s, d) => s + d.amount, 0);
  const sumMonthlyPaid = pm.monthlyDues.reduce((s, d) => s + d.paidAmount, 0);
  const sumMonthlyUnpaid = pm.monthlyDues.reduce((s, d) => s + d.unpaidAmount, 0);
  dueTot.values = [
    'TỔNG CẦU THÁNG & KHO',
    '',
    `${combinedCount} dòng`,
    '',
    fCell(`SUM(E${dueStart}:E${dueEnd})`, sumMonthlyAmt + pm.shuttleContribs.reduce((s, c) => s + c.amount, 0)),
    fCell(`SUM(F${dueStart}:F${dueEnd})`, sumMonthlyPaid),
    fCell(`SUM(G${dueStart}:G${dueEnd})`, sumMonthlyUnpaid),
    '',
  ];
  styleTotalRow(dueTot, { 5: VND_FMT, 6: VND_FMT, 7: VND_FMT });

  // Bảng 3: Công nợ hiện tại (1+2+3)
  if (mode === 'COMBINED_SINGLE_SHEET') {
    const debtBannerRow = dueTotRowNum + 2;
    ws.mergeCells(`A${debtBannerRow}:H${debtBannerRow}`);
    const db = ws.getCell(`A${debtBannerRow}`);
    db.value = 'TỔNG HỢP CÔNG NỢ HIỆN TẠI (ĐỐI SOÁT 1 + 2 + 3)';
    db.font = { name: 'Segoe UI', size: 10, bold: true, color: { argb: 'FF1E293B' } };
    db.fill = SUBHEADER_FILL;
    ws.getRow(debtBannerRow).height = 21;

    const r1 = debtBannerRow + 1;
    const rowsDebt: Array<[string, number, string]> = [
      ['[1] Cầu lông tháng (chưa đóng)', pm.currentCol1Monthly, 'Chuyển Thủ quỹ (Quỹ Sân)'],
      ['[2] Vãng lai & Đánh lẻ phát sinh', pm.currentCol2Extra, 'Chuyển Thủ quỹ / Người ứng sân'],
      ['[3] Ăn nhậu (+ phải trả / − được nhận lại)', pm.currentCol3Drinking, 'Cấn trừ chéo nhóm nhậu'],
    ];
    rowsDebt.forEach(([lbl, val, note], idx) => {
      const rr = ws.getRow(r1 + idx);
      rr.values = [lbl, '', note, '', '', '', val, val > 0 ? 'Phải đóng' : val < 0 ? 'Được nhận' : 'Đã cân bằng'];
      ws.mergeCells(`A${r1 + idx}:B${r1 + idx}`);
      ws.mergeCells(`C${r1 + idx}:F${r1 + idx}`);
      styleDataRow(rr, idx % 2 === 1, { 7: VND_FMT }, [], [8]);
    });
    const totDebtRowNum = r1 + 3;
    const totDebt = ws.getRow(totDebtRowNum);
    totDebt.values = [
      'THỰC CHUYỂN ĐỐI SOÁT GỘP (1 + 2 + 3)',
      '',
      '',
      '',
      '',
      '',
      fCell(`SUM(G${r1}:G${r1 + 2})`, pm.currentNetTotal),
      pm.currentNetTotal > 0 ? 'Cần chuyển' : pm.currentNetTotal < 0 ? 'Được hoàn' : 'Cân bằng',
    ];
    ws.mergeCells(`A${totDebtRowNum}:F${totDebtRowNum}`);
    styleTotalRow(totDebt, { 7: VND_FMT });
  }

  finalizeSheetLayout(ws, [16, 18, 22, 32, 16, 16, 16, 16], 4);
}

/**
 * Tạo File Excel Tổng hợp CLB (8 Sheet chính + tùy chọn mỗi thành viên 1 sheet riêng).
 */
export async function generateClubExcelBuffer(
  rawDataset: ClubDataset,
  range: ResolvedExcelRange,
  options: { isEditor: boolean; includePerMemberSheets: boolean }
): Promise<{ buffer: ArrayBuffer; filename: string }> {
  const ExcelJSModule = (await import('exceljs')).default;
  const wb = new ExcelJSModule.Workbook();
  wb.creator = 'LongCa Club App';
  wb.created = new Date();
  wb.calcProperties.fullCalcOnLoad = true;

  const model: ClubExportModel = prepareClubExportModel(rawDataset, range, {
    isEditor: options.isEditor,
  });
  const usedNames = new Set<string>();

  const nameTongQuan = sanitizeSheetName('Tong_Quan', usedNames);
  const nameTheoNguoi = sanitizeSheetName('Theo_Tung_Nguoi', usedNames);
  const nameDiemDanh = sanitizeSheetName('Diem_Danh', usedNames);
  const nameBuoiChoi = sanitizeSheetName('Buoi_Choi', usedNames);
  const nameCauThang = sanitizeSheetName('Cau_Thang', usedNames);
  const nameSo5Quy = sanitizeSheetName('So_5_Quy', usedNames);
  const nameKhoCau = sanitizeSheetName('Kho_Cau', usedNames);
  const nameLichSuTT = sanitizeSheetName('Lich_Su_TT', usedNames);

  // Tạo sẵn 2 sheet đầu để đứng đúng thứ tự Tab 1 & Tab 2
  const wsTongQuan = wb.addWorksheet(nameTongQuan);
  const wsTheoNguoi = wb.addWorksheet(nameTheoNguoi);

  // --------------------------------------------------------------------------
  // SHEET 3: DIEM_DANH
  // --------------------------------------------------------------------------
  const wsDiemDanh = wb.addWorksheet(nameDiemDanh);
  applyTitleBanner(
    wsDiemDanh,
    12,
    'CHI TIẾT ĐIỂM DANH TỪNG LƯỢT CHƠI',
    `CLB: ${model.clubName}  •  Kỳ: ${range.label}  •  Số lượt: ${model.attendances.length}`
  );
  const ddHeader = wsDiemDanh.getRow(4);
  ddHeader.values = [
    'Ngày',
    'Loại buổi',
    'Mã TV',
    'Thành viên',
    'Hình thức',
    'Tên buổi chơi',
    'Phải đóng (đ)',
    'Đã ứng / Góp (đ)',
    'Chênh lệch (đ)',
    'Chủ nợ',
    'Trạng thái',
    'Ngày thu',
  ];
  styleTableHeaderRow(ddHeader);

  const ddStart = 5;
  if (model.attendances.length === 0) {
    const r = wsDiemDanh.getRow(5);
    r.values = ['—', '—', '', 'Không có lượt điểm danh trong kỳ', '—', '—', 0, 0, fCell('G5-H5', 0), '—', '—', '—'];
    styleDataRow(r, false, { 7: VND_FMT, 8: VND_FMT, 9: VND_FMT }, [], [1, 2, 3, 11, 12]);
  } else {
    model.attendances.forEach((a, idx) => {
      const rowNum = ddStart + idx;
      const r = wsDiemDanh.getRow(rowNum);
      r.values = [
        formatDateVN(a.date),
        a.sessionTypeLabel,
        a.memberId,
        a.memberName,
        a.sessionModeLabel,
        a.sessionTitle,
        a.feeAmount,
        a.contributedAmount,
        fCell(`G${rowNum}-H${rowNum}`, a.feeAmount - a.contributedAmount),
        a.creditorName,
        a.statusLabel,
        a.paidAt ? formatDateVN(a.paidAt) : '',
      ];
      styleDataRow(
        r,
        idx % 2 === 1,
        { 7: VND_FMT, 8: VND_FMT, 9: VND_FMT },
        [],
        [1, 2, 3, 11, 12]
      );
    });
  }
  const ddEnd = ddStart + Math.max(1, model.attendances.length) - 1;
  const ddTotRow = ddEnd + 1;
  const ddTot = wsDiemDanh.getRow(ddTotRow);
  const sumDdFee = model.attendances.reduce((s, a) => s + a.feeAmount, 0);
  const sumDdContrib = model.attendances.reduce((s, a) => s + a.contributedAmount, 0);
  ddTot.values = [
    'TỔNG CỘNG',
    '',
    '',
    `${model.attendances.length} lượt`,
    '',
    '',
    fCell(`SUM(G${ddStart}:G${ddEnd})`, sumDdFee),
    fCell(`SUM(H${ddStart}:H${ddEnd})`, sumDdContrib),
    fCell(`SUM(I${ddStart}:I${ddEnd})`, sumDdFee - sumDdContrib),
    '',
    '',
    '',
  ];
  styleTotalRow(ddTot, { 7: VND_FMT, 8: VND_FMT, 9: VND_FMT });
  finalizeSheetLayout(wsDiemDanh, [13, 12, 11, 18, 17, 26, 15, 15, 15, 16, 16, 13]);

  // --------------------------------------------------------------------------
  // SHEET 4: BUOI_CHOI
  // --------------------------------------------------------------------------
  const wsBuoiChoi = wb.addWorksheet(nameBuoiChoi);
  applyTitleBanner(
    wsBuoiChoi,
    14,
    'DANH SÁCH CÁC BUỔI CẦU LÔNG & ĂN NHẬU',
    `CLB: ${model.clubName}  •  Kỳ: ${range.label}  •  Tổng số buổi: ${model.sessions.length}`
  );
  const bcHeader = wsBuoiChoi.getRow(4);
  bcHeader.values = [
    'Ngày',
    'Loại',
    'Hình thức',
    'Tiêu đề buổi',
    'Tiền sân (đ)',
    'Số cầu (cái)',
    'Quy đổi (ống)',
    'Nguồn cầu',
    'Tiền cầu (đ)',
    'Khác / Bill (đ)',
    'Tổng chi (đ)',
    'Số người',
    'Người trả trước',
    'Ghi chú',
  ];
  styleTableHeaderRow(bcHeader);

  const bcStart = 5;
  if (model.sessions.length === 0) {
    const r = wsBuoiChoi.getRow(5);
    r.values = ['—', '—', '—', 'Không có buổi nào trong kỳ', 0, 0, 0, '—', 0, 0, fCell('E5+I5+J5', 0), 0, '—', '—'];
    styleDataRow(
      r,
      false,
      { 5: VND_FMT, 6: INT_FMT, 7: DEC_FMT, 9: VND_FMT, 10: VND_FMT, 11: VND_FMT, 12: INT_FMT },
      [],
      [1, 2, 8]
    );
  } else {
    model.sessions.forEach((s, idx) => {
      const rowNum = bcStart + idx;
      const componentSum = s.courtAmount + s.shuttleAmount + s.otherAmount;
      const totalVal =
        componentSum === s.totalAmount
          ? fCell(`E${rowNum}+I${rowNum}+J${rowNum}`, s.totalAmount)
          : s.totalAmount;
      const r = wsBuoiChoi.getRow(rowNum);
      r.values = [
        formatDateVN(s.date),
        s.typeLabel,
        s.modeLabel,
        s.title,
        s.courtAmount,
        s.shuttleQty,
        fCell(`ROUND(F${rowNum}/${model.shuttlesPerTube},2)`, s.shuttleTubes),
        s.shuttleSourceLabel || '—',
        s.shuttleAmount,
        s.otherAmount,
        totalVal,
        s.attendeeCount,
        s.payerName,
        s.note,
      ];
      styleDataRow(
        r,
        idx % 2 === 1,
        { 5: VND_FMT, 6: INT_FMT, 7: DEC_FMT, 9: VND_FMT, 10: VND_FMT, 11: VND_FMT, 12: INT_FMT },
        [],
        [1, 2, 8]
      );
    });
  }
  const bcEnd = bcStart + Math.max(1, model.sessions.length) - 1;
  const bcTotRow = bcEnd + 1;
  const bcTot = wsBuoiChoi.getRow(bcTotRow);
  const sumBcCourt = model.sessions.reduce((s, x) => s + x.courtAmount, 0);
  const sumBcShuttleQty = model.sessions.reduce((s, x) => s + x.shuttleQty, 0);
  const sumBcShuttleAmt = model.sessions.reduce((s, x) => s + x.shuttleAmount, 0);
  const sumBcOther = model.sessions.reduce((s, x) => s + x.otherAmount, 0);
  const sumBcTotal = model.sessions.reduce((s, x) => s + x.totalAmount, 0);
  bcTot.values = [
    'TỔNG CỘNG',
    '',
    '',
    `${model.sessions.length} buổi`,
    fCell(`SUM(E${bcStart}:E${bcEnd})`, sumBcCourt),
    fCell(`SUM(F${bcStart}:F${bcEnd})`, sumBcShuttleQty),
    fCell(`ROUND(F${bcTotRow}/${model.shuttlesPerTube},2)`, Number((sumBcShuttleQty / model.shuttlesPerTube).toFixed(2))),
    '',
    fCell(`SUM(I${bcStart}:I${bcEnd})`, sumBcShuttleAmt),
    fCell(`SUM(J${bcStart}:J${bcEnd})`, sumBcOther),
    fCell(`SUM(K${bcStart}:K${bcEnd})`, sumBcTotal),
    '',
    '',
    '',
  ];
  styleTotalRow(bcTot, { 5: VND_FMT, 6: INT_FMT, 7: DEC_FMT, 9: VND_FMT, 10: VND_FMT, 11: VND_FMT });
  finalizeSheetLayout(wsBuoiChoi, [13, 12, 18, 26, 14, 12, 12, 14, 14, 14, 16, 10, 16, 26]);

  // --------------------------------------------------------------------------
  // SHEET 5: CAU_THANG (Chi tiết Monthly_Dues ở trên + Tổng hợp Bill tháng bên dưới)
  // Đặt Chi tiết Monthly_Dues ở vùng trên giúp SUMIFS từ Theo_Tung_Nguoi cố định từ hàng 5!
  // --------------------------------------------------------------------------
  const wsCauThang = wb.addWorksheet(nameCauThang);
  applyTitleBanner(
    wsCauThang,
    10,
    'CHI TIẾT THU CẦU THÁNG [1] & HÓA ĐƠN CHỦ SÂN',
    `CLB: ${model.clubName}  •  Kỳ: ${range.label}  •  Số khoản cầu tháng: ${model.monthlyDues.length}`
  );
  const ctHeader = wsCauThang.getRow(4);
  ctHeader.values = [
    'Tháng',
    'Mã TV',
    'Thành viên',
    'Suất gốc (đ)',
    'Trừ góp cầu (đ)',
    'Phải đóng (đ)',
    'Đã thu (đ)',
    'Còn thiếu (đ)',
    'Trạng thái',
    'Ngày thu / Ghi chú',
  ];
  styleTableHeaderRow(ctHeader);

  const ctStart = 5;
  if (model.monthlyDues.length === 0) {
    const r = wsCauThang.getRow(5);
    r.values = ['—', '', 'Không có khoản cầu tháng trong kỳ', 0, 0, fCell('D5-E5', 0), 0, fCell('F5-G5', 0), '—', '—'];
    styleDataRow(r, false, { 4: VND_FMT, 5: VND_FMT, 6: VND_FMT, 7: VND_FMT, 8: VND_FMT }, [], [1, 2, 9]);
  } else {
    model.monthlyDues.forEach((d, idx) => {
      const rowNum = ctStart + idx;
      const r = wsCauThang.getRow(rowNum);
      r.values = [
        d.month,
        d.memberId,
        d.memberName,
        d.baseAmount,
        d.creditAmount,
        fCell(`MAX(0,D${rowNum}-E${rowNum})`, d.amount),
        d.paidAmount,
        fCell(`F${rowNum}-G${rowNum}`, d.unpaidAmount),
        d.statusLabel,
        [d.paidAt ? formatDateVN(d.paidAt) : '', d.creditNote].filter(Boolean).join(' · '),
      ];
      styleDataRow(
        r,
        idx % 2 === 1,
        { 4: VND_FMT, 5: VND_FMT, 6: VND_FMT, 7: VND_FMT, 8: VND_FMT },
        [],
        [1, 2, 9]
      );
    });
  }
  const ctEnd = ctStart + Math.max(1, model.monthlyDues.length) - 1;
  const ctTotRow = ctEnd + 1;
  const ctTot = wsCauThang.getRow(ctTotRow);
  const sumCtBase = model.monthlyDues.reduce((s, d) => s + d.baseAmount, 0);
  const sumCtCred = model.monthlyDues.reduce((s, d) => s + d.creditAmount, 0);
  const sumCtAmt = model.monthlyDues.reduce((s, d) => s + d.amount, 0);
  const sumCtPaid = model.monthlyDues.reduce((s, d) => s + d.paidAmount, 0);
  const sumCtUnpaid = model.monthlyDues.reduce((s, d) => s + d.unpaidAmount, 0);
  ctTot.values = [
    'TỔNG THU THÁNG',
    '',
    `${model.monthlyDues.length} suất`,
    fCell(`SUM(D${ctStart}:D${ctEnd})`, sumCtBase),
    fCell(`SUM(E${ctStart}:E${ctEnd})`, sumCtCred),
    fCell(`SUM(F${ctStart}:F${ctEnd})`, sumCtAmt),
    fCell(`SUM(G${ctStart}:G${ctEnd})`, sumCtPaid),
    fCell(`SUM(H${ctStart}:H${ctEnd})`, sumCtUnpaid),
    '',
    '',
  ];
  styleTotalRow(ctTot, { 4: VND_FMT, 5: VND_FMT, 6: VND_FMT, 7: VND_FMT, 8: VND_FMT });

  // Bảng phụ bên dưới: Hóa đơn chủ sân từng tháng
  const billSecRow = ctTotRow + 2;
  wsCauThang.mergeCells(`A${billSecRow}:J${billSecRow}`);
  const bBanner = wsCauThang.getCell(`A${billSecRow}`);
  bBanner.value = 'TỔNG HỢP HÓA ĐƠN CHỦ SÂN THEO THÁNG';
  bBanner.font = { name: 'Segoe UI', size: 10, bold: true, color: { argb: 'FF1E293B' } };
  bBanner.fill = SUBHEADER_FILL;
  wsCauThang.getRow(billSecRow).height = 22;

  const bHeaderRow = wsCauThang.getRow(billSecRow + 1);
  bHeaderRow.values = [
    'Tháng',
    'Trạng thái',
    'Tiền sân (đ)',
    'Mua cầu Đ.tháng (đ)',
    'Thêm giờ T.trước (đ)',
    'Bù trừ Đ.kỳ (đ)',
    'Cần thu MAIN (đ)',
    'Mỗi người (đ)',
    'Trả chủ sân',
    'Mua cầu vào Kho',
  ];
  styleTableHeaderRow(bHeaderRow);

  model.monthlyBillSummaries.forEach((b, idx) => {
    const r = wsCauThang.getRow(billSecRow + 2 + idx);
    r.values = [
      b.month,
      b.statusLabel,
      b.courtFee,
      b.shuttleTubeAmount,
      b.prevOvertimeFee,
      b.carryIn,
      b.toCollect,
      b.perMember,
      b.venuePaidLabel,
      b.shuttlePurchasedLabel,
    ];
    styleDataRow(
      r,
      idx % 2 === 1,
      { 3: VND_FMT, 4: VND_FMT, 5: VND_FMT, 6: VND_FMT, 7: VND_FMT, 8: VND_FMT },
      [],
      [1, 2, 9, 10]
    );
  });
  finalizeSheetLayout(wsCauThang, [12, 12, 18, 15, 16, 15, 15, 15, 14, 28]);

  // --------------------------------------------------------------------------
  // SHEET 6: SO_5_QUY
  // --------------------------------------------------------------------------
  const wsSo5Quy = wb.addWorksheet(nameSo5Quy);
  applyTitleBanner(
    wsSo5Quy,
    11,
    'SỔ THU / CHI & CHUYỂN QUỸ CHI TIẾT (5 QUỸ CLB)',
    `CLB: ${model.clubName}  •  Kỳ: ${range.label}  •  Số bút toán: ${model.fundLedgerRows.length}`
  );
  const qHeader = wsSo5Quy.getRow(4);
  qHeader.values = [
    'Ngày',
    'Tháng',
    'Tên Quỹ',
    'Loại bút toán',
    'Khoản mục',
    'Mã TV',
    'Thành viên',
    'Số tiền gốc (đ)',
    'Biến động Quỹ có dấu (đ)',
    'Biến động cầu (cái)',
    'Ghi chú',
  ];
  styleTableHeaderRow(qHeader);

  const qStart = 5;
  if (model.fundLedgerRows.length === 0) {
    const r = wsSo5Quy.getRow(5);
    r.values = ['—', '—', '—', '—', 'Không có bút toán quỹ trong kỳ', '', '', 0, fCell('H5', 0), 0, '—'];
    styleDataRow(r, false, { 8: VND_FMT, 9: VND_FMT, 10: INT_FMT }, [], [1, 2, 4, 6]);
  } else {
    model.fundLedgerRows.forEach((f, idx) => {
      const rowNum = qStart + idx;
      const r = wsSo5Quy.getRow(rowNum);
      const signedFormula =
        f.entryTypeLabel === 'Điều chỉnh'
          ? f.signedAmount
          : fCell(
              `IF(OR(D${rowNum}="Thu (+)",D${rowNum}="Chuyển đến (+)"),H${rowNum},-H${rowNum})`,
              f.signedAmount
            );
      r.values = [
        formatDateVN(f.date),
        f.month,
        f.fundLabel,
        f.entryTypeLabel,
        f.categoryLabel,
        f.memberId,
        f.memberName,
        f.rawAmount,
        signedFormula,
        f.shuttleQtyDelta,
        f.note,
      ];
      styleDataRow(r, idx % 2 === 1, { 8: VND_FMT, 9: VND_FMT, 10: INT_FMT }, [], [1, 2, 4, 6]);
    });
  }
  const qEnd = qStart + Math.max(1, model.fundLedgerRows.length) - 1;
  const qTotRow = qEnd + 1;
  const qTot = wsSo5Quy.getRow(qTotRow);
  const sumQSigned = model.fundLedgerRows.reduce((s, f) => s + f.signedAmount, 0);
  const sumQShuttle = model.fundLedgerRows.reduce((s, f) => s + f.shuttleQtyDelta, 0);
  qTot.values = [
    'TỔNG PHÁT SINH QUỸ',
    '',
    `${model.fundLedgerRows.length} bút toán`,
    '',
    '',
    '',
    '',
    '',
    fCell(`SUM(I${qStart}:I${qEnd})`, sumQSigned),
    fCell(`SUM(J${qStart}:J${qEnd})`, sumQShuttle),
    '',
  ];
  styleTotalRow(qTot, { 9: VND_FMT, 10: INT_FMT });
  finalizeSheetLayout(wsSo5Quy, [13, 10, 24, 16, 24, 11, 16, 15, 20, 14, 34]);

  // --------------------------------------------------------------------------
  // SHEET 7: KHO_CAU
  // --------------------------------------------------------------------------
  const wsKhoCau = wb.addWorksheet(nameKhoCau);
  applyTitleBanner(
    wsKhoCau,
    11,
    'NHẬT KÝ NHẬP / XUẤT / TỒN KHO CẦU CLB',
    `CLB: ${model.clubName}  •  Kỳ: ${range.label}  •  Quy ước: ${model.shuttlesPerTube} cái/ống`
  );
  const kHeader = wsKhoCau.getRow(4);
  kHeader.values = [
    'Ngày',
    'Giờ',
    'Nguồn / Loại phát sinh',
    'Mã TV',
    'Người liên quan',
    'Biến động (ống)',
    'Biến động (cái)',
    'Giá trị (đ)',
    'Tồn lũy kế (cái)',
    'Tồn lũy kế (ống)',
    'Ghi chú chi tiết',
  ];
  styleTableHeaderRow(kHeader);

  // Row 5 = Tồn đầu kỳ (trước startDate)
  const kOpeningRow = 5;
  const rOpen = wsKhoCau.getRow(kOpeningRow);
  rOpen.values = [
    range.startDate ? formatDateVN(range.startDate) : 'Đầu kỳ',
    '00:00',
    'Tồn kho đầu kỳ',
    '',
    '',
    0,
    0,
    0,
    model.shuttleStockOpeningQty,
    fCell(`ROUND(I${kOpeningRow}/${model.shuttlesPerTube},2)`, Number((model.shuttleStockOpeningQty / model.shuttlesPerTube).toFixed(2))),
    'Số cầu tồn trước ngày bắt đầu kỳ báo cáo',
  ];
  styleDataRow(
    rOpen,
    false,
    { 6: DEC_FMT, 7: INT_FMT, 8: VND_FMT, 9: INT_FMT, 10: DEC_FMT },
    [],
    [1, 2, 4]
  );

  const kStart = 6;
  model.shuttleEvents.forEach((ev, idx) => {
    const rowNum = kStart + idx;
    const prevRow = rowNum - 1;
    const r = wsKhoCau.getRow(rowNum);
    r.values = [
      formatDateVN(ev.date),
      ev.timeStr,
      ev.sourceLabel,
      ev.memberId,
      ev.memberName,
      fCell(`ROUND(G${rowNum}/${model.shuttlesPerTube},2)`, ev.tubesDelta),
      ev.piecesDelta,
      ev.amount,
      fCell(`I${prevRow}+G${rowNum}`, ev.runningStock),
      fCell(`ROUND(I${rowNum}/${model.shuttlesPerTube},2)`, ev.runningTubes),
      ev.note,
    ];
    styleDataRow(
      r,
      idx % 2 === 1,
      { 6: DEC_FMT, 7: INT_FMT, 8: VND_FMT, 9: INT_FMT, 10: DEC_FMT },
      [],
      [1, 2, 4]
    );
  });

  const kEnd = model.shuttleEvents.length > 0 ? kStart + model.shuttleEvents.length - 1 : kOpeningRow;
  const kTotRow = kEnd + 1;
  const kTot = wsKhoCau.getRow(kTotRow);
  const sumKAmount = model.shuttleEvents.reduce((s, e) => s + e.amount, 0);
  kTot.values = [
    'TỔNG BIẾN ĐỘNG & TỒN CUỐI',
    '',
    `${model.shuttleEvents.length} phát sinh`,
    '',
    '',
    fCell(`ROUND(G${kTotRow}/${model.shuttlesPerTube},2)`, Number((model.shuttleStockDeltaInPeriod / model.shuttlesPerTube).toFixed(2))),
    fCell(`SUM(G${kOpeningRow}:G${kEnd})`, model.shuttleStockDeltaInPeriod),
    fCell(`SUM(H${kOpeningRow}:H${kEnd})`, sumKAmount),
    fCell(`I${kEnd}`, model.shuttleStockClosingQty),
    fCell(`ROUND(I${kTotRow}/${model.shuttlesPerTube},2)`, Number((model.shuttleStockClosingQty / model.shuttlesPerTube).toFixed(2))),
    '',
  ];
  styleTotalRow(kTot, { 6: DEC_FMT, 7: INT_FMT, 8: VND_FMT, 9: INT_FMT, 10: DEC_FMT });
  finalizeSheetLayout(wsKhoCau, [13, 8, 22, 11, 16, 13, 14, 15, 15, 14, 36]);

  // --------------------------------------------------------------------------
  // SHEET 8: LICH_SU_TT
  // --------------------------------------------------------------------------
  const wsLichSu = wb.addWorksheet(nameLichSuTT);
  applyTitleBanner(
    wsLichSu,
    8,
    'LỊCH SỬ THANH TOÁN & ĐỐI SOÁT (SETTLEMENTS)',
    `CLB: ${model.clubName}  •  Kỳ: ${range.label}  •  Số giao dịch: ${model.settlements.length}`
  );
  const lsHeader = wsLichSu.getRow(4);
  lsHeader.values = [
    'Ngày thu',
    'Mục',
    'Người trả',
    'Người nhận',
    'Số tiền (đ)',
    'Hình thức',
    'Trạng thái đối soát',
    'Ghi chú',
  ];
  styleTableHeaderRow(lsHeader);

  const lsStart = 5;
  if (model.settlements.length === 0) {
    const r = wsLichSu.getRow(5);
    r.values = ['—', '—', 'Không có giao dịch thanh toán trong kỳ', '—', 0, '—', '—', '—'];
    styleDataRow(r, false, { 5: VND_FMT }, [], [1, 2, 6, 7]);
  } else {
    model.settlements.forEach((st, idx) => {
      const r = wsLichSu.getRow(lsStart + idx);
      r.values = [
        formatDateVN(st.settledDate),
        st.categoryLabel,
        st.fromName,
        st.toName,
        st.amount,
        st.methodLabel,
        st.reconciledLabel,
        st.note,
      ];
      styleDataRow(r, idx % 2 === 1, { 5: VND_FMT }, [], [1, 2, 6, 7]);
    });
  }
  const lsEnd = lsStart + Math.max(1, model.settlements.length) - 1;
  const lsTotRow = lsEnd + 1;
  const lsTot = wsLichSu.getRow(lsTotRow);
  const sumLsAmt = model.settlements.reduce((s, x) => s + x.amount, 0);
  lsTot.values = [
    'TỔNG ĐÃ THANH TOÁN',
    '',
    `${model.settlements.length} giao dịch`,
    '',
    fCell(`SUM(E${lsStart}:E${lsEnd})`, sumLsAmt),
    '',
    '',
    '',
  ];
  styleTotalRow(lsTot, { 5: VND_FMT });
  finalizeSheetLayout(wsLichSu, [13, 12, 18, 18, 16, 15, 22, 34]);

  // --------------------------------------------------------------------------
  // SHEET 2: THEO_TUNG_NGUOI (công thức SUMIFS / COUNTIFS liên kết sang Sheets 3, 5, 6, 7)
  // --------------------------------------------------------------------------
  applyTitleBanner(
    wsTheoNguoi,
    17,
    'BẢNG THU / CHI / CÔNG NỢ CHI TIẾT THEO TỪNG THÀNH VIÊN',
    `CLB: ${model.clubName}  •  Kỳ: ${range.label}  •  Toàn bộ cột phát sinh dùng công thức SUMIFS/COUNTIFS tự động`
  );
  const tnHeader = wsTheoNguoi.getRow(4);
  tnHeader.values = [
    'Mã TV',
    'Thành viên',
    'Nhóm',
    'Số buổi cầu',
    'Số buổi nhậu',
    '[1] Cầu tháng (đ)',
    '[1] Đã đóng tháng (đ)',
    '[2] VL & Phát sinh (đ)',
    '[3] Chia ăn nhậu (đ)',
    'Đã ứng / Góp món (đ)',
    'Góp cầu / Mua ngoài (đ)',
    'Nạp/Rút cọc (đ)',
    'Tổng phát sinh phải đóng (đ)',
    'Hiện nợ [1] Cầu tháng',
    'Hiện nợ [2] VL & PS',
    'Hiện nợ [3] Nhậu',
    'Thực chuyển hiện tại (1+2+3)',
  ];
  styleTableHeaderRow(tnHeader);

  const tnStart = 5;
  model.memberSummaries.forEach((ms, idx) => {
    const rNum = tnStart + idx;
    const r = wsTheoNguoi.getRow(rNum);
    r.values = [
      ms.memberId,
      ms.name,
      ms.typeLabel,
      fCell(
        `COUNTIFS('${nameDiemDanh}'!$C$${ddStart}:$C$${ddEnd},A${rNum},'${nameDiemDanh}'!$B$${ddStart}:$B$${ddEnd},"Cầu lông")`,
        ms.badmintonCount
      ),
      fCell(
        `COUNTIFS('${nameDiemDanh}'!$C$${ddStart}:$C$${ddEnd},A${rNum},'${nameDiemDanh}'!$B$${ddStart}:$B$${ddEnd},"Ăn nhậu")`,
        ms.drinkingCount
      ),
      fCell(
        `SUMIFS('${nameCauThang}'!$F$${ctStart}:$F$${ctEnd},'${nameCauThang}'!$B$${ctStart}:$B$${ctEnd},A${rNum})`,
        ms.monthlyDuesTotal
      ),
      fCell(
        `SUMIFS('${nameCauThang}'!$G$${ctStart}:$G$${ctEnd},'${nameCauThang}'!$B$${ctStart}:$B$${ctEnd},A${rNum})`,
        ms.monthlyDuesPaid
      ),
      fCell(
        `SUMIFS('${nameDiemDanh}'!$G$${ddStart}:$G$${ddEnd},'${nameDiemDanh}'!$C$${ddStart}:$C$${ddEnd},A${rNum},'${nameDiemDanh}'!$B$${ddStart}:$B$${ddEnd},"Cầu lông")`,
        ms.badmintonExtraFee
      ),
      fCell(
        `SUMIFS('${nameDiemDanh}'!$G$${ddStart}:$G$${ddEnd},'${nameDiemDanh}'!$C$${ddStart}:$C$${ddEnd},A${rNum},'${nameDiemDanh}'!$B$${ddStart}:$B$${ddEnd},"Ăn nhậu")`,
        ms.drinkingFee
      ),
      fCell(
        `SUMIFS('${nameDiemDanh}'!$H$${ddStart}:$H$${ddEnd},'${nameDiemDanh}'!$C$${ddStart}:$C$${ddEnd},A${rNum})`,
        ms.contributedInSessions
      ),
      fCell(
        `SUMIFS('${nameKhoCau}'!$H$${kOpeningRow}:$H$${kEnd},'${nameKhoCau}'!$D$${kOpeningRow}:$D$${kEnd},A${rNum})`,
        ms.shuttleContribAmount
      ),
      fCell(
        `SUMIFS('${nameSo5Quy}'!$I$${qStart}:$I$${qEnd},'${nameSo5Quy}'!$F$${qStart}:$F$${qEnd},A${rNum},'${nameSo5Quy}'!$C$${qStart}:$C$${qEnd},"3. Quỹ Cọc & Ký quỹ")`,
        ms.depositNet
      ),
      fCell(`F${rNum}+H${rNum}+I${rNum}`, ms.totalBilledInPeriod),
      ms.currentDebtCol1,
      ms.currentDebtCol2,
      ms.currentDebtCol3,
      fCell(`N${rNum}+O${rNum}+P${rNum}`, ms.currentDebtNet),
    ];
    styleDataRow(
      r,
      idx % 2 === 1,
      {
        4: INT_FMT,
        5: INT_FMT,
        6: VND_FMT,
        7: VND_FMT,
        8: VND_FMT,
        9: VND_FMT,
        10: VND_FMT,
        11: VND_FMT,
        12: VND_FMT,
        13: VND_FMT,
        14: VND_FMT,
        15: VND_FMT,
        16: VND_FMT,
        17: VND_FMT,
      },
      [],
      [1, 3]
    );
  });

  const tnEnd = tnStart + Math.max(1, model.memberSummaries.length) - 1;
  const tnTotRow = tnEnd + 1;
  const tnTot = wsTheoNguoi.getRow(tnTotRow);
  const tnSumFormula = (col: string, val: number) => fCell(`SUM(${col}${tnStart}:${col}${tnEnd})`, val);
  tnTot.values = [
    'TỔNG CỘNG',
    `${model.memberSummaries.length} người`,
    '',
    tnSumFormula('D', model.memberSummaries.reduce((s, m) => s + m.badmintonCount, 0)),
    tnSumFormula('E', model.memberSummaries.reduce((s, m) => s + m.drinkingCount, 0)),
    tnSumFormula('F', model.memberSummaries.reduce((s, m) => s + m.monthlyDuesTotal, 0)),
    tnSumFormula('G', model.memberSummaries.reduce((s, m) => s + m.monthlyDuesPaid, 0)),
    tnSumFormula('H', model.memberSummaries.reduce((s, m) => s + m.badmintonExtraFee, 0)),
    tnSumFormula('I', model.memberSummaries.reduce((s, m) => s + m.drinkingFee, 0)),
    tnSumFormula('J', model.memberSummaries.reduce((s, m) => s + m.contributedInSessions, 0)),
    tnSumFormula('K', model.memberSummaries.reduce((s, m) => s + m.shuttleContribAmount, 0)),
    tnSumFormula('L', model.memberSummaries.reduce((s, m) => s + m.depositNet, 0)),
    tnSumFormula('M', model.memberSummaries.reduce((s, m) => s + m.totalBilledInPeriod, 0)),
    tnSumFormula('N', model.memberSummaries.reduce((s, m) => s + m.currentDebtCol1, 0)),
    tnSumFormula('O', model.memberSummaries.reduce((s, m) => s + m.currentDebtCol2, 0)),
    tnSumFormula('P', model.memberSummaries.reduce((s, m) => s + m.currentDebtCol3, 0)),
    tnSumFormula('Q', model.memberSummaries.reduce((s, m) => s + m.currentDebtNet, 0)),
  ];
  styleTotalRow(tnTot, {
    4: INT_FMT,
    5: INT_FMT,
    6: VND_FMT,
    7: VND_FMT,
    8: VND_FMT,
    9: VND_FMT,
    10: VND_FMT,
    11: VND_FMT,
    12: VND_FMT,
    13: VND_FMT,
    14: VND_FMT,
    15: VND_FMT,
    16: VND_FMT,
    17: VND_FMT,
  });
  finalizeSheetLayout(
    wsTheoNguoi,
    [11, 18, 12, 12, 12, 15, 16, 16, 16, 17, 17, 15, 18, 16, 16, 16, 19]
  );

  // --------------------------------------------------------------------------
  // SHEET 1: TONG_QUAN (Phương trình Vàng Ngân hàng + Đầu kỳ / Phát sinh / Cuối kỳ)
  // --------------------------------------------------------------------------
  applyTitleBanner(
    wsTongQuan,
    5,
    `BÁO CÁO TỔNG QUAN TÀI CHÍNH — ${model.clubName.toUpperCase()}`,
    `Kỳ báo cáo: ${range.label}  •  Thủ quỹ: ${model.treasurerName}  •  Xuất ngày ${model.generatedAt}`
  );
  const tqHeader = wsTongQuan.getRow(4);
  tqHeader.values = [
    '5 Chiếc Ví (Quỹ CLB) + Khay Trung chuyển',
    'Số dư đầu kỳ (đ)',
    'Phát sinh trong kỳ (đ)',
    'Số dư cuối kỳ (đ)',
    'Ghi chú kế toán',
  ];
  styleTableHeaderRow(tqHeader);

  const fundNotes: Record<string, string> = {
    OPERATING_FUND: 'Tiền sân thu − Đã trả chủ sân + Cầu Kho đánh lẻ',
    RESERVE_FUND: 'Tiền dư chốt tháng chuyển vào, sinh nhật, giao lưu',
    DEPOSIT_FUND: 'Dòng tiền ròng cọc thành viên (+) & đặt cọc chủ sân (−)',
    SHUTTLE_INVENTORY: 'Tiền mặt chi mua cầu nhập kho (−) / thu hoàn (+)',
    DRINKING_EVENT_FUND: 'Quỹ liên hoan tách riêng 100% khỏi tiền sân',
    TREASURER_CLEARING: 'Tiền nhậu giữ hộ chờ trả chủ chi sau Đối soát 1+2+3',
  };

  model.fundRows.forEach((f, idx) => {
    const rNum = 5 + idx;
    const r = wsTongQuan.getRow(rNum);
    const inPeriodCell = f.formulaFundLabel
      ? fCell(
          `SUMIFS('${nameSo5Quy}'!$I$${qStart}:$I$${qEnd},'${nameSo5Quy}'!$C$${qStart}:$C$${qEnd},"${f.formulaFundLabel}")`,
          f.inPeriod
        )
      : f.inPeriod;
    r.values = [
      f.label,
      f.opening,
      inPeriodCell,
      fCell(`B${rNum}+C${rNum}`, f.closing),
      fundNotes[f.fundId] || '',
    ];
    styleDataRow(r, idx % 2 === 1, { 2: VND_FMT, 3: VND_FMT, 4: VND_FMT });
  });

  const bankRowNum = 5 + model.fundRows.length; // Row 11
  const bankRow = wsTongQuan.getRow(bankRowNum);
  bankRow.values = [
    'SỐ DƯ KỲ VỌNG TK NGÂN HÀNG THỦ QUỸ',
    fCell('SUM(B5:B10)', model.expectedBankOpening),
    fCell('SUM(C5:C10)', model.expectedBankInPeriod),
    fCell('SUM(D5:D10)', model.expectedBankClosing),
    'Phải khớp với số dư thực tế trong app Ngân hàng của Thủ quỹ',
  ];
  styleTotalRow(bankRow, { 2: VND_FMT, 3: VND_FMT, 4: VND_FMT });

  // Bảng 2 trên Tong_Quan: Kho cầu & Tài sản ròng
  const assetBannerRow = bankRowNum + 2;
  wsTongQuan.mergeCells(`A${assetBannerRow}:E${assetBannerRow}`);
  const ab = wsTongQuan.getCell(`A${assetBannerRow}`);
  ab.value = 'KHO CẦU CLB, CÔNG NỢ PHẢI THU & TÀI SẢN RÒNG THỰC TẾ';
  ab.font = { name: 'Segoe UI', size: 10, bold: true, color: { argb: 'FF1E293B' } };
  ab.fill = SUBHEADER_FILL;
  wsTongQuan.getRow(assetBannerRow).height = 22;

  const ahRow = wsTongQuan.getRow(assetBannerRow + 1);
  ahRow.values = ['Chỉ tiêu', 'Đầu kỳ', 'Phát sinh kỳ', 'Cuối kỳ / Hiện tại', 'Diễn giải'];
  styleTableHeaderRow(ahRow);

  const stockRowNum = assetBannerRow + 2;
  const rStock = wsTongQuan.getRow(stockRowNum);
  rStock.values = [
    `Kho cầu tồn (số cái, ${model.shuttlesPerTube} cái/ống)`,
    fCell(`'${nameKhoCau}'!I${kOpeningRow}`, model.shuttleStockOpeningQty),
    fCell(`SUM('${nameKhoCau}'!G${kOpeningRow}:G${kEnd})`, model.shuttleStockDeltaInPeriod),
    fCell(`B${stockRowNum}+C${stockRowNum}`, model.shuttleStockClosingQty),
    `Giá bình quân ~${model.shuttleStockAvgPrice.toLocaleString('vi-VN')}đ/cái`,
  ];
  styleDataRow(rStock, false, { 2: INT_FMT, 3: INT_FMT, 4: INT_FMT });

  const stockValRowNum = stockRowNum + 1;
  const rStockVal = wsTongQuan.getRow(stockValRowNum);
  rStockVal.values = [
    'Giá trị cầu tồn kho (Tài sản phi tiền mặt)',
    '',
    '',
    model.shuttleStockValueClosing,
    'Số cái tồn (nếu >0) × Giá nhập bình quân',
  ];
  styleDataRow(rStockVal, true, { 4: VND_FMT });

  const recRowNum = stockValRowNum + 1;
  const rRec = wsTongQuan.getRow(recRowNum);
  rRec.values = [
    'Công nợ cầu chưa thu (Cầu tháng + VL + Cầu kho PS)',
    '',
    '',
    model.receivablesClosing,
    'Xem chi tiết tại tab Theo_Tung_Nguoi / Cau_Thang',
  ];
  styleDataRow(rRec, false, { 4: VND_FMT });

  const netWorthRowNum = recRowNum + 1;
  const rNet = wsTongQuan.getRow(netWorthRowNum);
  rNet.values = [
    'TÀI SẢN RÒNG THỰC CỦA CLB',
    '',
    '',
    model.netWorthClosing,
    `TK Ngân hàng + Phải thu + Cọc sân (${model.venueDepositClosing.toLocaleString('vi-VN')}đ) + Giá trị cầu − Nợ cọc TV (${model.memberDepositLiabilityClosing.toLocaleString('vi-VN')}đ) − Dư góp cầu (${model.carryOverCreditsClosing.toLocaleString('vi-VN')}đ) − Tiền nhậu giữ hộ`,
  ];
  styleTotalRow(rNet, { 4: VND_FMT });

  // Bảng 3 trên Tong_Quan: Tóm tắt chi tiêu theo kỳ lọc
  const actBannerRow = netWorthRowNum + 2;
  wsTongQuan.mergeCells(`A${actBannerRow}:E${actBannerRow}`);
  const actB = wsTongQuan.getCell(`A${actBannerRow}`);
  actB.value = `HOẠT ĐỘNG TRONG KỲ (${range.label.toUpperCase()})`;
  actB.font = { name: 'Segoe UI', size: 10, bold: true, color: { argb: 'FF1E293B' } };
  actB.fill = SUBHEADER_FILL;
  wsTongQuan.getRow(actBannerRow).height = 22;

  const actItems: Array<[string, ExcelJS.CellValue, string]> = [
    [
      'Tổng chi các buổi Cầu lông trong kỳ',
      fCell(
        `SUMIF('${nameBuoiChoi}'!$B$${bcStart}:$B$${bcEnd},"Cầu lông",'${nameBuoiChoi}'!$K$${bcStart}:$K$${bcEnd})`,
        model.sessions.filter((s) => s.typeLabel === 'Cầu lông').reduce((sum, s) => sum + s.totalAmount, 0)
      ),
      `Lấy từ sheet ${nameBuoiChoi}`,
    ],
    [
      'Tổng chi các buổi Ăn nhậu trong kỳ',
      fCell(
        `SUMIF('${nameBuoiChoi}'!$B$${bcStart}:$B$${bcEnd},"Ăn nhậu",'${nameBuoiChoi}'!$K$${bcStart}:$K$${bcEnd})`,
        model.sessions.filter((s) => s.typeLabel === 'Ăn nhậu').reduce((sum, s) => sum + s.totalAmount, 0)
      ),
      `Lấy từ sheet ${nameBuoiChoi}`,
    ],
    [
      'Tổng Cầu tháng đã thu trong kỳ',
      fCell(`SUM('${nameCauThang}'!G${ctStart}:G${ctEnd})`, sumCtPaid),
      `Lấy từ sheet ${nameCauThang}`,
    ],
    [
      'Tổng thanh toán qua Settlements trong kỳ',
      fCell(`SUM('${nameLichSuTT}'!E${lsStart}:E${lsEnd})`, sumLsAmt),
      `Lấy từ sheet ${nameLichSuTT}`,
    ],
  ];
  actItems.forEach(([lbl, formulaCell, note], idx) => {
    const r = wsTongQuan.getRow(actBannerRow + 1 + idx);
    r.values = [lbl, '', '', formulaCell, note];
    styleDataRow(r, idx % 2 === 1, { 4: VND_FMT });
  });

  finalizeSheetLayout(wsTongQuan, [38, 18, 18, 20, 48]);

  // --------------------------------------------------------------------------
  // TÙY CHỌN: TÁCH MỖI THÀNH VIÊN THÀNH 1 SHEET RIÊNG TRONG CÙNG FILE
  // --------------------------------------------------------------------------
  if (options.includePerMemberSheets) {
    for (const ms of model.memberSummaries) {
      const pm = preparePersonalExportModel(rawDataset, ms.memberId, range, {
        isEditor: options.isEditor,
      });
      const sheetTitle = sanitizeSheetName(`TV_${ms.name}`, usedNames);
      const wsMem = wb.addWorksheet(sheetTitle);
      appendPersonalStatementSheet(wsMem, pm, 'COMBINED_SINGLE_SHEET');
    }
  }

  const buffer = toArrayBuffer(await wb.xlsx.writeBuffer());
  const scopeSlug = options.includePerMemberSheets ? 'CLB_DayDu_Va_TungNguoi' : 'CLB_TongHop';
  return {
    buffer,
    filename: `BaoCao_${scopeSlug}_${range.fileSlug}.xlsx`,
  };
}

/**
 * Tạo File Excel Sao kê Cá nhân riêng cho đúng 1 thành viên (3 Sheet với công thức đầy đủ).
 */
export async function generatePersonalExcelBuffer(
  rawDataset: ClubDataset,
  memberId: string,
  range: ResolvedExcelRange,
  options: { isEditor: boolean }
): Promise<{ buffer: ArrayBuffer; filename: string }> {
  const ExcelJSModule = (await import('exceljs')).default;
  const wb = new ExcelJSModule.Workbook();
  wb.creator = 'LongCa Club App';
  wb.created = new Date();
  wb.calcProperties.fullCalcOnLoad = true;

  const pm = preparePersonalExportModel(rawDataset, memberId, range, options);
  const usedNames = new Set<string>();
  const sOverview = sanitizeSheetName('Tong_Quan_Ca_Nhan', usedNames);
  const sSessions = sanitizeSheetName('Buoi_Choi_&_Thu_Chi', usedNames);
  const sMonthly = sanitizeSheetName('Cau_Thang_&_Gop_Cau', usedNames);

  const wsOverview = wb.addWorksheet(sOverview);
  const wsSessions = wb.addWorksheet(sSessions);
  const wsMonthly = wb.addWorksheet(sMonthly);

  // SHEET 2: BUOI_CHOI_&_THU_CHI
  applyTitleBanner(
    wsSessions,
    8,
    `CHI TIẾT BUỔI CHƠI & THANH TOÁN — ${pm.member.name.toUpperCase()}`,
    `Kỳ: ${range.label}  •  Số buổi tham gia: ${pm.attendances.length}`
  );
  const sHdr = wsSessions.getRow(4);
  sHdr.values = [
    'Ngày',
    'Loại',
    'Hình thức',
    'Tên buổi chơi',
    'Phải đóng (đ)',
    'Đã ứng / Góp (đ)',
    'Chênh lệch (đ)',
    'Trạng thái',
  ];
  styleTableHeaderRow(sHdr);

  const sStart = 5;
  if (pm.attendances.length === 0) {
    const r = wsSessions.getRow(5);
    r.values = ['—', '—', '—', 'Không có buổi tham gia trong kỳ', 0, 0, fCell('E5-F5', 0), '—'];
    styleDataRow(r, false, { 5: VND_FMT, 6: VND_FMT, 7: VND_FMT }, [], [1, 2, 8]);
  } else {
    pm.attendances.forEach((a, idx) => {
      const rowNum = sStart + idx;
      const r = wsSessions.getRow(rowNum);
      r.values = [
        formatDateVN(a.date),
        a.sessionTypeLabel,
        a.sessionModeLabel,
        a.sessionTitle,
        a.feeAmount,
        a.contributedAmount,
        fCell(`E${rowNum}-F${rowNum}`, a.feeAmount - a.contributedAmount),
        a.statusLabel,
      ];
      styleDataRow(r, idx % 2 === 1, { 5: VND_FMT, 6: VND_FMT, 7: VND_FMT }, [], [1, 2, 8]);
    });
  }
  const sEnd = sStart + Math.max(1, pm.attendances.length) - 1;
  const sTotRow = sEnd + 1;
  const sumSFee = pm.attendances.reduce((s, a) => s + a.feeAmount, 0);
  const sumSContrib = pm.attendances.reduce((s, a) => s + a.contributedAmount, 0);
  const sTot = wsSessions.getRow(sTotRow);
  sTot.values = [
    'TỔNG BUỔI CHƠI',
    '',
    '',
    `${pm.attendances.length} lượt`,
    fCell(`SUM(E${sStart}:E${sEnd})`, sumSFee),
    fCell(`SUM(F${sStart}:F${sEnd})`, sumSContrib),
    fCell(`SUM(G${sStart}:G${sEnd})`, sumSFee - sumSContrib),
    '',
  ];
  styleTotalRow(sTot, { 5: VND_FMT, 6: VND_FMT, 7: VND_FMT });

  // Settlements & Cọc thành viên phía dưới Sheet 2
  const stBannerRow = sTotRow + 2;
  wsSessions.mergeCells(`A${stBannerRow}:H${stBannerRow}`);
  const stBanner = wsSessions.getCell(`A${stBannerRow}`);
  stBanner.value = 'LỊCH SỬ THANH TOÁN & TIỀN CỌC TRONG KỲ';
  stBanner.font = { name: 'Segoe UI', size: 10, bold: true, color: { argb: 'FF1E293B' } };
  stBanner.fill = SUBHEADER_FILL;
  wsSessions.getRow(stBannerRow).height = 21;

  const stHdr = wsSessions.getRow(stBannerRow + 1);
  stHdr.values = ['Ngày', 'Loại GD', 'Người trả', 'Người nhận', 'Số tiền (đ)', 'Hình thức', 'Trạng thái', 'Ghi chú'];
  styleTableHeaderRow(stHdr);

  const stStart = stBannerRow + 2;
  let stCur = stStart;
  if (pm.settlements.length === 0 && pm.memberFundEntries.length === 0) {
    const r = wsSessions.getRow(stCur);
    r.values = ['—', '—', 'Không có giao dịch thanh toán / cọc trong kỳ', '—', 0, '—', '—', '—'];
    styleDataRow(r, false, { 5: VND_FMT }, [], [1, 2, 6, 7]);
    stCur += 1;
  } else {
    pm.settlements.forEach((st, idx) => {
      const r = wsSessions.getRow(stCur);
      r.values = [
        formatDateVN(st.settledDate),
        st.categoryLabel,
        st.fromName,
        st.toName,
        st.amount,
        st.methodLabel,
        st.reconciledLabel,
        st.note,
      ];
      styleDataRow(r, idx % 2 === 1, { 5: VND_FMT }, [], [1, 2, 6, 7]);
      stCur += 1;
    });
    pm.memberFundEntries.forEach((fe, idx) => {
      const r = wsSessions.getRow(stCur);
      r.values = [
        formatDateVN(fe.date),
        fe.categoryLabel,
        fe.memberName,
        pm.treasurerName,
        fe.signedAmount,
        fe.entryTypeLabel,
        fe.fundLabel,
        fe.note,
      ];
      styleDataRow(r, (pm.settlements.length + idx) % 2 === 1, { 5: VND_FMT }, [], [1, 2, 6]);
      stCur += 1;
    });
  }
  const stEnd = stCur - 1;
  const stTot = wsSessions.getRow(stCur);
  const sumStAmt = pm.settlements.reduce((s, x) => s + x.amount, 0);
  const sumFeAmt = pm.memberFundEntries.reduce((s, x) => s + x.signedAmount, 0);
  stTot.values = [
    'TỔNG THANH TOÁN / CỌC',
    '',
    '',
    '',
    fCell(`SUM(E${stStart}:E${stEnd})`, sumStAmt + sumFeAmt),
    '',
    '',
    '',
  ];
  styleTotalRow(stTot, { 5: VND_FMT });
  finalizeSheetLayout(wsSessions, [13, 14, 18, 28, 16, 16, 16, 18]);

  // SHEET 3: CAU_THANG_&_GOP_CAU
  applyTitleBanner(
    wsMonthly,
    8,
    `CẦU LÔNG THÁNG [1] & GÓP CẦU — ${pm.member.name.toUpperCase()}`,
    `Kỳ: ${range.label}`
  );
  const mHdr = wsMonthly.getRow(4);
  mHdr.values = [
    'Tháng',
    'Thành viên',
    'Suất gốc (đ)',
    'Trừ góp cầu (đ)',
    'Phải đóng (đ)',
    'Đã đóng (đ)',
    'Còn thiếu (đ)',
    'Trạng thái / Ghi chú',
  ];
  styleTableHeaderRow(mHdr);

  const mStart = 5;
  if (pm.monthlyDues.length === 0) {
    const r = wsMonthly.getRow(5);
    r.values = ['—', pm.member.name, 0, 0, fCell('C5-D5', 0), 0, fCell('E5-F5', 0), 'Không có hóa đơn tháng trong kỳ'];
    styleDataRow(r, false, { 3: VND_FMT, 4: VND_FMT, 5: VND_FMT, 6: VND_FMT, 7: VND_FMT }, [], [1]);
  } else {
    pm.monthlyDues.forEach((d, idx) => {
      const rowNum = mStart + idx;
      const r = wsMonthly.getRow(rowNum);
      r.values = [
        d.month,
        d.memberName,
        d.baseAmount,
        d.creditAmount,
        fCell(`MAX(0,C${rowNum}-D${rowNum})`, d.amount),
        d.paidAmount,
        fCell(`E${rowNum}-F${rowNum}`, d.unpaidAmount),
        [d.statusLabel, d.paidAt ? formatDateVN(d.paidAt) : '', d.creditNote].filter(Boolean).join(' · '),
      ];
      styleDataRow(
        r,
        idx % 2 === 1,
        { 3: VND_FMT, 4: VND_FMT, 5: VND_FMT, 6: VND_FMT, 7: VND_FMT },
        [],
        [1]
      );
    });
  }
  const mEnd = mStart + Math.max(1, pm.monthlyDues.length) - 1;
  const mTotRow = mEnd + 1;
  const sumMBase = pm.monthlyDues.reduce((s, d) => s + d.baseAmount, 0);
  const sumMCred = pm.monthlyDues.reduce((s, d) => s + d.creditAmount, 0);
  const sumMAmt = pm.monthlyDues.reduce((s, d) => s + d.amount, 0);
  const sumMPaid = pm.monthlyDues.reduce((s, d) => s + d.paidAmount, 0);
  const sumMUnpaid = pm.monthlyDues.reduce((s, d) => s + d.unpaidAmount, 0);
  const mTot = wsMonthly.getRow(mTotRow);
  mTot.values = [
    'TỔNG CẦU THÁNG',
    `${pm.monthlyDues.length} tháng`,
    fCell(`SUM(C${mStart}:C${mEnd})`, sumMBase),
    fCell(`SUM(D${mStart}:D${mEnd})`, sumMCred),
    fCell(`SUM(E${mStart}:E${mEnd})`, sumMAmt),
    fCell(`SUM(F${mStart}:F${mEnd})`, sumMPaid),
    fCell(`SUM(G${mStart}:G${mEnd})`, sumMUnpaid),
    '',
  ];
  styleTotalRow(mTot, { 3: VND_FMT, 4: VND_FMT, 5: VND_FMT, 6: VND_FMT, 7: VND_FMT });

  // Góp cầu / Mua ngoài phía dưới Sheet 3
  const gBannerRow = mTotRow + 2;
  wsMonthly.mergeCells(`A${gBannerRow}:H${gBannerRow}`);
  const gB = wsMonthly.getCell(`A${gBannerRow}`);
  gB.value = 'CHI TIẾT GÓP CẦU / MUA NGOÀI / XUẤT CẦU KHO';
  gB.font = { name: 'Segoe UI', size: 10, bold: true, color: { argb: 'FF1E293B' } };
  gB.fill = SUBHEADER_FILL;
  wsMonthly.getRow(gBannerRow).height = 21;

  const gHdr = wsMonthly.getRow(gBannerRow + 1);
  gHdr.values = ['Ngày', 'Giờ', 'Hình thức', 'Số ống', 'Số cái', 'Giá trị (đ)', 'Ghi chú', ''];
  styleTableHeaderRow(gHdr);

  const gStart = gBannerRow + 2;
  if (pm.shuttleContribs.length === 0) {
    const r = wsMonthly.getRow(gStart);
    r.values = ['—', '—', 'Không có phát sinh góp/mua cầu trong kỳ', 0, 0, 0, '—', ''];
    styleDataRow(r, false, { 4: DEC_FMT, 5: INT_FMT, 6: VND_FMT }, [], [1, 2]);
  } else {
    pm.shuttleContribs.forEach((c, idx) => {
      const r = wsMonthly.getRow(gStart + idx);
      r.values = [
        formatDateVN(c.date),
        c.timeStr,
        c.modeLabel,
        c.tubes,
        c.pieces,
        c.amount,
        c.note,
        '',
      ];
      styleDataRow(r, idx % 2 === 1, { 4: DEC_FMT, 5: INT_FMT, 6: VND_FMT }, [], [1, 2]);
    });
  }
  const gEnd = gStart + Math.max(1, pm.shuttleContribs.length) - 1;
  const gTot = wsMonthly.getRow(gEnd + 1);
  const sumGCai = pm.shuttleContribs.reduce((s, c) => s + c.pieces, 0);
  const sumGAmt = pm.shuttleContribs.reduce((s, c) => s + c.amount, 0);
  gTot.values = [
    'TỔNG GÓP / MUA CẦU',
    '',
    `${pm.shuttleContribs.length} lần`,
    fCell(`ROUND(E${gEnd + 1}/${pm.shuttlesPerTube},2)`, Number((sumGCai / pm.shuttlesPerTube).toFixed(2))),
    fCell(`SUM(E${gStart}:E${gEnd})`, sumGCai),
    fCell(`SUM(F${gStart}:F${gEnd})`, sumGAmt),
    '',
    '',
  ];
  styleTotalRow(gTot, { 4: DEC_FMT, 5: INT_FMT, 6: VND_FMT });
  finalizeSheetLayout(wsMonthly, [13, 18, 22, 16, 16, 16, 16, 32]);

  // SHEET 1: TONG_QUAN_CA_NHAN (công thức tham chiếu sang Sheet 2 & Sheet 3)
  applyTitleBanner(
    wsOverview,
    4,
    `SAO KÊ CÁ NHÂN: ${pm.member.name.toUpperCase()} (${pm.member.member_id})`,
    `CLB: ${pm.clubName}  •  Kỳ: ${range.label}  •  Thủ quỹ: ${pm.treasurerName}  •  Xuất ngày ${pm.generatedAt}`
  );
  const oHdr = wsOverview.getRow(4);
  oHdr.values = ['Khoản mục phát sinh trong kỳ', 'Số lượng / Lượt', 'Số tiền (đ)', 'Nguồn dữ liệu'];
  styleTableHeaderRow(oHdr);

  const summaryRows: Array<[string, ExcelJS.CellValue, ExcelJS.CellValue, string]> = [
    [
      '[1] Tổng tiền Cầu tháng phải đóng trong kỳ',
      pm.monthlyDues.length,
      fCell(`'${sMonthly}'!E${mTotRow}`, sumMAmt),
      sMonthly,
    ],
    [
      '[1] Tiền Cầu tháng đã đóng trong kỳ',
      pm.monthlyDues.filter((d) => d.paidAmount > 0).length,
      fCell(`'${sMonthly}'!F${mTotRow}`, sumMPaid),
      sMonthly,
    ],
    [
      '[2] Tổng phí Vãng lai & Đánh lẻ phát sinh trong kỳ',
      pm.attendances.filter((a) => a.sessionTypeLabel === 'Cầu lông').length,
      fCell(
        `SUMIF('${sSessions}'!$B$${sStart}:$B$${sEnd},"Cầu lông",'${sSessions}'!$E$${sStart}:$E$${sEnd})`,
        pm.attendances.filter((a) => a.sessionTypeLabel === 'Cầu lông').reduce((s, a) => s + a.feeAmount, 0)
      ),
      sSessions,
    ],
    [
      '[3] Tổng tiền Ăn nhậu chia trong kỳ',
      pm.attendances.filter((a) => a.sessionTypeLabel === 'Ăn nhậu').length,
      fCell(
        `SUMIF('${sSessions}'!$B$${sStart}:$B$${sEnd},"Ăn nhậu",'${sSessions}'!$E$${sStart}:$E$${sEnd})`,
        pm.attendances.filter((a) => a.sessionTypeLabel === 'Ăn nhậu').reduce((s, a) => s + a.feeAmount, 0)
      ),
      sSessions,
    ],
    [
      'Tổng tiền đã ứng trả sân / góp món nhậu',
      '',
      fCell(`'${sSessions}'!F${sTotRow}`, sumSContrib),
      sSessions,
    ],
    [
      'Tổng giá trị Góp cầu / Mua cầu ngoài',
      pm.shuttleContribs.length,
      fCell(`'${sMonthly}'!F${gEnd + 1}`, sumGAmt),
      sMonthly,
    ],
  ];
  summaryRows.forEach(([lbl, cnt, amt, src], idx) => {
    const r = wsOverview.getRow(5 + idx);
    r.values = [lbl, cnt, amt, src];
    styleDataRow(r, idx % 2 === 1, { 2: INT_FMT, 3: VND_FMT });
  });

  // Khối công nợ hiện tại 1+2+3
  const dBannerRow = 5 + summaryRows.length + 1;
  wsOverview.mergeCells(`A${dBannerRow}:D${dBannerRow}`);
  const db = wsOverview.getCell(`A${dBannerRow}`);
  db.value = 'CÔNG NỢ HIỆN TẠI CẦN ĐỐI SOÁT (1 + 2 + 3)';
  db.font = { name: 'Segoe UI', size: 10, bold: true, color: { argb: 'FF1E293B' } };
  db.fill = SUBHEADER_FILL;
  wsOverview.getRow(dBannerRow).height = 21;

  const dStart = dBannerRow + 1;
  const debtItems: Array<[string, number, string]> = [
    ['[1] Cầu lông tháng còn thiếu', pm.currentCol1Monthly, 'Chuyển Thủ quỹ'],
    ['[2] Vãng lai & Đánh lẻ còn thiếu', pm.currentCol2Extra, 'Chuyển Thủ quỹ / Người ứng'],
    ['[3] Ăn nhậu (+ phải trả / − được nhận lại)', pm.currentCol3Drinking, 'Cấn trừ chéo nhóm nhậu'],
  ];
  debtItems.forEach(([lbl, val, note], idx) => {
    const r = wsOverview.getRow(dStart + idx);
    r.values = [lbl, '', val, note];
    styleDataRow(r, idx % 2 === 1, { 3: VND_FMT });
  });
  const dTotRow = dStart + 3;
  const dTot = wsOverview.getRow(dTotRow);
  dTot.values = [
    'THỰC CHUYỂN HIỆN TẠI (1 + 2 + 3)',
    '',
    fCell(`SUM(C${dStart}:C${dStart + 2})`, pm.currentNetTotal),
    pm.currentNetTotal > 0
      ? `Chuyển cho ${pm.treasurerName}`
      : pm.currentNetTotal < 0
      ? 'Được hoàn trả lại'
      : 'Đã cân bằng 0đ',
  ];
  styleTotalRow(dTot, { 3: VND_FMT });
  finalizeSheetLayout(wsOverview, [42, 16, 20, 28]);

  const buffer = toArrayBuffer(await wb.xlsx.writeBuffer());
  const safeSlug = pm.member.name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9]+/g, '_')
    .replace(/^_|_$/g, '');
  return {
    buffer,
    filename: `SaoKe_${safeSlug || pm.member.member_id}_${range.fileSlug}.xlsx`,
  };
}

/** Kích hoạt tải file .xlsx trên trình duyệt. */
export function triggerExcelDownload(buffer: ArrayBuffer, filename: string): void {
  const blob = new Blob([buffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
