import ExcelJS from 'exceljs';
import { describe, expect, it } from 'vitest';
import {
  initialMockAttendances,
  initialMockEditors,
  initialMockFundLedger,
  initialMockMembers,
  initialMockMonthlyBills,
  initialMockMonthlyDues,
  initialMockSchedule,
  initialMockSessions,
  initialMockSettings,
  initialMockSettlements,
} from '../services/mockData';
import type { ClubDataset } from '../services/providers/types';
import { generateClubExcelBuffer, generatePersonalExcelBuffer } from './excelExport';
import {
  prepareClubExportModel,
  resolveExcelDateRange,
  sanitizeSheetName,
} from './excelExportData';

function createExportTestDataset(): ClubDataset {
  return {
    settings: { ...initialMockSettings },
    members: structuredClone(initialMockMembers),
    schedule: structuredClone(initialMockSchedule),
    sessions: structuredClone(initialMockSessions),
    session_items: [],
    attendance: structuredClone(initialMockAttendances),
    monthly_bills: structuredClone(initialMockMonthlyBills),
    monthly_dues: structuredClone(initialMockMonthlyDues),
    settlements: structuredClone(initialMockSettlements),
    fund_ledger: structuredClone(initialMockFundLedger),
    editors: structuredClone(initialMockEditors),
  };
}

