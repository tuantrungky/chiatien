/**
 * excelExportData.ts
 * Chuẩn bị dữ liệu sạch, nhất quán 100% với domainEngine cho tính năng Xuất Excel đa kỳ & cá nhân.
 */

import {
  buildDebtsData,
  buildMonthlyBillData,
  collectEffectiveFundLedgerEntries,
  getFundEntrySignedAmount,
  lastDayOfMonthStr,
  parseContributionsSafe,
  prevMonthStr,
} from '../services/domainEngine';
import type { ClubDataset } from '../services/providers/types';
import type {
  FundAccountId,
  FundLedgerEntry,
  Member,
  MonthlyBillDetail,
  Session,
} from '../types';
import { buildCombinedReconciliation } from './combinedReconciliation';
import { formatDateVN, getPeriodRange, getTodayDateStr, parseYmd } from './dateFilters';

export type ExcelPeriodMode = 'DAY' | 'RANGE' | 'WEEK' | 'MONTH' | 'QUARTER' | 'YEAR' | 'ALL';
export type ExcelExportScope = 'CLUB' | 'PERSONAL';

export interface ExcelPeriodInput {
  mode: ExcelPeriodMode;
  refDate?: string;
  startDate?: string;
  endDate?: string;
  month?: string; // YYYY-MM
  quarter?: number; // 1..4
  year?: number;
}

export interface ResolvedExcelRange {
  mode: ExcelPeriodMode;
  startDate: string | null;
  endDate: string | null;
  label: string;
  fileSlug: string;
}

export interface FundPeriodRow {
  fundId: FundAccountId | 'TREASURER_CLEARING';
  label: string;
  opening: number;
  inPeriod: number;
  closing: number;
  formulaFundLabel?: string;
}

export interface ExcelSessionRow {
  sessionId: string;
  date: string;
  typeLabel: 'Cầu lông' | 'Ăn nhậu';
  modeLabel: string;
  title: string;
  courtAmount: number;
  shuttleQty: number;
  shuttleTubes: number;
  shuttleSourceLabel: string;
  shuttleAmount: number;
  otherAmount: number;
  totalAmount: number;
  attendeeCount: number;
  perPersonAmount: number;
  payerName: string;
  note: string;
}

export interface ExcelAttendanceRow {
  attendanceId: string;
  date: string;
  memberId: string;
  memberName: string;
  sessionTypeLabel: 'Cầu lông' | 'Ăn nhậu';
  sessionModeLabel: string;
  sessionTitle: string;
  feeAmount: number;
  contributedAmount: number;
  netAmount: number;
  creditorName: string;
  statusLabel: 'Đã thu' | 'Chưa thu' | 'Miễn / Gộp tháng';
  paidAt: string;
  note: string;
}

export interface ExcelMonthlyBillSummaryRow {
  month: string;
  statusLabel: string;
  estimate: number;
  courtFee: number;
  shuttleTubeQty: number;
  shuttleTubeAmount: number;
  prevOvertimeFee: number;
  carryIn: number;
  appliedCreditsTotal: number;
  toCollect: number;
  memberCount: number;
  perMember: number;
  guestIncome: number;
  carryOut: number;
  venuePaidLabel: string;
  shuttlePurchasedLabel: string;
}

export interface ExcelMonthlyDueRow {
  dueId: string;
  month: string;
  memberId: string;
  memberName: string;
  baseAmount: number;
  creditAmount: number;
  amount: number;
  paidAmount: number;
  unpaidAmount: number;
  statusLabel: 'Đã thu' | 'Chưa thu';
  paidAt: string;
  creditNote: string;
}

export interface ExcelFundLedgerRow {
  entryId: string;
  date: string;
  month: string;
  fundId: FundAccountId;
  fundLabel: string;
  entryTypeLabel: string;
  categoryLabel: string;
  memberId: string;
  memberName: string;
  rawAmount: number;
  signedAmount: number;
  shuttleQtyDelta: number;
  note: string;
}

export interface ExcelShuttleEventRow {
  id: string;
  date: string;
  timeStr: string;
  sortKey: string;
  sourceLabel: string;
  memberId: string;
  memberName: string;
  piecesDelta: number;
  tubesDelta: number;
  amount: number;
  runningStock: number;
  runningTubes: number;
  note: string;
}

export interface ExcelSettlementRow {
  settlementId: string;
  settledDate: string;
  settledAt: string;
  categoryLabel: 'Cầu lông' | 'Ăn nhậu';
  fromMemberId: string;
  fromName: string;
  toMemberId: string;
  toName: string;
  amount: number;
  methodLabel: string;
  reconciledLabel: string;
  note: string;
}

export interface ExcelMemberSummaryRow {
  memberId: string;
  name: string;
  typeLabel: 'Cố định' | 'Vãng lai';
  badmintonCount: number;
  drinkingCount: number;
  monthlyDuesTotal: number;
  monthlyDuesPaid: number;
  badmintonExtraFee: number;
  drinkingFee: number;
  contributedInSessions: number;
  shuttleContribAmount: number;
  depositNet: number;
  totalBilledInPeriod: number;
  currentDebtCol1: number;
  currentDebtCol2: number;
  currentDebtCol3: number;
  currentDebtNet: number;
}

export interface ClubExportModel {
  clubName: string;
  treasurerName: string;
  shuttlesPerTube: number;
  range: ResolvedExcelRange;
  generatedAt: string;
  fundRows: FundPeriodRow[];
  expectedBankOpening: number;
  expectedBankInPeriod: number;
  expectedBankClosing: number;
  shuttleStockOpeningQty: number;
  shuttleStockDeltaInPeriod: number;
  shuttleStockClosingQty: number;
  shuttleStockAvgPrice: number;
  shuttleStockValueClosing: number;
  receivablesClosing: number;
  venueDepositClosing: number;
  memberDepositLiabilityClosing: number;
  carryOverCreditsClosing: number;
  netWorthClosing: number;
  memberSummaries: ExcelMemberSummaryRow[];
  attendances: ExcelAttendanceRow[];
  sessions: ExcelSessionRow[];
  monthlyBillSummaries: ExcelMonthlyBillSummaryRow[];
  monthlyDues: ExcelMonthlyDueRow[];
  fundLedgerRows: ExcelFundLedgerRow[];
  shuttleEvents: ExcelShuttleEventRow[];
  settlements: ExcelSettlementRow[];
}

export interface PersonalExportModel {
  clubName: string;
  treasurerName: string;
  shuttlesPerTube: number;
  member: Member;
  range: ResolvedExcelRange;
  generatedAt: string;
  monthlyDues: ExcelMonthlyDueRow[];
  attendances: ExcelAttendanceRow[];
  shuttleContribs: Array<{
    id: string;
    date: string;
    timeStr: string;
    modeLabel: string;
    pieces: number;
    tubes: number;
    amount: number;
    note: string;
  }>;
  memberFundEntries: ExcelFundLedgerRow[];
  settlements: ExcelSettlementRow[];
  currentCol1Monthly: number;
  currentCol2Extra: number;
  currentCol3Drinking: number;
  currentNetTotal: number;
}

const FUND_LABELS: Record<FundAccountId | 'TREASURER_CLEARING', string> = {
  OPERATING_FUND: '1. Quỹ Sân tháng',
  RESERVE_FUND: '2. Quỹ Dự phòng CLB',
  DEPOSIT_FUND: '3. Quỹ Cọc & Ký quỹ',
  SHUTTLE_INVENTORY: '4. Kho Cầu CLB (Tiền kho)',
  DRINKING_EVENT_FUND: '5. Quỹ Liên hoan / Nhậu',
  TREASURER_CLEARING: '6. Khay Trung chuyển Nhậu',
};

const CATEGORY_LABELS: Record<string, string> = {
  GIFT_EVENT: 'Quà / Sinh nhật / Thăm hỏi',
  INTERCLUB: 'Giao lưu / Thưởng giải',
  SHUTTLE_REFUND: 'Hoàn góp cầu',
  OVERTIME_PAID: 'Trả tiền sân thêm giờ',
  CUSTOM_MEMBER: 'Thu/Chi theo thành viên',
  MONTH_CLOSE_TRANSFER: 'Kết chuyển chốt tháng',
  RESERVE_TOPUP: 'Bổ sung Quỹ Dự phòng',
  MEMBER_DEPOSIT: 'Thành viên nạp cọc',
  MEMBER_DEPOSIT_REFUND: 'Hoàn cọc cho thành viên',
  VENUE_DEPOSIT: 'Đặt cọc giữ sân chủ sân',
  VENUE_DEPOSIT_RETURN: 'Chủ sân hoàn cọc',
  SHUTTLE_PURCHASE: 'Mua cầu nhập kho',
  SHUTTLE_USAGE: 'Xuất / Kiểm kê Kho cầu',
  DRINKING_SURPLUS: 'Quỹ ăn nhậu dư',
  DRINKING_PARTY: 'Chi tiệc liên hoan',
  OTHER: 'Khác',
};

function pad2(n: number): string {
  return n < 10 ? `0${n}` : String(n);
}

/** Chuẩn hóa ngày YYYY-MM-DD từ timestamp hoặc date string */
export function extractYmd(raw?: string): string {
  const m = String(raw || '').trim().match(/^(\d{4}-\d{2}-\d{2})/);
  return m ? m[1] : '';
}

export function extractTimeHHMM(raw?: string): string {
  const m = String(raw || '').trim().match(/T(\d{2}:\d{2})/);
  return m ? m[1] : '';
}

export function isDateInRange(
  rawDate: string | undefined,
  startDate: string | null,
  endDate: string | null
): boolean {
  const d = extractYmd(rawDate);
  if (!d) return startDate === null && endDate === null;
  if (startDate && d < startDate) return false;
  if (endDate && d > endDate) return false;
  return true;
}

export function isDateBefore(rawDate: string | undefined, startDate: string | null): boolean {
  if (!startDate) return false;
  const d = extractYmd(rawDate);
  if (!d) return false;
  return d < startDate;
}

export function isMonthInRange(
  monthStr: string,
  startDate: string | null,
  endDate: string | null
): boolean {
  if (!/^\d{4}-\d{2}$/.test(monthStr)) return false;
  const mStart = `${monthStr}-01`;
  const mEnd = lastDayOfMonthStr(monthStr);
  if (startDate && mEnd < startDate) return false;
  if (endDate && mStart > endDate) return false;
  return true;
}

/**
 * Tính khoảng ngày bắt đầu - kết thúc & nhãn cho cả 7 chế độ xuất Excel.
 */