describe('excelExportData & excelExport (Xuất Excel đa kỳ + công thức thật)', () => {
  it('resolveExcelDateRange hỗ trợ đủ 7 chế độ Ngày, Khoảng ngày, Tuần, Tháng, Quý, Năm, Toàn bộ', () => {
    expect(resolveExcelDateRange({ mode: 'DAY', refDate: '2026-11-23' })).toMatchObject({
      startDate: '2026-11-23',
      endDate: '2026-11-23',
      fileSlug: '2026-11-23',
    });

    // RANGE tự hoán đổi nếu nhập ngược ngày
    expect(
      resolveExcelDateRange({ mode: 'RANGE', startDate: '2026-11-30', endDate: '2026-11-01' })
    ).toMatchObject({
      startDate: '2026-11-01',
      endDate: '2026-11-30',
      fileSlug: '2026-11-01_den_2026-11-30',
    });

    expect(resolveExcelDateRange({ mode: 'WEEK', refDate: '2026-11-25' })).toMatchObject({
      startDate: '2026-11-23',
      endDate: '2026-11-29',
    });

    expect(resolveExcelDateRange({ mode: 'MONTH', month: '2026-11' })).toMatchObject({
      startDate: '2026-11-01',
      endDate: '2026-11-30',
      label: 'Tháng 11/2026',
    });

    expect(resolveExcelDateRange({ mode: 'QUARTER', quarter: 4, year: 2026 })).toMatchObject({
      startDate: '2026-10-01',
      endDate: '2026-12-31',
      fileSlug: '2026-Q4',
    });

    expect(resolveExcelDateRange({ mode: 'YEAR', year: 2026 })).toMatchObject({
      startDate: '2026-01-01',
      endDate: '2026-12-31',
      fileSlug: '2026',
    });

    expect(resolveExcelDateRange({ mode: 'ALL' })).toMatchObject({
      startDate: null,
      endDate: null,
      fileSlug: 'ToanBo',
    });
  });

  it('sanitizeSheetName loại bỏ ký tự cấm và cắt <= 31 ký tự không trùng', () => {
    const used = new Set<string>();
    const s1 = sanitizeSheetName('TV_Nguyễn: Văn / [A] * Quá Dài Tên Thành Viên', used);
    const s2 = sanitizeSheetName('TV_Nguyễn: Văn / [A] * Quá Dài Tên Thành Viên', used);
    expect(s1.length).toBeLessThanOrEqual(31);
    expect(s2.length).toBeLessThanOrEqual(31);
    expect(s1).not.toBe(s2);
    expect(s1).not.toMatch(/[\[\]:*?/\\]/);
  });

  it('prepareClubExportModel ẩn chênh lệch nhỏ Nhậu (Chính sách #6) đối với Member thường', () => {
    const ds = createExportTestDataset();
    ds.fund_ledger = [
      ...(ds.fund_ledger || []),
      {
        entry_id: 'FLG_VAR_1',
        date: '2026-11-28',
        month: '2026-11',
        fund_id: 'DRINKING_EVENT_FUND',
        entry_type: 'ADJUSTMENT',
        category: 'OTHER',
        amount: 3000,
        transfer_group_id: '',
        ref_month: '',
        note: 'Dư nhỏ nhậu',
        created_by: 'admin.demo@example.com',
        created_at: '2026-11-28T22:00:00+07:00',
        updated_at: '2026-11-28T22:00:00+07:00',
      },
    ];
    const range = resolveExcelDateRange({ mode: 'MONTH', month: '2026-11' });
    const editorView = prepareClubExportModel(ds, range, { isEditor: true });
    const memberView = prepareClubExportModel(ds, range, { isEditor: false });

    expect(editorView.fundLedgerRows.some((r) => r.entryId === 'FLG_VAR_1')).toBe(true);
    expect(memberView.fundLedgerRows.some((r) => r.entryId === 'FLG_VAR_1')).toBe(false);
  });

  it('generateClubExcelBuffer tạo file .xlsx chuẩn 8 sheet + tùy chọn sheet riêng từng thành viên với công thức thật', async () => {
    const ds = createExportTestDataset();
    const range = resolveExcelDateRange({ mode: 'MONTH', month: '2026-11' });

    const { buffer: baseBuf, filename: baseName } = await generateClubExcelBuffer(ds, range, {
      isEditor: true,
      includePerMemberSheets: false,
    });
    expect(baseName).toBe('BaoCao_CLB_TongHop_2026-11.xlsx');

    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(baseBuf);
    expect(wb.worksheets.map((w) => w.name)).toEqual([
      'Tong_Quan',
      'Theo_Tung_Nguoi',
      'Diem_Danh',
      'Buoi_Choi',
      'Cau_Thang',
      'So_5_Quy',
      'Kho_Cau',
      'Lich_Su_TT',
    ]);

    // Kiểm tra công thức thật trên Tong_Quan (D11 = SUM(D5:D10), B11 = SUM(B5:B10))
    const wsTq = wb.getWorksheet('Tong_Quan')!;
    const bankClosingCell = wsTq.getCell('D11');
    expect(bankClosingCell.formula).toBe('SUM(D5:D10)');
    expect(typeof bankClosingCell.result).toBe('number');

    // Kiểm tra công thức SUMIFS trên Theo_Tung_Nguoi
    const wsTn = wb.getWorksheet('Theo_Tung_Nguoi')!;
    const firstMemberMonthlyFormula = wsTn.getCell('F5').formula;
    expect(firstMemberMonthlyFormula).toContain('SUMIFS(');
    expect(wsTn.getCell('M5').formula).toBe('F5+H5+I5');

    // Kiểm tra chạy tồn lũy kế trên Kho_Cau
    const wsKc = wb.getWorksheet('Kho_Cau')!;
    expect(wsKc.getCell('I6').formula).toBe('I5+G6');

    // Kiểm tra chế độ tách thêm sheet riêng từng thành viên
    const { buffer: fullBuf, filename: fullName } = await generateClubExcelBuffer(ds, range, {
      isEditor: true,
      includePerMemberSheets: true,
    });
    expect(fullName).toBe('BaoCao_CLB_DayDu_Va_TungNguoi_2026-11.xlsx');
    const wbFull = new ExcelJS.Workbook();
    await wbFull.xlsx.load(fullBuf);
    expect(wbFull.worksheets.length).toBeGreaterThan(8);
    expect(wbFull.worksheets.some((w) => w.name.startsWith('TV_'))).toBe(true);
  });

  it('generatePersonalExcelBuffer tạo file Sao kê cá nhân 3 sheet chỉ chứa dữ liệu đúng 1 người', async () => {
    const ds = createExportTestDataset();
    const range = resolveExcelDateRange({ mode: 'ALL' });

    const { buffer, filename } = await generatePersonalExcelBuffer(ds, 'MEM_002', range, {
      isEditor: false,
    });
    expect(filename).toBe('SaoKe_Tuan_ToanBo.xlsx');

    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buffer);
    expect(wb.worksheets.map((w) => w.name)).toEqual([
      'Tong_Quan_Ca_Nhan',
      'Buoi_Choi_&_Thu_Chi',
      'Cau_Thang_&_Gop_Cau',
    ]);

    const wsOverview = wb.getWorksheet('Tong_Quan_Ca_Nhan')!;
    expect(wsOverview.getCell('C5').formula).toContain('Cau_Thang_&_Gop_Cau');

    // Sheet Cầu tháng cá nhân chỉ chứa dòng của Tuấn (MEM_002), không chứa Thảo/Chung/Quyên
    const wsMonthly = wb.getWorksheet('Cau_Thang_&_Gop_Cau')!;
    expect(wsMonthly.getCell('B5').value).toBe('Tuấn');
    expect(wsMonthly.getCell('B6').value).not.toBe('Chung');
    expect(wsMonthly.getCell('B6').value).not.toBe('Quyên');
  });

  it('prepareClubExportModel dùng carry_in của T12 làm Đầu kỳ OPERATING_FUND thay vì cashBalance T11', () => {
    const ds = createExportTestDataset();
    ds.monthly_bills = [
      ...(ds.monthly_bills || []).filter((b) => b.month !== '2026-12'),
      {
        month: '2026-12',
        estimate: 0,
        carry_in: 329500,
        to_collect: 0,
        member_count: 2,
        per_member: 0,
        billed_total: 0,
        actual_cost: 0,
        actual_cost_override: null,
        guest_income: 0,
        carry_out: 329500,
        status: 'OPEN',
        created_by: 'admin.demo@example.com',
        closed_at: '',
        bill_detail: JSON.stringify({ carryInOverride: true }),
      },
    ];
    const range = resolveExcelDateRange({ mode: 'MONTH', month: '2026-12' });
    const model = prepareClubExportModel(ds, range, { isEditor: true });
    const opRow = model.fundRows.find((r) => r.fundId === 'OPERATING_FUND');
    expect(opRow).toBeDefined();
    expect(opRow?.opening).toBe(329500);
  });
});