export function resolveExcelDateRange(input: ExcelPeriodInput): ResolvedExcelRange {
  const today = getTodayDateStr();
  const mode = input.mode;

  if (mode === 'ALL') {
    return {
      mode,
      startDate: null,
      endDate: null,
      label: 'Toàn bộ dữ liệu',
      fileSlug: 'ToanBo',
    };
  }

  if (mode === 'DAY') {
    const d = extractYmd(input.refDate) || today;
    return {
      mode,
      startDate: d,
      endDate: d,
      label: `Ngày ${formatDateVN(d)}`,
      fileSlug: d,
    };
  }

  if (mode === 'RANGE') {
    const rawS = extractYmd(input.startDate) || extractYmd(input.refDate) || `${today.slice(0, 7)}-01`;
    const rawE = extractYmd(input.endDate) || extractYmd(input.refDate) || today;
    const [s, e] = rawS <= rawE ? [rawS, rawE] : [rawE, rawS];
    return {
      mode,
      startDate: s,
      endDate: e,
      label: `Từ ${formatDateVN(s)} đến ${formatDateVN(e)}`,
      fileSlug: `${s}_den_${e}`,
    };
  }

  if (mode === 'WEEK') {
    const r = extractYmd(input.refDate) || today;
    const pr = getPeriodRange('WEEK', parseYmd(r));
    return {
      mode,
      startDate: pr.startDate,
      endDate: pr.endDate,
      label: pr.label,
      fileSlug: `${pr.startDate}_den_${pr.endDate}`,
    };
  }

  if (mode === 'MONTH') {
    const m = /^\d{4}-\d{2}$/.test(String(input.month || ''))
      ? String(input.month)
      : (extractYmd(input.refDate) || today).slice(0, 7);
    const s = `${m}-01`;
    const e = lastDayOfMonthStr(m);
    const [yy, mm] = m.split('-');
    return {
      mode,
      startDate: s,
      endDate: e,
      label: `Tháng ${mm}/${yy}`,
      fileSlug: m,
    };
  }

  if (mode === 'QUARTER') {
    const refD = extractYmd(input.refDate) || today;
    const y = Number(input.year) || Number(refD.slice(0, 4)) || Number(today.slice(0, 4));
    const qRaw = Number(input.quarter) || Math.floor((Number(refD.slice(5, 7)) - 1) / 3) + 1;
    const q = Math.min(4, Math.max(1, qRaw));
    const startMonth = (q - 1) * 3 + 1;
    const endMonth = q * 3;
    const s = `${y}-${pad2(startMonth)}-01`;
    const e = lastDayOfMonthStr(`${y}-${pad2(endMonth)}`);
    return {
      mode,
      startDate: s,
      endDate: e,
      label: `Quý ${q}/${y}`,
      fileSlug: `${y}-Q${q}`,
    };
  }

  // YEAR
  const refD = extractYmd(input.refDate) || today;
  const y = Number(input.year) || Number(refD.slice(0, 4)) || Number(today.slice(0, 4));
  return {
    mode: 'YEAR',
    startDate: `${y}-01-01`,
    endDate: `${y}-12-31`,
    label: `Năm ${y}`,
    fileSlug: String(y),
  };
}

/** Làm sạch tên sheet Excel (<= 31 ký tự, loại bỏ []:*?/\\ và trùng lặp). */
export function sanitizeSheetName(raw: string, usedNames: Set<string>): string {
  const cleaned = String(raw || 'Sheet')
    .replace(/[\[\]:*?/\\]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const base = cleaned || 'Sheet';
  let candidate = base.slice(0, 31);
  let counter = 2;
  while (usedNames.has(candidate.toLowerCase())) {
    const suffix = `_${counter}`;
    candidate = `${base.slice(0, 31 - suffix.length)}${suffix}`;
    counter += 1;
  }
  usedNames.add(candidate.toLowerCase());
  return candidate;
}

function getEntryTypeLabel(entryType: FundLedgerEntry['entry_type']): string {
  switch (entryType) {
    case 'INCOME':
      return 'Thu (+)';
    case 'EXPENSE':
      return 'Chi (−)';
    case 'TRANSFER_IN':
      return 'Chuyển đến (+)';
    case 'TRANSFER_OUT':
      return 'Chuyển đi (−)';
    case 'ADJUSTMENT':
      return 'Điều chỉnh';
  }
}

function getShuttleSourceFromSession(s: Session): 'CLUB_FUND' | 'PAYER' | '' {
  if (!s.cost_detail) return '';
  try {
    const parsed = JSON.parse(s.cost_detail) as { shuttleSource?: string };
    if (parsed?.shuttleSource === 'CLUB_FUND') return 'CLUB_FUND';
    if (parsed?.shuttleSource === 'PAYER') return 'PAYER';
  } catch {
    // ignore
  }
  return '';
}

function parseBillDetailSafe(raw?: string): MonthlyBillDetail {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as MonthlyBillDetail) : {};
  } catch {
    return {};
  }
}

function filterDatasetUpToDate(dataset: ClubDataset, cutoffDate: string, inclusive: boolean): ClubDataset {
  const keepDate = (raw?: string): boolean => {
    const d = extractYmd(raw);
    if (!d) return false;
    return inclusive ? d <= cutoffDate : d < cutoffDate;
  };
  const cutoffMonth = cutoffDate.slice(0, 7);
  const keepBillMonth = (m?: string): boolean => {
    if (!m) return false;
    return inclusive ? m <= cutoffMonth : m < cutoffMonth;
  };

  return {
    ...dataset,
    sessions: dataset.sessions.filter((s) => keepDate(s.date)),
    attendance: dataset.attendance.filter((a) => keepDate(a.session_date)),
    monthly_bills: dataset.monthly_bills.filter((b) => keepBillMonth(b.month)),
    monthly_dues: dataset.monthly_dues.filter((d) => keepBillMonth(d.month)),
    settlements: dataset.settlements.filter((st) => keepDate(st.settled_at)),
    fund_ledger: (dataset.fund_ledger || []).filter((e) => keepDate(e.date)),
    manual_debts: (dataset.manual_debts || []).filter((md) => keepDate(md.date)),
  };
}

function buildUnifiedShuttleEvents(
  dataset: ClubDataset,
  perTube: number,
  range: ResolvedExcelRange,
  membersMap: Map<string, Member>
): { openingStockQty: number; events: ExcelShuttleEventRow[] } {
  const allLedger = collectEffectiveFundLedgerEntries(dataset);
  const allEvents: Array<Omit<ExcelShuttleEventRow, 'runningStock' | 'runningTubes'>> = [];

  for (const e of allLedger) {
    if (e.fund_id !== 'SHUTTLE_INVENTORY') continue;
    const delta = Math.round(Number(e.shuttle_qty_delta) || 0);
    if (delta === 0) continue;
    const mName = e.member_id ? membersMap.get(e.member_id)?.name || e.member_id : '';
    const tStr = extractTimeHHMM(e.created_at);
    const sourceLabel =
      e.category === 'SHUTTLE_PURCHASE' && delta > 0
        ? 'Nhập kho (Quỹ mua)'
        : delta < 0
        ? 'Xuất / Đã sử dụng'
        : 'Chỉnh tay kho';
    allEvents.push({
      id: e.entry_id,
      date: e.date,
      timeStr: tStr,
      sortKey: `${e.date}T${tStr || '09:00'}_${e.entry_id}`,
      sourceLabel,
      memberId: e.member_id || '',
      memberName: mName,
      piecesDelta: delta,
      tubesDelta: Number((delta / perTube).toFixed(2)),
      amount: Math.abs(Math.round(Number(e.amount) || 0)),
      note: e.note || '',
    });
  }

  for (const b of dataset.monthly_bills || []) {
    if (!b.shuttle_contributions) continue;
    const detail = parseBillDetailSafe(b.bill_detail);
    const billPerTube =
      detail.shuttleStockPerTube === 10 || detail.shuttleStockPerTube === 12
        ? detail.shuttleStockPerTube
        : perTube;
    for (const c of parseContributionsSafe(b.shuttle_contributions)) {
      const pieces = Math.round((Number(c.tube_qty) || 0) * billPerTube);
      if (pieces <= 0) continue;
      const dStr = extractYmd(c.created_at) || `${b.month}-01`;
      const tStr = extractTimeHHMM(c.created_at);
      const mName = c.member_name || membersMap.get(c.member_id)?.name || c.member_id;
      allEvents.push({
        id: c.id,
        date: dStr,
        timeStr: tStr,
        sortKey: `${dStr}T${tStr || '10:00'}_${c.id}`,
        sourceLabel:
          c.settlement_mode === 'PAID_FROM_FUND' ? 'Mua ngoài (Quỹ hoàn)' : 'Thành viên góp cầu',
        memberId: c.member_id,
        memberName: mName,
        piecesDelta: pieces,
        tubesDelta: Number((pieces / perTube).toFixed(2)),
        amount: Math.max(0, Math.round(Number(c.amount) || 0)),
        note: c.note || '',
      });
    }
  }

  for (const s of dataset.sessions) {
    if (s.type !== 'BADMINTON') continue;
    if (getShuttleSourceFromSession(s) !== 'CLUB_FUND') continue;
    const qty = Math.max(0, Math.round(Number(s.shuttle_qty) || 0));
    if (qty <= 0) continue;
    allEvents.push({
      id: s.session_id,
      date: s.date,
      timeStr: '',
      sortKey: `${s.date}T20:00_${s.session_id}`,
      sourceLabel: s.billing_mode === 'AD_HOC' ? 'Buổi Phát sinh' : 'Buổi Cố định',
      memberId: '',
      memberName: s.payer_name || '',
      piecesDelta: -qty,
      tubesDelta: Number((-qty / perTube).toFixed(2)),
      amount: 0,
      note: s.title,
    });
  }

  allEvents.sort((a, b) => a.sortKey.localeCompare(b.sortKey));

  let openingStockQty = 0;
  let running = 0;
  const periodEvents: ExcelShuttleEventRow[] = [];

  for (const ev of allEvents) {
    if (isDateBefore(ev.date, range.startDate)) {
      openingStockQty += ev.piecesDelta;
      running = openingStockQty;
    } else if (isDateInRange(ev.date, range.startDate, range.endDate)) {
      running += ev.piecesDelta;
      periodEvents.push({
        ...ev,
        runningStock: running,
        runningTubes: Number((running / perTube).toFixed(2)),
      });
    }
  }

  return { openingStockQty, events: periodEvents };
}

/**
 * Chuẩn bị toàn bộ dữ liệu cho File Excel Tổng hợp CLB (8 Sheet + optional mỗi thành viên 1 sheet).
 */
export function prepareClubExportModel(
  rawDataset: ClubDataset,
  range: ResolvedExcelRange,
  options: { isEditor: boolean }
): ClubExportModel {
  const dataset: ClubDataset = {
    ...rawDataset,
    fund_ledger: (rawDataset.fund_ledger || []).filter((e) =>
      options.isEditor ? true : !(e.fund_id === 'DRINKING_EVENT_FUND' && e.category === 'OTHER')
    ),
  };

  const perTube = dataset.settings.shuttles_per_tube === 10 ? 10 : 12;
  const membersMap = new Map(dataset.members.map((m) => [m.member_id, m]));
  const sessionsMap = new Map(dataset.sessions.map((s) => [s.session_id, s]));
  const treasurerId = String(dataset.settings.treasurer_member_id || '').trim();
  const treasurerName = membersMap.get(treasurerId)?.name || 'Thủ quỹ';
  const clubName = dataset.settings.club_name || 'CLB Cầu Lông & Nhậu';

  // Snapshot cuối kỳ (<= endDate) & đầu kỳ (< startDate) để cân đối Quỹ chuẩn 100%
  const targetMonth = (range.endDate || getTodayDateStr()).slice(0, 7);
  const closingDataset = range.endDate
    ? filterDatasetUpToDate(dataset, range.endDate, true)
    : dataset;
  const closingBillData = buildMonthlyBillData(closingDataset, targetMonth);
  const closingFund = closingBillData.fundSummary!;

  const openingDataset = range.startDate
    ? filterDatasetUpToDate(dataset, range.startDate, false)
    : null;
  const startMonth = range.startDate ? range.startDate.slice(0, 7) : targetMonth;
  const openingMonth = range.startDate ? prevMonthStr(startMonth) : targetMonth;
  const openingFund = openingDataset
    ? buildMonthlyBillData(openingDataset, openingMonth).fundSummary!
    : null;

  const allEffectiveLedger = collectEffectiveFundLedgerEntries(dataset);
  const periodLedger = allEffectiveLedger.filter((e) =>
    isDateInRange(e.date, range.startDate, range.endDate)
  );

  const sumPeriodFund = (fid: FundAccountId): number =>
    periodLedger
      .filter((e) => e.fund_id === fid)
      .reduce((s, e) => s + getFundEntrySignedAmount(e), 0);

  const operatingClosing = closingFund.operatingCashBalance;
  const operatingOpening = (() => {
    if (!range.startDate) return 0;
    if (range.startDate === `${startMonth}-01`) {
      if (startMonth === targetMonth) {
        return closingBillData.bill.carry_in;
      }
      return buildMonthlyBillData(dataset, startMonth).bill.carry_in;
    }
    return openingDataset
      ? buildMonthlyBillData(openingDataset, startMonth).fundSummary!.operatingCashBalance
      : 0;
  })();
  const reserveClosing = closingFund.reserveBalance;
  const reserveInPeriod = sumPeriodFund('RESERVE_FUND');
  const reserveOpening = range.startDate ? reserveClosing - reserveInPeriod : 0;

  const depositClosing = closingFund.depositFundNetCash ?? 0;
  const depositInPeriod = sumPeriodFund('DEPOSIT_FUND');
  const depositOpening = range.startDate ? depositClosing - depositInPeriod : 0;

  const shuttleCashClosing = closingFund.shuttleInventoryCashNet ?? 0;
  const shuttleCashInPeriod = sumPeriodFund('SHUTTLE_INVENTORY');
  const shuttleCashOpening = range.startDate ? shuttleCashClosing - shuttleCashInPeriod : 0;

  const drinkingEventClosing = closingFund.drinkingEventBalance ?? 0;
  const drinkingEventInPeriod = sumPeriodFund('DRINKING_EVENT_FUND');
  const drinkingEventOpening = range.startDate ? drinkingEventClosing - drinkingEventInPeriod : 0;

  const clearingClosing = closingFund.clearingNetHeld ?? 0;
  const clearingOpening = openingFund ? openingFund.clearingNetHeld ?? 0 : 0;

  const fundRows: FundPeriodRow[] = [
    {
      fundId: 'OPERATING_FUND',
      label: FUND_LABELS.OPERATING_FUND,
      opening: operatingOpening,
      inPeriod: operatingClosing - operatingOpening,
      closing: operatingClosing,
    },
    {
      fundId: 'RESERVE_FUND',
      label: FUND_LABELS.RESERVE_FUND,
      opening: reserveOpening,
      inPeriod: reserveInPeriod,
      closing: reserveClosing,
      formulaFundLabel: FUND_LABELS.RESERVE_FUND,
    },
    {
      fundId: 'DEPOSIT_FUND',
      label: FUND_LABELS.DEPOSIT_FUND,
      opening: depositOpening,
      inPeriod: depositInPeriod,
      closing: depositClosing,
      formulaFundLabel: FUND_LABELS.DEPOSIT_FUND,
    },
    {
      fundId: 'SHUTTLE_INVENTORY',
      label: FUND_LABELS.SHUTTLE_INVENTORY,
      opening: shuttleCashOpening,
      inPeriod: shuttleCashInPeriod,
      closing: shuttleCashClosing,
      formulaFundLabel: FUND_LABELS.SHUTTLE_INVENTORY,
    },
    {
      fundId: 'DRINKING_EVENT_FUND',
      label: FUND_LABELS.DRINKING_EVENT_FUND,
      opening: drinkingEventOpening,
      inPeriod: drinkingEventInPeriod,
      closing: drinkingEventClosing,
      formulaFundLabel: FUND_LABELS.DRINKING_EVENT_FUND,
    },
    {
      fundId: 'TREASURER_CLEARING',
      label: FUND_LABELS.TREASURER_CLEARING,
      opening: clearingOpening,
      inPeriod: clearingClosing - clearingOpening,
      closing: clearingClosing,
    },
  ];

  // Buổi chơi trong kỳ
  const periodSessionsRaw = dataset.sessions
    .filter((s) => isDateInRange(s.date, range.startDate, range.endDate))
    .sort((a, b) => a.date.localeCompare(b.date) || a.created_at.localeCompare(b.created_at));

  const sessions: ExcelSessionRow[] = periodSessionsRaw.map((s) => {
    const isBadminton = s.type === 'BADMINTON';
    const src = isBadminton ? getShuttleSourceFromSession(s) : '';
    return {
      sessionId: s.session_id,
      date: s.date,
      typeLabel: isBadminton ? 'Cầu lông' : 'Ăn nhậu',
      modeLabel: isBadminton
        ? s.billing_mode === 'AD_HOC'
          ? 'Đánh lẻ phát sinh'
          : 'Buổi cố định'
        : s.venue_type === 'HOME'
        ? 'Tại nhà (góp món)'
        : 'Ra quán',
      title: s.title,
      courtAmount: Number(s.court_amount) || 0,
      shuttleQty: Number(s.shuttle_qty) || 0,
      shuttleTubes: Number(((Number(s.shuttle_qty) || 0) / perTube).toFixed(2)),
      shuttleSourceLabel:
        src === 'CLUB_FUND' ? 'Kho cầu CLB' : src === 'PAYER' ? 'Mua ngoài' : '',
      shuttleAmount: Number(s.shuttle_amount) || 0,
      otherAmount: Number(s.other_amount) || 0,
      totalAmount: Number(s.total_amount) || 0,
      attendeeCount: Number(s.attendee_count) || 0,
      perPersonAmount: Number(s.per_person_amount) || 0,
      payerName: s.payer_name || membersMap.get(s.payer_id)?.name || '',
      note: s.note || '',
    };
  });

  // Điểm danh trong kỳ
  const attendances: ExcelAttendanceRow[] = dataset.attendance
    .filter((a) => isDateInRange(a.session_date, range.startDate, range.endDate))
    .sort((a, b) => a.session_date.localeCompare(b.session_date))
    .map((a) => {
      const ses = sessionsMap.get(a.session_id);
      const isBadminton = a.session_type === 'BADMINTON';
      const fee = Math.round(Number(a.fee_amount) || 0);
      const contrib = Math.round(Number(a.contributed_amount) || 0);
      const net = Math.round(Number(a.net_amount) || 0);
      const isIncludedMonthly =
        isBadminton && ses?.billing_mode !== 'AD_HOC' && a.member_type_snapshot === 'MAIN';
      const statusLabel: ExcelAttendanceRow['statusLabel'] = isIncludedMonthly
        ? 'Miễn / Gộp tháng'
        : a.is_paid || net === 0
        ? 'Đã thu'
        : 'Chưa thu';

      return {
        attendanceId: a.attendance_id,
        date: a.session_date,
        memberId: a.member_id,
        memberName: membersMap.get(a.member_id)?.name || a.member_id,
        sessionTypeLabel: isBadminton ? 'Cầu lông' : 'Ăn nhậu',
        sessionModeLabel: isBadminton
          ? ses?.billing_mode === 'AD_HOC'
            ? 'Đánh lẻ phát sinh'
            : 'Cố định'
          : 'Ăn nhậu',
        sessionTitle: ses?.title || a.session_id,
        feeAmount: fee,
        contributedAmount: contrib,
        netAmount: fee - contrib,
        creditorName: membersMap.get(a.creditor_id)?.name || a.creditor_id || '',
        statusLabel,
        paidAt: extractYmd(a.paid_at),
        note: a.note || '',
      };
    });

  // Hóa đơn tháng & Monthly Dues trong kỳ
  const relevantBills = [...dataset.monthly_bills]
    .filter((b) => isMonthInRange(b.month, range.startDate, range.endDate))
    .sort((a, b) => a.month.localeCompare(b.month));

  const monthlyBillSummaries: ExcelMonthlyBillSummaryRow[] = relevantBills.map((b) => {
    const detail = parseBillDetailSafe(b.bill_detail);
    return {
      month: b.month,
      statusLabel: b.status === 'CLOSED' ? 'Đã chốt' : 'Đang mở',
      estimate: Number(b.estimate) || 0,
      courtFee: Number(b.court_fee) || 0,
      shuttleTubeQty: Number(b.shuttle_tube_qty) || 0,
      shuttleTubeAmount: Number(b.shuttle_tube_amount) || 0,
      prevOvertimeFee: Number(b.prev_overtime_fee) || 0,
      carryIn: Number(b.carry_in) || 0,
      appliedCreditsTotal: Number(b.applied_credits_total) || 0,
      toCollect: Number(b.to_collect) || 0,
      memberCount: Number(b.member_count) || 0,
      perMember: Number(b.per_member) || 0,
      guestIncome: Number(b.guest_income) || 0,
      carryOut: Number(b.carry_out) || 0,
      venuePaidLabel: detail.venuePaid ? 'Đã trả' : 'Chưa trả',
      shuttlePurchasedLabel: detail.shuttleStockPurchased ? 'Đã mua vào Kho' : 'Chưa mua',
    };
  });

  const monthlyDues: ExcelMonthlyDueRow[] = dataset.monthly_dues
    .filter((d) => isMonthInRange(d.month, range.startDate, range.endDate))
    .sort(
      (a, b) =>
        a.month.localeCompare(b.month) ||
        (a.member_name || '').localeCompare(b.member_name || '', 'vi')
    )
    .map((d) => {
      const amt = Math.max(0, Math.round(Number(d.amount) || 0));
      const credit = Math.max(0, Math.round(Number(d.credit_amount) || 0));
      const base =
        d.base_amount !== undefined ? Math.max(0, Math.round(Number(d.base_amount) || 0)) : amt + credit;
      const paidAmount = d.is_paid ? amt : 0;
      return {
        dueId: d.due_id,
        month: d.month,
        memberId: d.member_id,
        memberName: d.member_name || membersMap.get(d.member_id)?.name || d.member_id,
        baseAmount: base,
        creditAmount: credit,
        amount: amt,
        paidAmount,
        unpaidAmount: amt - paidAmount,
        statusLabel: d.is_paid ? 'Đã thu' : 'Chưa thu',
        paidAt: extractYmd(d.paid_at),
        creditNote: d.credit_note || '',
      };
    });

  // Sổ Thu/Chi 5 Quỹ
  const fundLedgerRows: ExcelFundLedgerRow[] = [...periodLedger]
    .sort((a, b) => a.date.localeCompare(b.date) || a.created_at.localeCompare(b.created_at))
    .map((e) => {
      const signed = getFundEntrySignedAmount(e);
      return {
        entryId: e.entry_id,
        date: e.date,
        month: e.month,
        fundId: e.fund_id,
        fundLabel: FUND_LABELS[e.fund_id] || e.fund_id,
        entryTypeLabel: getEntryTypeLabel(e.entry_type),
        categoryLabel: CATEGORY_LABELS[e.category] || e.category,
        memberId: e.member_id || '',
        memberName: e.member_id ? membersMap.get(e.member_id)?.name || e.member_id : '',
        rawAmount: Math.abs(Math.round(Number(e.amount) || 0)),
        signedAmount: signed,
        shuttleQtyDelta: Math.round(Number(e.shuttle_qty_delta) || 0),
        note: e.note || '',
      };
    });

  // Nhật ký Kho cầu trong kỳ
  const { openingStockQty, events: shuttleEvents } = buildUnifiedShuttleEvents(
    dataset,
    perTube,
    range,
    membersMap
  );
  const shuttleStockDeltaInPeriod = shuttleEvents.reduce((s, e) => s + e.piecesDelta, 0);

  // Lịch sử thanh toán
  const settlements: ExcelSettlementRow[] = dataset.settlements
    .filter((st) => isDateInRange(st.settled_at, range.startDate, range.endDate))
    .sort((a, b) => a.settled_at.localeCompare(b.settled_at))
    .map((st) => ({
      settlementId: st.settlement_id,
      settledDate: extractYmd(st.settled_at),
      settledAt: st.settled_at,
      categoryLabel: st.category === 'BADMINTON' ? 'Cầu lông' : 'Ăn nhậu',
      fromMemberId: st.from_member_id,
      fromName: st.from_name || membersMap.get(st.from_member_id)?.name || st.from_member_id,
      toMemberId: st.to_member_id,
      toName: st.to_name || membersMap.get(st.to_member_id)?.name || st.to_member_id,
      amount: Math.round(Number(st.amount) || 0),
      methodLabel:
        st.method === 'CASH'
          ? 'Tiền mặt'
          : st.method === 'BANK_TRANSFER'
          ? 'Chuyển khoản'
          : 'VietQR',
      reconciledLabel: st.is_reconciled ? 'Đã đối soát' : 'Chờ trả chủ chi (Khay 6)',
      note: st.note || '',
    }));

  // Công nợ hiện tại 1+2+3 (cá nhân từng người, không gộp cặp đôi để đối chiếu từng người)
  const currentDebts = buildDebtsData(dataset);
  const combinedIndividual = buildCombinedReconciliation({
    debts: currentDebts,
    sessions: dataset.sessions,
    members: dataset.members,
    treasurerMemberId: treasurerId,
    groupByCouple: false,
    filterMonth: 'ALL',
  });
  const combinedByMemberId = new Map<string, { c1: number; c2: number; c3: number; net: number }>();
  for (const row of combinedIndividual.rows) {
    for (const bd of row.memberBreakdowns) {
      combinedByMemberId.set(bd.memberId, {
        c1: bd.col1Monthly,
        c2: bd.col2BadmintonExtra,
        c3: bd.col3Drinking,
        net: bd.netTotal,
      });
    }
  }

  // Tổng hợp theo từng thành viên
  const activeOrRelevantIds = new Set<string>();
  for (const m of dataset.members) {
    if (m.is_active) activeOrRelevantIds.add(m.member_id);
  }
  for (const a of attendances) activeOrRelevantIds.add(a.memberId);
  for (const d of monthlyDues) activeOrRelevantIds.add(d.memberId);
  for (const ev of shuttleEvents) {
    if (ev.memberId) activeOrRelevantIds.add(ev.memberId);
  }
  for (const fl of fundLedgerRows) {
    if (fl.memberId) activeOrRelevantIds.add(fl.memberId);
  }
  for (const mId of combinedByMemberId.keys()) activeOrRelevantIds.add(mId);

  const memberSummaries: ExcelMemberSummaryRow[] = Array.from(activeOrRelevantIds)
    .map((mId) => membersMap.get(mId))
    .filter((m): m is Member => Boolean(m))
    .sort((a, b) => {
      if (a.type !== b.type) return a.type === 'MAIN' ? -1 : 1;
      return a.name.localeCompare(b.name, 'vi');
    })
    .map((m) => {
      const mAtts = attendances.filter((a) => a.memberId === m.member_id);
      const mDues = monthlyDues.filter((d) => d.memberId === m.member_id);
      const mShuttles = shuttleEvents.filter(
        (ev) => ev.memberId === m.member_id && ev.amount > 0 && ev.piecesDelta > 0
      );
      const mDepositNet = fundLedgerRows
        .filter((f) => f.memberId === m.member_id && f.fundId === 'DEPOSIT_FUND')
        .reduce((s, f) => s + f.signedAmount, 0);

      const badmintonCount = mAtts.filter((a) => a.sessionTypeLabel === 'Cầu lông').length;
      const drinkingCount = mAtts.filter((a) => a.sessionTypeLabel === 'Ăn nhậu').length;
      const monthlyDuesTotal = mDues.reduce((s, d) => s + d.amount, 0);
      const monthlyDuesPaid = mDues.reduce((s, d) => s + d.paidAmount, 0);
      const badmintonExtraFee = mAtts
        .filter((a) => a.sessionTypeLabel === 'Cầu lông')
        .reduce((s, a) => s + a.feeAmount, 0);
      const drinkingFee = mAtts
        .filter((a) => a.sessionTypeLabel === 'Ăn nhậu')
        .reduce((s, a) => s + a.feeAmount, 0);
      const contributedInSessions = mAtts.reduce((s, a) => s + a.contributedAmount, 0);
      const shuttleContribAmount = mShuttles.reduce((s, ev) => s + ev.amount, 0);
      const comb = combinedByMemberId.get(m.member_id);

      return {
        memberId: m.member_id,
        name: m.name,
        typeLabel: m.type === 'MAIN' ? 'Cố định' : 'Vãng lai',
        badmintonCount,
        drinkingCount,
        monthlyDuesTotal,
        monthlyDuesPaid,
        badmintonExtraFee,
        drinkingFee,
        contributedInSessions,
        shuttleContribAmount,
        depositNet: mDepositNet,
        totalBilledInPeriod: monthlyDuesTotal + badmintonExtraFee + drinkingFee,
        currentDebtCol1: comb?.c1 ?? 0,
        currentDebtCol2: comb?.c2 ?? 0,
        currentDebtCol3: comb?.c3 ?? 0,
        currentDebtNet: comb?.net ?? 0,
      };
    });

  return {
    clubName,
    treasurerName,
    shuttlesPerTube: perTube,
    range,
    generatedAt: formatDateVN(getTodayDateStr()),
    fundRows,
    expectedBankOpening: fundRows.reduce((s, f) => s + f.opening, 0),
    expectedBankInPeriod: fundRows.reduce((s, f) => s + f.inPeriod, 0),
    expectedBankClosing: fundRows.reduce((s, f) => s + f.closing, 0),
    shuttleStockOpeningQty: openingStockQty,
    shuttleStockDeltaInPeriod,
    shuttleStockClosingQty: openingStockQty + shuttleStockDeltaInPeriod,
    shuttleStockAvgPrice: closingFund.shuttleInventoryAvgPrice ?? 25000,
    shuttleStockValueClosing: closingFund.shuttleInventoryValue ?? 0,
    receivablesClosing: closingFund.totalClubReceivables ?? 0,
    venueDepositClosing: closingFund.venueDepositAsset ?? 0,
    memberDepositLiabilityClosing: closingFund.memberDepositLiability ?? 0,
    carryOverCreditsClosing: closingFund.carryOverCreditsLiability ?? 0,
    netWorthClosing: closingFund.totalClubNetWorth ?? closingFund.totalClubProjectedBalance,
    memberSummaries,
    attendances,
    sessions,
    monthlyBillSummaries,
    monthlyDues,
    fundLedgerRows,
    shuttleEvents,
    settlements,
  };
}

/**
 * Chuẩn bị Sao kê cá nhân cho đúng 1 thành viên (không chứa dữ liệu riêng tư người khác).
 */
export function preparePersonalExportModel(
  rawDataset: ClubDataset,
  memberId: string,
  range: ResolvedExcelRange,
  options: { isEditor: boolean }
): PersonalExportModel {
  const clubModel = prepareClubExportModel(rawDataset, range, options);
  const member = rawDataset.members.find((m) => m.member_id === memberId);
  if (!member) {
    throw new Error(`Không tìm thấy thành viên ${memberId} để xuất Excel.`);
  }

  const summary = clubModel.memberSummaries.find((s) => s.memberId === memberId);
  const monthlyDues = clubModel.monthlyDues.filter((d) => d.memberId === memberId);
  const attendances = clubModel.attendances.filter((a) => a.memberId === memberId);
  const shuttleContribs = clubModel.shuttleEvents
    .filter((ev) => ev.memberId === memberId && ev.piecesDelta !== 0)
    .map((ev) => ({
      id: ev.id,
      date: ev.date,
      timeStr: ev.timeStr,
      modeLabel: ev.sourceLabel,
      pieces: ev.piecesDelta,
      tubes: ev.tubesDelta,
      amount: ev.amount,
      note: ev.note,
    }));
  const memberFundEntries = clubModel.fundLedgerRows.filter((f) => f.memberId === memberId);
  const settlements = clubModel.settlements.filter(
    (st) => st.fromMemberId === memberId || st.toMemberId === memberId
  );

  return {
    clubName: clubModel.clubName,
    treasurerName: clubModel.treasurerName,
    shuttlesPerTube: clubModel.shuttlesPerTube,
    member,
    range,
    generatedAt: clubModel.generatedAt,
    monthlyDues,
    attendances,
    shuttleContribs,
    memberFundEntries,
    settlements,
    currentCol1Monthly: summary?.currentDebtCol1 ?? 0,
    currentCol2Extra: summary?.currentDebtCol2 ?? 0,
    currentCol3Drinking: summary?.currentDebtCol3 ?? 0,
    currentNetTotal: summary?.currentDebtNet ?? 0,
  };
}
