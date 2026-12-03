/**
 * domainEngine.ts
 * Nghiệp vụ tính toán & mutation planner thuần (pure TypeScript),
 * đối chiếu 100% với gas-backend/SheetService.gs để dùng chung cho FirebaseProvider & MockProvider.
 */

import type {
  AllDataResponse,
  Attendance,
  CloseMonthPayload,
  ClubFundSummary,
  ClubFundTransaction,
  ConfirmPaymentPayload,
  ConfirmPaymentResponse,
  CreateSessionPayload,
  CreateSessionResponse,
  DashboardData,
  Editor,
  EditorRole,
  FundAccountId,
  FundLedgerEntry,
  FundLedgerEntryType,
  FundTransactionCategory,
  FundTransactionType,
  GenerateSchedulePayload,
  GuestStatItem,
  GuestStatsData,
  IssueMonthlyBillPayload,
  ManageEditorsPayload,
  ManualDebt,
  ManualDebtDirection,
  ManualDebtTargetType,
  MarkDuePaidPayload,
  MarkManualDebtPaidPayload,
  Member,
  MemberPrivateRecord,
  MonthlyBill,
  MonthlyBillData,
  MonthlyBillDetail,
  MonthlyDue,
  OperatingFundBreakdown,
  PeriodType,
  ResetAccountingPayload,
  ResetAccountingResult,
  SaveMonthlyContributionsPayload,
  SaveMonthlyFundTransactionsPayload,
  ScheduleBundleData,
  ScheduleData,
  ScheduleDay,
  SeparatedDebtsData,
  Session,
  SessionDetailData,
  SessionItem,
  SessionItemInput,
  SettingRow,
  SettingsMap,
  Settlement,
  ShuttleContributionItem,
  ShuttleContributionSettlementMode,
  ShuttleContributionTiming,
  ShuttleInventoryLot,
  TransferFundsPayload,
  UpdateAttendanceDebtPayload,
  UpdateMonthlyBillChecklistPayload,
  UpdateMonthlyDuePayload,
  UpdateScheduleDayPayload,
  UpdateSessionPayload,
  UpdateSettingsPayload,
  UpsertManualDebtPayload,
  UpsertMemberPayload,
} from '../types';
import { calculateAdhocPerPerson } from '../utils/badmintonCost';
import { getNowVN, getPeriodRange, getTodayDateStr } from '../utils/dateFilters';
import { buildBadmintonDues, buildManualDebts, simplifyDebts } from '../utils/debtSimplifier';
import { calculateDrinkingSplit } from '../utils/drinkingSplit';
import { calculateDetailedMonthlyBill, calculateMonthlyBill } from '../utils/monthlyBill';
import {
  estimateCourtCostFromSchedule,
  generateMonthScheduleDates,
} from '../utils/schedule';
import {
  ApiClientError,
  type BatchMutationPlan,
  type ClubDataset,
  type CollectionKey,
  type MutationUpsertItem,
} from './providers/types';

export const DEFAULT_SETTING_DESCRIPTIONS: Record<string, string> = {
  guest_fee: 'Phí vãng lai mặc định mỗi buổi cầu lông (VND)',
  court_price_per_hour: 'Giá thuê 1 sân / 1 giờ mặc định (VND)',
  shuttle_price: 'Giá 1 quả cầu mặc định (VND)',
  shuttles_per_tube: 'Số cái cầu trong 1 ống cầu (10 hoặc 12)',
  default_court_count: 'Số sân mặc định mỗi buổi',
  default_play_hours: 'Số giờ chơi mặc định mỗi buổi',
  drive_folder_id: 'ID thư mục gốc Google Drive lưu ảnh hóa đơn theo tháng YYYY-MM',
  club_name: 'Tên câu lạc bộ hiển thị trên Web App',
  treasurer_member_id: 'member_id của Thủ quỹ (người giữ tiền và nhận chuyển khoản cầu lông mặc định)',
  rounding_unit: 'Bội số làm tròn khi chia tiền (VND)',
  vietqr_template: 'Template ảnh VietQR (compact, compact2, qr_only, print)',
  transfer_prefix: 'Tiền tố nội dung chuyển khoản VietQR',
};

export function nowIsoVN(): string {
  const now = new Date();
  const vn = getNowVN(now);
  const ss = String(now.getSeconds()).padStart(2, '0');
  return `${vn.date}T${vn.time}:${ss}+07:00`;
}

export function generateEntityId(prefix: string, suffix = ''): string {
  const now = new Date();
  const vn = getNowVN(now);
  const compactDate = vn.date.replace(/-/g, '');
  const compactTime = vn.time.replace(/:/g, '') + String(now.getSeconds()).padStart(2, '0');
  const rand = Math.floor(1000 + Math.random() * 9000);
  return `${prefix}_${compactDate}_${compactTime}_${rand}${suffix ? `_${suffix}` : ''}`;
}

export function prevMonthStr(monthStr: string): string {
  const [y, m] = monthStr.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 2, 1));
  const mm = d.getUTCMonth() + 1;
  return `${d.getUTCFullYear()}-${mm < 10 ? `0${mm}` : String(mm)}`;
}

export function getCutoffDateSixMonthsAgo(refDateStr: string): string {
  const parts = refDateStr.split('-').map(Number);
  const d = new Date(Date.UTC(parts[0], parts[1] - 7, 1));
  const mm = d.getUTCMonth() + 1;
  return `${d.getUTCFullYear()}-${mm < 10 ? `0${mm}` : String(mm)}-01`;
}

export function parseContributionsSafe(raw?: string): ShuttleContributionItem[] {
  if (!raw) return [];
  try {
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? arr : [];
  } catch {
    return [];
  }
}

export function normalizeContributionsList(
  rawList: unknown,
  membersMap: Map<string, Member>,
  now = nowIsoVN(),
  defaultTiming?: ShuttleContributionTiming
): ShuttleContributionItem[] {
  if (!Array.isArray(rawList)) return [];
  const out: ShuttleContributionItem[] = [];
  rawList.forEach((rawIt, idx) => {
    const it = (rawIt || {}) as Record<string, unknown>;
    const mId = String(it.member_id || it.memberId || '').trim();
    if (!mId) return;
    const qty = Math.max(0, Number(it.tube_qty ?? it.tubeQty ?? 0) || 0);
    const unitPrice = Math.max(0, Math.round(Number(it.unit_price ?? it.unitPrice ?? 0) || 0));
    const rawAmt =
      it.amount !== undefined && it.amount !== '' && it.amount !== null
        ? Math.round(Number(it.amount) || 0)
        : Math.round(qty * unitPrice);
    const amount = Math.max(0, rawAmt);
    if (amount <= 0 && qty <= 0) return;
    const mName = String(
      it.member_name || it.memberName || membersMap.get(mId)?.name || mId
    ).trim();
    const rawTiming = String(it.contribution_timing ?? it.contributionTiming ?? '')
      .trim()
      .toUpperCase();
    const timing: ShuttleContributionTiming | undefined =
      rawTiming === 'PREV_MONTH'
        ? 'PREV_MONTH'
        : rawTiming === 'START_OF_MONTH'
        ? 'START_OF_MONTH'
        : defaultTiming;
    const rawSettlementMode = String(it.settlement_mode ?? it.settlementMode ?? '')
      .trim()
      .toUpperCase();
    const settlementMode: ShuttleContributionSettlementMode | undefined =
      rawSettlementMode === 'PAID_FROM_FUND'
        ? 'PAID_FROM_FUND'
        : rawSettlementMode === 'DEDUCT_NEXT_BILL'
        ? 'DEDUCT_NEXT_BILL'
        : undefined;
    out.push({
      id: String(it.id || `${generateEntityId('CNT', String(idx))}`),
      member_id: mId,
      member_name: mName,
      tube_qty: qty,
      unit_price: unitPrice,
      amount,
      ...(timing ? { contribution_timing: timing } : {}),
      ...(settlementMode ? { settlement_mode: settlementMode } : {}),
      note: String(it.note || '').trim(),
      created_at: String(it.created_at || now),
    });
  });
  return out;
}

const VALID_FUND_CATEGORIES = new Set<FundTransactionCategory>([
  'GIFT_EVENT',
  'INTERCLUB',
  'SHUTTLE_REFUND',
  'OVERTIME_PAID',
  'CUSTOM_MEMBER',
  'MONTH_CLOSE_TRANSFER',
  'RESERVE_TOPUP',
  'MEMBER_DEPOSIT',
  'MEMBER_DEPOSIT_REFUND',
  'VENUE_DEPOSIT',
  'VENUE_DEPOSIT_RETURN',
  'SHUTTLE_PURCHASE',
  'SHUTTLE_USAGE',
  'DRINKING_SURPLUS',
  'DRINKING_PARTY',
  'OTHER',
]);

export function normalizeFundId(raw: unknown): FundAccountId {
  const up = String(raw || '').trim().toUpperCase();
  if (
    up === 'RESERVE_FUND' ||
    up === 'DEPOSIT_FUND' ||
    up === 'SHUTTLE_INVENTORY' ||
    up === 'DRINKING_EVENT_FUND'
  ) {
    return up;
  }
  return 'OPERATING_FUND';
}

export function normalizeFundLedgerEntryType(
  raw: unknown,
  fallbackType: FundTransactionType = 'EXPENSE'
): FundLedgerEntryType {
  const up = String(raw || '').trim().toUpperCase();
  if (
    up === 'INCOME' ||
    up === 'EXPENSE' ||
    up === 'TRANSFER_IN' ||
    up === 'TRANSFER_OUT' ||
    up === 'ADJUSTMENT'
  ) {
    return up;
  }
  return fallbackType === 'INCOME' ? 'INCOME' : 'EXPENSE';
}

export function getFundEntrySignedAmount(entry: {
  entry_type?: FundLedgerEntryType;
  type?: FundTransactionType;
  amount: number;
}): number {
  const rawAmt = Math.round(Number(entry.amount) || 0);
  const et = entry.entry_type || (entry.type === 'INCOME' ? 'INCOME' : 'EXPENSE');
  if (et === 'INCOME' || et === 'TRANSFER_IN') return Math.abs(rawAmt);
  if (et === 'EXPENSE' || et === 'TRANSFER_OUT') return -Math.abs(rawAmt);
  // ADJUSTMENT: giữ nguyên dấu của rawAmt (hoặc đảo dấu nếu có type === 'EXPENSE' & rawAmt > 0 từ legacy)
  if (entry.type === 'EXPENSE' && rawAmt > 0) return -rawAmt;
  return rawAmt;
}

export function lastDayOfMonthStr(monthStr: string): string {
  const [y, m] = monthStr.split('-').map(Number);
  if (!y || !m) return `${monthStr}-28`;
  const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return `${monthStr}-${String(lastDay).padStart(2, '0')}`;
}

export function fundLedgerEntryToTransaction(e: FundLedgerEntry): ClubFundTransaction {
  const signed = getFundEntrySignedAmount(e);
  return {
    id: e.entry_id,
    date: e.date,
    type: signed >= 0 ? 'INCOME' : 'EXPENSE',
    category: VALID_FUND_CATEGORIES.has(e.category) ? e.category : 'OTHER',
    amount: Math.abs(signed),
    note: e.note || '',
    fund_id: normalizeFundId(e.fund_id),
    entry_type: e.entry_type,
    transfer_group_id: e.transfer_group_id || '',
    ref_month: e.ref_month || '',
    ...(e.shuttle_qty_delta !== undefined && e.shuttle_qty_delta !== 0
      ? { shuttle_qty_delta: Math.round(Number(e.shuttle_qty_delta) || 0) }
      : {}),
    ...(e.shuttle_unit_price !== undefined && Number(e.shuttle_unit_price) > 0
      ? { shuttle_unit_price: Math.round(Number(e.shuttle_unit_price)) }
      : {}),
    ...(e.member_id ? { member_id: String(e.member_id).trim() } : {}),
    created_at: e.created_at || '',
  };
}

export function normalizeFundTransactionsList(
  rawList: unknown,
  targetMonth: string,
  now = nowIsoVN()
): ClubFundTransaction[] {
  if (!Array.isArray(rawList)) return [];
  const out: ClubFundTransaction[] = [];
  rawList.forEach((rawIt, idx) => {
    const it = (rawIt || {}) as Record<string, unknown>;
    const rawNum = Math.round(Number(it.amount) || 0);
    const qtyDelta = Math.round(Number(it.shuttle_qty_delta ?? it.shuttleQtyDelta ?? 0) || 0);
    const unitPrice = Math.max(0, Math.round(Number(it.shuttle_unit_price ?? it.shuttleUnitPrice ?? 0) || 0));
    if (rawNum === 0 && qtyDelta === 0) return;
    const rawType = String(it.type || '').trim().toUpperCase();
    const fallbackType: FundTransactionType =
      rawType === 'INCOME' || (rawType === '' && rawNum > 0) ? 'INCOME' : 'EXPENSE';
    const entryType = normalizeFundLedgerEntryType(it.entry_type ?? it.entryType, fallbackType);
    const type: FundTransactionType =
      entryType === 'INCOME' || entryType === 'TRANSFER_IN'
        ? 'INCOME'
        : entryType === 'EXPENSE' || entryType === 'TRANSFER_OUT'
        ? 'EXPENSE'
        : rawNum < 0 || rawType === 'EXPENSE'
        ? 'EXPENSE'
        : 'INCOME';
    const amount = Math.abs(rawNum);
    if (amount <= 0 && qtyDelta === 0) return;
    const rawCat = String(it.category || '').trim().toUpperCase() as FundTransactionCategory;
    const category: FundTransactionCategory = VALID_FUND_CATEGORIES.has(rawCat) ? rawCat : 'OTHER';
    const dateRaw = String(it.date || '').trim();
    const date = /^\d{4}-\d{2}-\d{2}$/.test(dateRaw) ? dateRaw : `${targetMonth}-01`;
    const fundId = normalizeFundId(it.fund_id ?? it.fundId);
    const memberId = String(it.member_id ?? it.memberId ?? '').trim();
    out.push({
      id: String(it.id || generateEntityId('FND', String(idx))),
      date,
      type,
      category,
      amount,
      note: String(it.note || '').trim(),
      fund_id: fundId,
      entry_type: entryType,
      ...(it.transfer_group_id ? { transfer_group_id: String(it.transfer_group_id) } : {}),
      ...(it.ref_month ? { ref_month: String(it.ref_month) } : {}),
      ...(qtyDelta !== 0 ? { shuttle_qty_delta: qtyDelta } : {}),
      ...(unitPrice > 0 ? { shuttle_unit_price: unitPrice } : {}),
      ...(memberId ? { member_id: memberId } : {}),
      created_at: String(it.created_at || now),
    });
  });
  return out.sort((a, b) => a.date.localeCompare(b.date));
}

export function collectEffectiveFundLedgerEntries(dataset: ClubDataset): FundLedgerEntry[] {
  const byId = new Map<string, FundLedgerEntry>();
  for (const raw of dataset.fund_ledger || []) {
    if (!raw || !raw.entry_id) continue;
    const entryType = normalizeFundLedgerEntryType(raw.entry_type);
    const rawAmt = Math.round(Number(raw.amount) || 0);
    const qtyDelta = Math.round(Number(raw.shuttle_qty_delta ?? 0) || 0);
    const unitPrice = Math.max(0, Math.round(Number(raw.shuttle_unit_price ?? 0) || 0));
    if (rawAmt === 0 && qtyDelta === 0) continue;
    const date = /^\d{4}-\d{2}-\d{2}$/.test(String(raw.date || '').trim())
      ? String(raw.date).trim()
      : `${String(raw.month || getTodayDateStr().slice(0, 7)).trim()}-01`;
    const month = /^\d{4}-\d{2}$/.test(String(raw.month || '').trim())
      ? String(raw.month).trim()
      : date.slice(0, 7);
    const rawCat = String(raw.category || '').trim().toUpperCase() as FundTransactionCategory;
    const memberId = String(raw.member_id || '').trim();
    byId.set(raw.entry_id, {
      entry_id: String(raw.entry_id),
      date,
      month,
      fund_id: normalizeFundId(raw.fund_id),
      entry_type: entryType,
      category: VALID_FUND_CATEGORIES.has(rawCat) ? rawCat : 'OTHER',
      amount: entryType === 'ADJUSTMENT' ? rawAmt : Math.abs(rawAmt),
      transfer_group_id: String(raw.transfer_group_id || ''),
      ref_month: String(raw.ref_month || ''),
      ...(qtyDelta !== 0 ? { shuttle_qty_delta: qtyDelta } : {}),
      ...(unitPrice > 0 ? { shuttle_unit_price: unitPrice } : {}),
      ...(memberId ? { member_id: memberId } : {}),
      note: String(raw.note || '').trim(),
      created_by: String(raw.created_by || ''),
      created_at: String(raw.created_at || ''),
      updated_at: String(raw.updated_at || raw.created_at || ''),
    });
  }

  for (const bill of dataset.monthly_bills || []) {
    if (!bill?.bill_detail) continue;
    try {
      const parsed = JSON.parse(bill.bill_detail) as MonthlyBillDetail;
      const legacyTxs = normalizeFundTransactionsList(parsed?.fundTransactions, bill.month);
      for (const tx of legacyTxs) {
        if (byId.has(tx.id)) continue;
        const entryType = normalizeFundLedgerEntryType(tx.entry_type, tx.type);
        const signed =
          entryType === 'ADJUSTMENT'
            ? tx.type === 'EXPENSE'
              ? -Math.abs(tx.amount)
              : Math.abs(tx.amount)
            : Math.abs(tx.amount);
        byId.set(tx.id, {
          entry_id: tx.id,
          date: tx.date,
          month: bill.month,
          fund_id: normalizeFundId(tx.fund_id),
          entry_type: entryType,
          category: VALID_FUND_CATEGORIES.has(tx.category) ? tx.category : 'OTHER',
          amount: signed,
          transfer_group_id: String(tx.transfer_group_id || ''),
          ref_month: String(tx.ref_month || ''),
          note: tx.note || '',
          created_by: bill.created_by || '',
          created_at: tx.created_at || bill.updated_at || '',
          updated_at: bill.updated_at || tx.created_at || '',
        });
      }
    } catch {
      // ignore invalid bill_detail
    }
  }

  return Array.from(byId.values()).sort(
    (a, b) =>
      a.date.localeCompare(b.date) ||
      a.created_at.localeCompare(b.created_at) ||
      a.entry_id.localeCompare(b.entry_id)
  );
}

export function buildSettingsMapFromRows(rows: SettingRow[]): SettingsMap {
  const byKey = new Map<string, string>();
  for (const r of rows) {
    if (r.key) byKey.set(String(r.key).trim(), String(r.value ?? ''));
  }
  const num = (k: string, fallback: number): number => {
    const v = Number(byKey.get(k));
    return Number.isFinite(v) ? v : fallback;
  };
  return {
    club_name: byKey.get('club_name') || 'CLB Cầu Lông & Nhậu',
    treasurer_member_id: byKey.get('treasurer_member_id') || '',
    guest_fee: num('guest_fee', 50000),
    court_price_per_hour: num('court_price_per_hour', 0),
    shuttle_price: num('shuttle_price', 0),
    shuttles_per_tube: num('shuttles_per_tube', 12) === 10 ? 10 : 12,
    default_court_count: num('default_court_count', 2),
    default_play_hours: num('default_play_hours', 1.5),
    drive_folder_id: byKey.get('drive_folder_id') || '',
    rounding_unit: num('rounding_unit', 1000) || 1000,
    vietqr_template: byKey.get('vietqr_template') || 'compact2',
    transfer_prefix: byKey.get('transfer_prefix') || 'CLN',
    raw: rows,
  };
}

export function settingsMapToRows(
  settings: SettingsMap,
  updatedBy = 'system',
  updatedAt = nowIsoVN()
): SettingRow[] {
  if (Array.isArray(settings.raw) && settings.raw.length > 0) {
    return settings.raw;
  }
  const keys: Array<keyof SettingsMap> = [
    'guest_fee',
    'court_price_per_hour',
    'shuttle_price',
    'shuttles_per_tube',
    'default_court_count',
    'default_play_hours',
    'drive_folder_id',
    'club_name',
    'treasurer_member_id',
    'rounding_unit',
    'vietqr_template',
    'transfer_prefix',
  ];
  return keys.map((k) => ({
    key: String(k),
    value: String(settings[k] ?? ''),
    description: DEFAULT_SETTING_DESCRIPTIONS[String(k)] || '',
    updated_at: updatedAt,
    updated_by: updatedBy,
  }));
}

function buildMembersMap(members: Member[]): Map<string, Member> {
  const map = new Map<string, Member>();
  for (const m of members) map.set(m.member_id, m);
  return map;
}

function toPublicMemberRecord(m: Member, hasEmail?: boolean): Member {
  const { phone: _phone, email: _email, ...rest } = m;
  return {
    ...rest,
    has_email: hasEmail ?? Boolean(m.email || m.has_email),
  };
}

function stripTransientMonthlyBillFields(bill: MonthlyBill): MonthlyBill {
  const {
    logged_sessions_cost: _lsc,
    is_projected_cost: _ipc,
    club_fund_shuttle_income: _cfsi,
    club_fund_shuttle_collected: _cfsc,
    fund_income_total: _fit,
    fund_expense_total: _fet,
    fund_transactions_net: _ftn,
    paid_from_fund_contribs_total: _pffc,
    collected_main_total: _cmt,
    unpaid_main_total: _umt,
    cash_balance: _cb,
    ...clean
  } = bill;
  return clean;
}

function cloneDataset(dataset: ClubDataset): ClubDataset {
  return {
    settings: { ...dataset.settings, raw: dataset.settings.raw ? [...dataset.settings.raw] : undefined },
    settingsRows: dataset.settingsRows ? structuredClone(dataset.settingsRows) : undefined,
    members: structuredClone(dataset.members),
    members_private: dataset.members_private ? structuredClone(dataset.members_private) : undefined,
    sessions: structuredClone(dataset.sessions),
    attendance: structuredClone(dataset.attendance),
    session_items: structuredClone(dataset.session_items),
    schedule: structuredClone(dataset.schedule),
    monthly_bills: structuredClone(dataset.monthly_bills),
    monthly_dues: structuredClone(dataset.monthly_dues),
    settlements: structuredClone(dataset.settlements),
    fund_ledger: dataset.fund_ledger ? structuredClone(dataset.fund_ledger) : [],
    manual_debts: dataset.manual_debts ? structuredClone(dataset.manual_debts) : [],
    editors: structuredClone(dataset.editors),
  };
}

/**
 * Áp dụng BatchMutationPlan lên bản sao ClubDataset trong bộ nhớ (dùng cho MockProvider & tái tính sau mutation).
 */
export function applyMutationPlanToDataset(
  dataset: ClubDataset,
  plan: BatchMutationPlan<unknown>
): ClubDataset {
  const next = cloneDataset(dataset);

  const upsertTable = <T extends Record<string, unknown>>(
    list: T[],
    idField: keyof T,
    items?: MutationUpsertItem[]
  ): T[] => {
    if (!items || items.length === 0) return list;
    const map = new Map<string, T>();
    for (const row of list) map.set(String(row[idField]), row);
    for (const it of items) map.set(it.id, it.data as T);
    return Array.from(map.values());
  };

  const deleteTable = <T extends Record<string, unknown>>(
    list: T[],
    idField: keyof T,
    ids?: string[]
  ): T[] => {
    if (!ids || ids.length === 0) return list;
    const delSet = new Set(ids);
    return list.filter((row) => !delSet.has(String(row[idField])));
  };

  const { upserts, deletes } = plan;

  next.members = deleteTable(next.members as unknown as Record<string, unknown>[], 'member_id', deletes.members) as unknown as Member[];
  next.members = upsertTable(next.members as unknown as Record<string, unknown>[], 'member_id', upserts.members) as unknown as Member[];

  if (next.members_private || upserts.members_private || deletes.members_private) {
    const curPriv = next.members_private || [];
    const afterDelPriv = deleteTable(
      curPriv as unknown as Record<string, unknown>[],
      'member_id',
      deletes.members_private
    );
    next.members_private = upsertTable(
      afterDelPriv,
      'member_id',
      upserts.members_private
    ) as unknown as MemberPrivateRecord[];
  }

  next.sessions = deleteTable(next.sessions as unknown as Record<string, unknown>[], 'session_id', deletes.sessions) as unknown as Session[];
  next.sessions = upsertTable(next.sessions as unknown as Record<string, unknown>[], 'session_id', upserts.sessions) as unknown as Session[];

  next.attendance = deleteTable(next.attendance as unknown as Record<string, unknown>[], 'attendance_id', deletes.attendance) as unknown as Attendance[];
  next.attendance = upsertTable(next.attendance as unknown as Record<string, unknown>[], 'attendance_id', upserts.attendance) as unknown as Attendance[];

  next.session_items = deleteTable(next.session_items as unknown as Record<string, unknown>[], 'item_id', deletes.session_items) as unknown as SessionItem[];
  next.session_items = upsertTable(next.session_items as unknown as Record<string, unknown>[], 'item_id', upserts.session_items) as unknown as SessionItem[];

  next.schedule = deleteTable(next.schedule as unknown as Record<string, unknown>[], 'plan_id', deletes.schedule) as unknown as ScheduleDay[];
  next.schedule = upsertTable(next.schedule as unknown as Record<string, unknown>[], 'plan_id', upserts.schedule) as unknown as ScheduleDay[];

  next.monthly_bills = deleteTable(next.monthly_bills as unknown as Record<string, unknown>[], 'month', deletes.monthly_bills) as unknown as MonthlyBill[];
  next.monthly_bills = upsertTable(next.monthly_bills as unknown as Record<string, unknown>[], 'month', upserts.monthly_bills) as unknown as MonthlyBill[];

  next.monthly_dues = deleteTable(next.monthly_dues as unknown as Record<string, unknown>[], 'due_id', deletes.monthly_dues) as unknown as MonthlyDue[];
  next.monthly_dues = upsertTable(next.monthly_dues as unknown as Record<string, unknown>[], 'due_id', upserts.monthly_dues) as unknown as MonthlyDue[];

  next.settlements = deleteTable(next.settlements as unknown as Record<string, unknown>[], 'settlement_id', deletes.settlements) as unknown as Settlement[];
  next.settlements = upsertTable(next.settlements as unknown as Record<string, unknown>[], 'settlement_id', upserts.settlements) as unknown as Settlement[];

  next.fund_ledger = deleteTable((next.fund_ledger || []) as unknown as Record<string, unknown>[], 'entry_id', deletes.fund_ledger) as unknown as FundLedgerEntry[];
  next.fund_ledger = upsertTable((next.fund_ledger || []) as unknown as Record<string, unknown>[], 'entry_id', upserts.fund_ledger) as unknown as FundLedgerEntry[];

  next.manual_debts = deleteTable((next.manual_debts || []) as unknown as Record<string, unknown>[], 'debt_id', deletes.manual_debts) as unknown as ManualDebt[];
  next.manual_debts = upsertTable((next.manual_debts || []) as unknown as Record<string, unknown>[], 'debt_id', upserts.manual_debts) as unknown as ManualDebt[];

  next.editors = deleteTable(next.editors as unknown as Record<string, unknown>[], 'email', deletes.editors) as unknown as Editor[];
  next.editors = upsertTable(next.editors as unknown as Record<string, unknown>[], 'email', upserts.editors) as unknown as Editor[];

  if (upserts.settings && upserts.settings.length > 0) {
    const clubDoc = upserts.settings.find((x) => x.id === 'club');
    if (clubDoc) {
      next.settings = clubDoc.data as unknown as SettingsMap;
    }
  }

  return next;
}

// ============================================================================
// READ AGGREGATORS
// ============================================================================

export function buildScheduleData(dataset: ClubDataset, monthStr?: string): ScheduleData {
  const targetMonth =
    monthStr && /^\d{4}-\d{2}$/.test(monthStr.trim())
      ? monthStr.trim()
      : getTodayDateStr().slice(0, 7);

  const fixedByDate = new Map<string, Session>();
  for (const s of dataset.sessions) {
    if (s.type === 'BADMINTON' && s.billing_mode !== 'AD_HOC' && s.date.slice(0, 7) === targetMonth) {
      if (!fixedByDate.has(s.date)) fixedByDate.set(s.date, s);
    }
  }

  const days: ScheduleDay[] = dataset.schedule
    .filter((d) => d.date.slice(0, 7) === targetMonth)
    .map((d) => {
      const matched = fixedByDate.get(d.date);
      if (d.status !== 'CANCELLED' && matched) {
        return {
          ...d,
          status: 'DONE' as const,
          session_id: d.session_id || matched.session_id,
        };
      }
      return { ...d };
    })
    .sort((a, b) => a.date.localeCompare(b.date));

  return { month: targetMonth, days };
}

export function buildMonthlyBillData(
  dataset: ClubDataset,
  monthStr?: string,
  _depth = 0
): MonthlyBillData {
  const targetMonth =
    monthStr && /^\d{4}-\d{2}$/.test(monthStr.trim())
      ? monthStr.trim()
      : getTodayDateStr().slice(0, 7);

  const membersMap = buildMembersMap(dataset.members);
  const prevMonth = prevMonthStr(targetMonth);
  const billRow = dataset.monthly_bills.find((b) => b.month === targetMonth);
  const prevRow = dataset.monthly_bills.find((b) => b.month === prevMonth);

  const adhocSessionIds = new Set(
    dataset.sessions
      .filter((s) => s.type === 'BADMINTON' && s.billing_mode === 'AD_HOC')
      .map((s) => s.session_id)
  );
  const sessionsInMonth = dataset.sessions
    .filter((s) => s.type === 'BADMINTON' && s.date.slice(0, 7) === targetMonth && s.billing_mode !== 'AD_HOC')
    .sort((a, b) => b.date.localeCompare(a.date));
  const sessionsCost = sessionsInMonth.reduce((sum, s) => sum + (Number(s.total_amount) || 0), 0);

  const attendanceBySession = new Map<string, Attendance[]>();
  for (const a of dataset.attendance) {
    if (!a.session_id) continue;
    if (!attendanceBySession.has(a.session_id)) attendanceBySession.set(a.session_id, []);
    attendanceBySession.get(a.session_id)!.push(a);
  }

  let clubFundShuttleIncome = 0;
  let clubFundShuttleCollected = 0;
  for (const s of dataset.sessions) {
    if (s.type !== 'BADMINTON' || s.billing_mode !== 'AD_HOC' || s.date.slice(0, 7) !== targetMonth) {
      continue;
    }
    if (s.cost_detail) {
      try {
        const parsed = JSON.parse(s.cost_detail) as { shuttleSource?: string };
        if (parsed?.shuttleSource === 'CLUB_FUND' && (Number(s.shuttle_amount) || 0) > 0) {
          const clubShuttle = Math.min(
            Math.max(0, Math.round(Number(s.shuttle_amount) || 0)),
            Math.max(0, Math.round(Number(s.total_amount) || 0))
          );
          clubFundShuttleIncome += clubShuttle;

          const sessAtts = attendanceBySession.get(s.session_id) || [];
          const courtAndOther =
            Math.max(0, Math.round(Number(s.court_amount) || 0)) +
            Math.max(0, Math.round(Number(s.other_amount) || 0));
          if (courtAndOther === 0) {
            const paidAmt = sessAtts
              .filter((a) => a.is_paid)
              .reduce((sum, a) => sum + Math.max(0, Math.round(Number(a.fee_amount) || 0)), 0);
            clubFundShuttleCollected += Math.min(clubShuttle, paidAmt);
          } else {
            const nonPayers = sessAtts.filter((a) => a.member_id !== s.payer_id);
            const paidNonPayers = nonPayers.filter((a) => a.is_paid).length;
            if (nonPayers.length > 0) {
              clubFundShuttleCollected += Math.round(clubShuttle * (paidNonPayers / nonPayers.length));
            }
          }
        }
      } catch {
        // ignore invalid cost_detail
      }
    }
  }
  const unpaidClubFundShuttle = Math.max(0, clubFundShuttleIncome - clubFundShuttleCollected);

  let paidCount = 0;
  let paidAmount = 0;
  let unpaidAmount = 0;
  for (const a of dataset.attendance) {
    if (a.session_type !== 'BADMINTON' || adhocSessionIds.has(a.session_id)) continue;
    if (a.member_type_snapshot !== 'GUEST' || a.fee_amount <= 0) continue;
    const refMonth = a.is_paid && a.paid_at ? a.paid_at.slice(0, 7) : a.session_date.slice(0, 7);
    if (refMonth === targetMonth) {
      if (a.is_paid) {
        paidCount++;
        paidAmount += Number(a.fee_amount) || 0;
      } else {
        unpaidAmount += Number(a.fee_amount) || 0;
      }
    }
  }

  const schedule = buildScheduleData(dataset, targetMonth);
  const suggestedEstimate = estimateCourtCostFromSchedule(
    schedule.days,
    dataset.settings.court_price_per_hour
  );

  let carryIn = 0;
  if (billRow) {
    carryIn = Number(billRow.carry_in) || 0;
  } else if (prevRow) {
    carryIn =
      prevRow.status === 'CLOSED' || _depth > 0
        ? Number(prevRow.carry_out) || 0
        : buildMonthlyBillData(dataset, prevMonth, 1).bill.carry_out;
  }
  const estimate = billRow ? Number(billRow.estimate) || 0 : suggestedEstimate;
  const hasOverride =
    billRow &&
    billRow.actual_cost_override !== null &&
    billRow.actual_cost_override !== undefined &&
    String(billRow.actual_cost_override) !== '';
  const actualCostOverride = hasOverride ? Number(billRow.actual_cost_override) : null;
  const billedTotal = billRow ? Number(billRow.billed_total) || 0 : 0;
  const status = billRow ? billRow.status : ('OPEN' as const);
  const isProjectedCost =
    status === 'OPEN' && actualCostOverride === null && estimate > 0 && sessionsCost < estimate;
  const actualCost =
    actualCostOverride !== null
      ? actualCostOverride
      : estimate > 0
        ? estimate
        : sessionsCost;

  const calc = calculateMonthlyBill({
    estimate,
    carryIn,
    memberCount: billRow?.member_count || 0,
    roundingUnit: dataset.settings.rounding_unit,
    actualCost,
    guestIncome: paidAmount,
  });

  let parsedBillDetail: MonthlyBillDetail = {};
  if (billRow?.bill_detail) {
    try {
      const parsed = JSON.parse(billRow.bill_detail);
      if (parsed && typeof parsed === 'object') {
        parsedBillDetail = parsed as MonthlyBillDetail;
      }
    } catch {
      parsedBillDetail = {};
    }
  }
  const hasCarryOutOverride =
    parsedBillDetail.carryOutOverride !== undefined &&
    parsedBillDetail.carryOutOverride !== null &&
    Number.isFinite(Number(parsedBillDetail.carryOutOverride));
  const refundCredits = Array.isArray(parsedBillDetail.refundCredits)
    ? parsedBillDetail.refundCredits
    : [];
  const refundCreditsTotal =
    parsedBillDetail.refundCreditsTotal !== undefined
      ? Math.max(0, Math.round(Number(parsedBillDetail.refundCreditsTotal) || 0))
      : refundCredits.reduce((s, r) => s + (Number(r.amount) || 0), 0);
  const allLedger = collectEffectiveFundLedgerEntries(dataset);
  const reserveBalance = allLedger
    .filter((e) => e.fund_id === 'RESERVE_FUND')
    .reduce((sum, e) => sum + getFundEntrySignedAmount(e), 0);

  const monthLedger = allLedger.filter((e) => e.month === targetMonth);
  const operatingEntries = monthLedger.filter((e) => e.fund_id === 'OPERATING_FUND');
  const reserveEntries = monthLedger.filter((e) => e.fund_id === 'RESERVE_FUND');

  let fundIncomeTotal = 0;
  let fundExpenseTotal = 0;
  for (const e of operatingEntries) {
    const signed = getFundEntrySignedAmount(e);
    if (signed >= 0) fundIncomeTotal += signed;
    else fundExpenseTotal += Math.abs(signed);
  }
  const fundTransactionsNet = fundIncomeTotal - fundExpenseTotal;

  let reserveMonthIncome = 0;
  let reserveMonthExpense = 0;
  for (const e of reserveEntries) {
    const signed = getFundEntrySignedAmount(e);
    if (signed >= 0) reserveMonthIncome += signed;
    else reserveMonthExpense += Math.abs(signed);
  }
  const reserveMonthNet = reserveMonthIncome - reserveMonthExpense;

  const monthCloseTransferToReserve = allLedger
    .filter(
      (e) =>
        e.ref_month === targetMonth &&
        e.category === 'MONTH_CLOSE_TRANSFER' &&
        e.fund_id === 'RESERVE_FUND'
    )
    .reduce((sum, e) => sum + getFundEntrySignedAmount(e), 0);

  const fundTransactions = monthLedger.map(fundLedgerEntryToTransaction);
  const reserveLedgerEntries = allLedger
    .filter((e) => e.fund_id === 'RESERVE_FUND')
    .sort((a, b) => b.date.localeCompare(a.date) || b.created_at.localeCompare(a.created_at))
    .slice(0, 50);

  const contributions = normalizeContributionsList(
    parseContributionsSafe(billRow?.shuttle_contributions),
    membersMap
  );
  const paidFromFundContribsTotal = contributions
    .filter((c) => c.settlement_mode === 'PAID_FROM_FUND')
    .reduce((s, c) => s + (Number(c.amount) || 0), 0);

  const duesRaw = dataset.monthly_dues.filter((d) => d.month === targetMonth);
  let collectedMainTotal = 0;
  let unpaidMainTotal = 0;
  for (const d of duesRaw) {
    const amt = Math.max(0, Math.round(Number(d.amount) || 0));
    if (d.is_paid) collectedMainTotal += amt;
    else unpaidMainTotal += amt;
  }

  const carryOut = hasCarryOutOverride
    ? Math.round(Number(parsedBillDetail.carryOutOverride))
    : carryIn +
      billedTotal +
      paidAmount +
      clubFundShuttleIncome +
      fundTransactionsNet -
      actualCost -
      refundCreditsTotal -
      paidFromFundContribsTotal;
  const hasExplicitCashTracking =
    parsedBillDetail.venuePaid !== undefined ||
    parsedBillDetail.shuttleStockPurchased !== undefined;
  const shuttleStockPortion = parsedBillDetail.shuttleStockPurchased
    ? Math.max(0, Math.round(Number(billRow?.shuttle_tube_amount) || 0))
    : 0;
  const paidVenueOutflow =
    status === 'OPEN' && hasExplicitCashTracking
      ? parsedBillDetail.venuePaid
        ? Math.max(
            0,
            Math.round(
              Number(
                parsedBillDetail.venuePaidAmount ?? Math.max(0, actualCost - shuttleStockPortion)
              ) || 0
            )
          )
        : 0
      : Math.max(0, actualCost - shuttleStockPortion);

  const cashBalance =
    carryIn +
    collectedMainTotal +
    paidAmount +
    clubFundShuttleCollected +
    fundTransactionsNet -
    paidVenueOutflow -
    refundCreditsTotal -
    paidFromFundContribsTotal;

  // Giai đoạn 2: Quỹ Cọc / Ký quỹ (DEPOSIT_FUND) & Dư góp cầu (carry_over_credits)
  let depositFundNetCash = 0;
  let memberDepositNet = 0;
  let venueDepositNet = 0;
  for (const e of allLedger) {
    if (e.fund_id !== 'DEPOSIT_FUND') continue;
    const signed = getFundEntrySignedAmount(e);
    depositFundNetCash += signed;
    if (e.category === 'MEMBER_DEPOSIT' || e.category === 'MEMBER_DEPOSIT_REFUND') {
      memberDepositNet += signed;
    } else if (e.category === 'VENUE_DEPOSIT' || e.category === 'VENUE_DEPOSIT_RETURN') {
      venueDepositNet += -signed; // đặt cọc đi (EXPENSE) làm tăng tài sản cọc chủ sân
    }
  }
  const memberDepositLiability = Math.max(0, memberDepositNet);
  const venueDepositAsset = Math.max(0, venueDepositNet);

  let carryOverCreditsLiability = 0;
  const latestRelevantBill = [...dataset.monthly_bills]
    .filter(
      (b) =>
        b.month &&
        b.month <= targetMonth &&
        ((Number(b.billed_total) || 0) > 0 || b.status === 'CLOSED')
    )
    .sort((a, b) => b.month.localeCompare(a.month))[0];
  if (latestRelevantBill?.carry_over_credits) {
    carryOverCreditsLiability = parseContributionsSafe(latestRelevantBill.carry_over_credits).reduce(
      (sum, c) => sum + Math.max(0, Math.round(Number(c.amount) || 0)),
      0
    );
  }

  // Giai đoạn 2: Trung chuyển Thủ quỹ (TREASURER_CLEARING)
  const treasurerId = String(dataset.settings.treasurer_member_id || '').trim();
  let clearingUnreconciledIn = 0;
  let clearingUnreconciledOut = 0;
  if (treasurerId) {
    for (const st of dataset.settlements) {
      if (st.is_reconciled) continue;
      if (st.category && st.category !== 'DRINKING') continue;
      const amt = Math.max(0, Math.round(Number(st.amount) || 0));
      if (amt <= 0) continue;
      if (st.to_member_id === treasurerId && st.from_member_id !== treasurerId) {
        clearingUnreconciledIn += amt;
      } else if (st.from_member_id === treasurerId && st.to_member_id !== treasurerId) {
        clearingUnreconciledOut += amt;
      }
    }
  }
  const clearingNetHeld = clearingUnreconciledIn - clearingUnreconciledOut;

  // Giai đoạn 3: Kho Cầu CLB (SHUTTLE_INVENTORY — định giá chuẩn FIFO từng lô) & Quỹ Liên hoan
  const defaultPerTube = dataset.settings.shuttles_per_tube === 10 ? 10 : 12;
  const defaultPiecePrice = Math.max(0, Math.round(Number(dataset.settings.shuttle_price) || 25000));
  let shuttleInventoryCashNet = 0;
  let ledgerQtyNet = 0;

  interface InternalLot extends ShuttleInventoryLot {
    sortKey: string;
  }
  const inflowLots: InternalLot[] = [];
  const outflows: Array<{ id: string; date: string; time?: string; sortKey: string; label: string; qty: number }> = [];

  const extractTime = (iso?: string): string => {
    const m = String(iso || '').match(/T(\d{2}:\d{2})/);
    return m ? m[1] : '';
  };

  for (const e of allLedger) {
    if (e.fund_id !== 'SHUTTLE_INVENTORY') continue;
    const signed = getFundEntrySignedAmount(e);
    shuttleInventoryCashNet += signed;
    const qDelta = Math.round(Number(e.shuttle_qty_delta) || 0);
    ledgerQtyNet += qDelta;
    const tStr = extractTime(e.created_at);

    if (qDelta > 0) {
      const totalCost = Math.abs(signed);
      const explicitUnit = Number(e.shuttle_unit_price) || 0;
      const unitPrice =
        totalCost > 0 ? totalCost / qDelta : explicitUnit > 0 ? explicitUnit : defaultPiecePrice;
      const tubePrice = Math.round(unitPrice * defaultPerTube);
      const ownerName = e.member_id
        ? membersMap.get(e.member_id)?.name || e.member_id
        : 'Quỹ CLB';
      const sourceLabel =
        e.category === 'SHUTTLE_PURCHASE' && totalCost === 0
          ? 'Tồn đầu kỳ'
          : e.category === 'SHUTTLE_PURCHASE'
          ? 'Quỹ CLB mua'
          : 'Chỉnh tăng kho';
      inflowLots.push({
        lotId: e.entry_id,
        date: e.date,
        time: tStr || undefined,
        sortKey: `${e.date}T${tStr || '08:00'}_${e.entry_id}`,
        sourceLabel,
        ownerName,
        memberId: e.member_id || undefined,
        initialQty: qDelta,
        remainingQty: qDelta,
        totalCost: totalCost > 0 ? totalCost : Math.round(qDelta * unitPrice),
        unitPrice,
        tubePrice,
        remainingValue: totalCost > 0 ? totalCost : Math.round(qDelta * unitPrice),
        note: e.note || '',
        usages: [],
      });
    } else if (qDelta < 0) {
      outflows.push({
        id: e.entry_id,
        date: e.date,
        time: tStr || undefined,
        sortKey: `${e.date}T${tStr || '21:00'}_${e.entry_id}`,
        label: e.note || 'Xuất / Kiểm kê kho',
        qty: Math.abs(qDelta),
      });
    }
  }

  for (const b of dataset.monthly_bills || []) {
    if (!b?.shuttle_contributions) continue;
    const billPerTube = (() => {
      if (b.bill_detail) {
        try {
          const pd = JSON.parse(b.bill_detail) as MonthlyBillDetail;
          if (pd?.shuttleStockPerTube === 10 || pd?.shuttleStockPerTube === 12) {
            return pd.shuttleStockPerTube;
          }
        } catch {
          // ignore
        }
      }
      return defaultPerTube;
    })();
    for (const c of parseContributionsSafe(b.shuttle_contributions)) {
      const tubes = Math.max(0, Number(c.tube_qty) || 0);
      const pieces = Math.round(tubes * billPerTube);
      if (pieces <= 0) continue;
      ledgerQtyNet += pieces;
      const amt = Math.max(0, Math.round(Number(c.amount) || 0));
      const unitPrice = amt > 0 ? amt / pieces : defaultPiecePrice;
      const tubePrice =
        Number(c.unit_price) > 0
          ? Math.round(Number(c.unit_price))
          : Math.round(unitPrice * billPerTube);
      const cDate =
        c.created_at && /^\d{4}-\d{2}-\d{2}/.test(c.created_at)
          ? c.created_at.slice(0, 10)
          : `${b.month}-01`;
      const tStr = extractTime(c.created_at);
      const ownerName = c.member_name || membersMap.get(c.member_id)?.name || c.member_id;
      inflowLots.push({
        lotId: c.id,
        date: cDate,
        time: tStr || undefined,
        sortKey: `${cDate}T${tStr || '09:00'}_${c.id}`,
        sourceLabel:
          c.settlement_mode === 'PAID_FROM_FUND'
            ? 'Mua ngoài (Quỹ hoàn)'
            : 'Thành viên góp cầu',
        ownerName,
        memberId: c.member_id,
        initialQty: pieces,
        remainingQty: pieces,
        totalCost: amt > 0 ? amt : Math.round(pieces * unitPrice),
        unitPrice,
        tubePrice,
        remainingValue: amt > 0 ? amt : Math.round(pieces * unitPrice),
        note: c.note || '',
        usages: [],
      });
    }
  }

  let clubShuttleUsedQty = 0;
  for (const s of dataset.sessions) {
    if (s.type !== 'BADMINTON') continue;
    if (!s.cost_detail) continue;
    try {
      const parsed = JSON.parse(s.cost_detail) as { shuttleSource?: string };
      if (parsed?.shuttleSource === 'CLUB_FUND') {
        const usedQty = Math.max(0, Math.round(Number(s.shuttle_qty) || 0));
        clubShuttleUsedQty += usedQty;
        if (usedQty > 0) {
          const tStr = extractTime(s.created_at);
          outflows.push({
            id: s.session_id,
            date: s.date,
            time: tStr || undefined,
            sortKey: `${s.date}T${tStr || '20:00'}_${s.session_id}`,
            label: s.title || `Buổi ${s.date}`,
            qty: usedQty,
          });
        }
      }
    } catch {
      // ignore invalid cost_detail
    }
  }

  inflowLots.sort((a, b) => a.sortKey.localeCompare(b.sortKey));
  outflows.sort((a, b) => a.sortKey.localeCompare(b.sortKey));

  // Tiêu thụ từng lô theo thứ tự FIFO (Nhập trước — Xuất trước)
  let lotIdx = 0;
  for (const out of outflows) {
    let rem = out.qty;
    while (rem > 0 && lotIdx < inflowLots.length) {
      const lot = inflowLots[lotIdx];
      if (lot.remainingQty <= 0) {
        lotIdx += 1;
        continue;
      }
      const take = Math.min(rem, lot.remainingQty);
      lot.remainingQty -= take;
      rem -= take;
      lot.usages.push({
        id: out.id,
        date: out.date,
        time: out.time,
        label: out.label,
        qtyUsed: take,
      });
      if (lot.remainingQty <= 0) {
        lotIdx += 1;
      }
    }
  }

  for (const lot of inflowLots) {
    if (lot.remainingQty <= 0) {
      lot.remainingValue = 0;
    } else if (lot.remainingQty === lot.initialQty && lot.totalCost > 0) {
      lot.remainingValue = lot.totalCost;
    } else {
      lot.remainingValue = Math.round(lot.remainingQty * lot.unitPrice);
    }
  }

  const shuttleInventoryLots: ShuttleInventoryLot[] = inflowLots.map(
    ({ sortKey: _sk, ...rest }) => rest
  );
  const shuttleInventoryQty = ledgerQtyNet - clubShuttleUsedQty;
  const shuttleInventoryValue =
    shuttleInventoryQty > 0
      ? shuttleInventoryLots.reduce((sum, l) => sum + l.remainingValue, 0)
      : 0;
  const shuttleInventoryAvgPrice =
    shuttleInventoryQty > 0
      ? Math.round(shuttleInventoryValue / shuttleInventoryQty)
      : defaultPiecePrice;

  const operatingBreakdown: OperatingFundBreakdown = {
    carryIn,
    collectedMainTotal,
    guestPaidAmount: paidAmount,
    clubFundShuttleCollected,
    fundTransactionsNet,
    paidVenueOutflow,
    refundCreditsTotal,
    paidFromFundContribsTotal,
    billedTotal,
    actualCost,
    unpaidMainTotal,
    unpaidGuestAmount: unpaidAmount,
    unpaidClubFundShuttle,
  };

  const drinkingEventBalance = allLedger
    .filter((e) => e.fund_id === 'DRINKING_EVENT_FUND')
    .reduce((sum, e) => sum + getFundEntrySignedAmount(e), 0);

  const expectedTreasurerBankCash =
    cashBalance +
    reserveBalance +
    depositFundNetCash +
    shuttleInventoryCashNet +
    drinkingEventBalance +
    clearingNetHeld;
  let manualClubReceivables = 0;
  let manualClubPayables = 0;
  for (const md of dataset.manual_debts || []) {
    if (md.is_paid || md.target_type !== 'CLUB_FUND') continue;
    if (md.fund_id === 'DEPOSIT_FUND') continue;
    const amt = Math.max(0, Math.round(Number(md.amount) || 0));
    if (amt <= 0) continue;
    if (md.direction === 'CREDITOR_OWES') manualClubPayables += amt;
    else manualClubReceivables += amt;
  }
  const totalClubReceivables =
    unpaidMainTotal + unpaidAmount + unpaidClubFundShuttle + manualClubReceivables;
  const totalNonCashAssets = venueDepositAsset + shuttleInventoryValue;
  const totalClubNetWorth =
    expectedTreasurerBankCash +
    totalClubReceivables +
    totalNonCashAssets -
    memberDepositLiability -
    carryOverCreditsLiability -
    clearingNetHeld -
    manualClubPayables;

  const fundSummary: ClubFundSummary = {
    reserveBalance,
    reserveMonthIncome,
    reserveMonthExpense,
    reserveMonthNet,
    operatingCarryOut: carryOut,
    operatingCashBalance: cashBalance,
    operatingCarryOutBeforeTransfer: carryOut + monthCloseTransferToReserve,
    monthCloseTransferToReserve,
    totalClubCashBalance: cashBalance + reserveBalance,
    totalClubProjectedBalance: carryOut + reserveBalance,
    depositFundNetCash,
    memberDepositLiability,
    venueDepositAsset,
    carryOverCreditsLiability,
    clearingUnreconciledIn,
    clearingUnreconciledOut,
    clearingNetHeld,
    shuttleInventoryCashNet,
    shuttleInventoryQty,
    shuttleInventoryAvgPrice,
    shuttleInventoryValue,
    shuttleInventoryLots,
    operatingBreakdown,
    drinkingEventBalance,
    expectedTreasurerBankCash,
    totalClubReceivables,
    totalNonCashAssets,
    totalClubNetWorth,
  };

  const bill: MonthlyBill = {
    month: targetMonth,
    estimate,
    carry_in: carryIn,
    to_collect: billRow ? Number(billRow.to_collect) || 0 : calc.toCollect,
    member_count: billRow ? Number(billRow.member_count) || 0 : 0,
    per_member: billRow ? Number(billRow.per_member) || 0 : 0,
    billed_total: billedTotal,
    actual_cost: actualCost,
    logged_sessions_cost: sessionsCost,
    is_projected_cost: isProjectedCost,
    actual_cost_override: actualCostOverride,
    guest_income: paidAmount,
    carry_out: carryOut,
    status,
    created_by: billRow?.created_by || '',
    closed_at: billRow?.closed_at || '',
    updated_at: billRow?.updated_at || '',
    court_fee: billRow?.court_fee ?? suggestedEstimate,
    shuttle_tube_qty: billRow?.shuttle_tube_qty ?? 0,
    shuttle_tube_price: billRow?.shuttle_tube_price ?? 0,
    shuttle_tube_amount: billRow?.shuttle_tube_amount ?? 0,
    prev_overtime_fee: billRow?.prev_overtime_fee ?? 0,
    bill_detail: billRow?.bill_detail ?? '',
    shuttle_contributions: billRow?.shuttle_contributions ?? '[]',
    applied_credits_total: billRow?.applied_credits_total ?? 0,
    refund_credits_total: refundCreditsTotal,
    carry_over_credits: billRow?.carry_over_credits ?? '[]',
    club_fund_shuttle_income: clubFundShuttleIncome,
    club_fund_shuttle_collected: clubFundShuttleCollected,
    fund_income_total: fundIncomeTotal,
    fund_expense_total: fundExpenseTotal,
    fund_transactions_net: fundTransactionsNet,
    paid_from_fund_contribs_total: paidFromFundContribsTotal,
    collected_main_total: collectedMainTotal,
    unpaid_main_total: unpaidMainTotal,
    cash_balance: cashBalance,
  };

  const badmintonDues = buildBadmintonDues({
    monthlyDues: duesRaw.map((d) => ({ ...d, is_paid: false })),
    attendances: [],
    sessions: dataset.sessions,
    members: dataset.members,
    treasurerMemberId: dataset.settings.treasurer_member_id,
    transferPrefix: dataset.settings.transfer_prefix,
    vietqrTemplate: dataset.settings.vietqr_template,
  });

  const qrByDueId = new Map(badmintonDues.monthlyDues.map((x) => [x.due_id, x]));
  const issuedAtRef = billRow?.updated_at?.slice(0, 10) || `${targetMonth}-01`;
  const dues = duesRaw.map((d) => {
    const qr = qrByDueId.get(d.due_id);
    return {
      due_id: d.due_id,
      month: d.month,
      member_id: d.member_id,
      member_name: membersMap.get(d.member_id)?.name || d.member_name || d.member_id,
      amount: d.amount,
      base_amount: d.base_amount ?? d.amount,
      credit_amount: d.credit_amount ?? 0,
      credit_note: d.credit_note || '',
      is_new_member: Boolean(d.is_new_member),
      issued_at: d.issued_at || issuedAtRef,
      is_paid: d.is_paid,
      paid_at: d.paid_at,
      transferContent: qr?.transferContent || '',
      vietQrUrl: qr?.vietQrUrl || null,
    };
  });

  let suggestedPrevOvertime = 0;
  for (const s of dataset.sessions) {
    if (s.type !== 'BADMINTON' || s.billing_mode === 'AD_HOC' || s.date.slice(0, 7) !== prevMonth) continue;
    if (s.cost_detail) {
      try {
        const parsed = JSON.parse(s.cost_detail) as {
          courtLines?: Array<{
            isExtra?: boolean;
            amount?: number;
            courts?: number;
            hours?: number;
            pricePerHour?: number;
          }>;
        };
        if (Array.isArray(parsed.courtLines)) {
          for (const line of parsed.courtLines) {
            if (!line?.isExtra) continue;
            const amt =
              line.amount !== undefined
                ? Number(line.amount) || 0
                : Math.round((Number(line.courts) || 0) * (Number(line.hours) || 0) * (Number(line.pricePerHour) || 0));
            suggestedPrevOvertime += Math.max(0, amt);
          }
          continue;
        }
      } catch {
        // fallback below
      }
    }
    if (s.court_amount > 0 && s.shuttle_amount === 0 && s.other_amount === 0) {
      suggestedPrevOvertime += s.court_amount;
    }
  }

  let prevOvertimePaidFromFund = 0;
  for (const e of allLedger) {
    if (e.month === prevMonth && e.category === 'OVERTIME_PAID') {
      const signed = getFundEntrySignedAmount(e);
      if (signed < 0) {
        prevOvertimePaidFromFund += Math.abs(signed);
      }
    }
  }
  suggestedPrevOvertime = Math.max(0, suggestedPrevOvertime - prevOvertimePaidFromFund);

  const prevMonthMemberIds = Array.from(
    new Set(
      dataset.monthly_dues
        .filter((d) => d.month === prevMonth && d.member_id)
        .map((d) => d.member_id)
    )
  );

  return {
    month: targetMonth,
    bill,
    dues,
    sessions: sessionsInMonth,
    guestIncomeDetail: { paidCount, paidAmount, unpaidAmount },
    suggestedEstimateFromSchedule: suggestedEstimate,
    suggestedPrevOvertime,
    prevMonthMemberIds,
    contributions,
    prevMonthContributions: [
      ...normalizeContributionsList(
        parseContributionsSafe(prevRow?.shuttle_contributions),
        membersMap,
        nowIsoVN(),
        'PREV_MONTH'
      ).filter((c) => c.settlement_mode !== 'PAID_FROM_FUND'),
      ...normalizeContributionsList(
        parseContributionsSafe(prevRow?.carry_over_credits),
        membersMap,
        nowIsoVN(),
        'PREV_MONTH'
      ),
    ],
    fundTransactions,
    refundCredits,
    fundSummary,
    reserveLedgerEntries,
  };
}

export function buildDebtsData(dataset: ClubDataset): SeparatedDebtsData {
  const membersMap = buildMembersMap(dataset.members);
  const badmintonBase = buildBadmintonDues({
    monthlyDues: dataset.monthly_dues,
    attendances: dataset.attendance,
    sessions: dataset.sessions,
    members: dataset.members,
    treasurerMemberId: dataset.settings.treasurer_member_id,
    transferPrefix: dataset.settings.transfer_prefix,
    vietqrTemplate: dataset.settings.vietqr_template,
  });

  const billByMonth = new Map(dataset.monthly_bills.map((b) => [b.month, b]));
  const enrichSettlement = (st: Settlement): Settlement => ({
    ...st,
    from_name: st.from_name || membersMap.get(st.from_member_id)?.name || st.from_member_id,
    to_name: st.to_name || membersMap.get(st.to_member_id)?.name || st.to_member_id,
  });

  const isManualSettlement = (st: Settlement): boolean =>
    String(st.source_ledger_ids || '').trim().startsWith('MDB:');

  const paidMonthlyDues = dataset.monthly_dues
    .filter((d) => d.is_paid)
    .map((d) => ({
      due_id: d.due_id,
      month: d.month,
      member_id: d.member_id,
      member_name: membersMap.get(d.member_id)?.name || d.member_name || d.member_id,
      amount: Math.round(Number(d.amount) || 0),
      base_amount: d.base_amount ?? d.amount,
      credit_amount: d.credit_amount ?? 0,
      credit_note: d.credit_note || '',
      is_new_member: d.is_new_member,
      issued_at: d.issued_at || billByMonth.get(d.month)?.updated_at?.slice(0, 10) || `${d.month}-01`,
      is_paid: true,
      paid_at: d.paid_at || '',
      confirmed_by: d.confirmed_by || '',
      transferContent: '',
      vietQrUrl: null,
    }))
    .sort((a, b) => (b.paid_at || b.month).localeCompare(a.paid_at || a.month) || a.member_name.localeCompare(b.member_name, 'vi'));

  const badminton = {
    ...badmintonBase,
    monthlyDues: badmintonBase.monthlyDues.map((d) => ({
      ...d,
      issued_at: d.issued_at || billByMonth.get(d.month)?.updated_at?.slice(0, 10) || `${d.month}-01`,
    })),
    paidMonthlyDues,
    recentSettlements: dataset.settlements
      .filter((s) => s.category === 'BADMINTON' && !isManualSettlement(s))
      .map(enrichSettlement)
      .sort((a, b) => b.settled_at.localeCompare(a.settled_at)),
  };

  const drinkingUnpaid = dataset.attendance
    .filter((a) => a.session_type === 'DRINKING' && !a.is_paid)
    .map((a) => ({
      ...a,
      member_name: a.member_name || membersMap.get(a.member_id)?.name || a.member_id,
      creditor_name: a.creditor_name || membersMap.get(a.creditor_id)?.name || a.creditor_id,
    }));

  const unreconciledDrinking = dataset.settlements.filter(
    (s) => !s.is_reconciled && !isManualSettlement(s) && (!s.category || s.category === 'DRINKING')
  );

  const simplified = simplifyDebts({
    attendances: drinkingUnpaid,
    sessions: dataset.sessions,
    members: dataset.members,
    unreconciledSettlements: unreconciledDrinking,
    transferPrefix: dataset.settings.transfer_prefix,
    vietqrTemplate: dataset.settings.vietqr_template,
  });

  const manualBase = buildManualDebts({
    manualDebts: dataset.manual_debts || [],
    members: dataset.members,
    treasurerMemberId: dataset.settings.treasurer_member_id,
    transferPrefix: dataset.settings.transfer_prefix,
    vietqrTemplate: dataset.settings.vietqr_template,
  });

  return {
    treasurerMemberId: dataset.settings.treasurer_member_id,
    badminton,
    drinking: {
      netBalances: simplified.netBalances,
      simplifiedTransfers: simplified.transfers.map((t) => ({
        fromMemberId: t.fromMember.member_id,
        fromName: t.fromMember.name,
        toMemberId: t.toMember.member_id,
        toName: t.toMember.name,
        amount: t.amount,
        transferContent: t.transferContent,
        toBank: t.toMember.bank_bin
          ? {
              bankBin: t.toMember.bank_bin,
              bankName: t.toMember.bank_name,
              accountNo: t.toMember.account_no,
              accountName: t.toMember.account_name,
            }
          : null,
        vietQrUrl: t.vietQrUrl,
      })),
      unpaidAttendances: drinkingUnpaid,
      recentSettlements: dataset.settlements
        .filter((s) => !isManualSettlement(s) && (!s.category || s.category === 'DRINKING'))
        .map(enrichSettlement)
        .sort((a, b) => b.settled_at.localeCompare(a.settled_at)),
      unreconciledSettlements: unreconciledDrinking.map(enrichSettlement),
      imbalanceAmount: simplified.imbalanceAmount ?? 0,
      totalOutstanding: simplified.totalOutstanding,
    },
    manual: {
      ...manualBase,
      recentSettlements: dataset.settlements
        .filter((s) => isManualSettlement(s))
        .map(enrichSettlement)
        .sort((a, b) => b.settled_at.localeCompare(a.settled_at)),
    },
  };
}

export function buildGuestStatsData(dataset: ClubDataset, monthStr?: string): GuestStatsData {
  const targetMonth =
    monthStr && /^\d{4}-\d{2}$/.test(monthStr.trim())
      ? monthStr.trim()
      : getTodayDateStr().slice(0, 7);

  const membersMap = buildMembersMap(dataset.members);
  const byGuest = new Map<string, GuestStatItem>();
  const adhocSessionIds = new Set(
    dataset.sessions
      .filter((s) => s.type === 'BADMINTON' && s.billing_mode === 'AD_HOC')
      .map((s) => s.session_id)
  );
  let totalVisits = 0;
  let totalFee = 0;
  let totalPaid = 0;
  let totalUnpaid = 0;
  let collectedInMonthAmount = 0;

  for (const att of dataset.attendance) {
    if (
      att.member_type_snapshot !== 'GUEST' ||
      att.session_type !== 'BADMINTON' ||
      adhocSessionIds.has(att.session_id)
    ) {
      continue;
    }

    const fee = Number(att.fee_amount) || 0;
    const paidRefMonth = att.is_paid && att.paid_at ? att.paid_at.slice(0, 7) : att.session_date.slice(0, 7);
    if (att.is_paid && paidRefMonth === targetMonth) {
      collectedInMonthAmount += fee;
    }

    if (att.session_date.slice(0, 7) !== targetMonth) {
      continue;
    }

    let item = byGuest.get(att.member_id);
    if (!item) {
      item = {
        memberId: att.member_id,
        name: membersMap.get(att.member_id)?.name || att.member_name || att.member_id,
        sessionCount: 0,
        dates: [],
        totalFee: 0,
        totalPaid: 0,
        totalUnpaid: 0,
        sessions: [],
      };
      byGuest.set(att.member_id, item);
    }

    item.sessionCount += 1;
    if (!item.dates.includes(att.session_date)) item.dates.push(att.session_date);
    item.totalFee += fee;
    if (att.is_paid) {
      item.totalPaid += fee;
      totalPaid += fee;
    } else {
      item.totalUnpaid += fee;
      totalUnpaid += fee;
    }
    totalVisits += 1;
    totalFee += fee;

    item.sessions.push({
      attendanceId: att.attendance_id,
      sessionId: att.session_id,
      date: att.session_date,
      sessionType: att.session_type,
      feeAmount: fee,
      isPaid: att.is_paid,
    });
  }

  const guests = Array.from(byGuest.values())
    .map((g) => ({
      ...g,
      dates: [...g.dates].sort(),
      sessions: [...g.sessions].sort((a, b) => a.date.localeCompare(b.date)),
    }))
    .sort((a, b) =>
      b.totalUnpaid !== a.totalUnpaid
        ? b.totalUnpaid - a.totalUnpaid
        : b.sessionCount - a.sessionCount
    );
  return {
    month: targetMonth,
    summary: {
      totalGuests: guests.length,
      totalVisits,
      totalFee,
      totalPaid,
      totalUnpaid,
      collectedInMonthAmount,
    },
    guests,
  };
}

export function buildDashboardData(
  dataset: ClubDataset,
  periodType: PeriodType = 'MONTH',
  refDate?: string
): DashboardData {
  const rDate = refDate && /^\d{4}-\d{2}-\d{2}$/.test(refDate) ? refDate : getTodayDateStr();
  const period = getPeriodRange(periodType, rDate);
  const currentMonth = rDate.slice(0, 7);
  const monthlyBill = buildMonthlyBillData(dataset, currentMonth);
  const debts = buildDebtsData(dataset);
  const membersMap = buildMembersMap(dataset.members);

  let monthlyBillCostInPeriod = 0;
  const issuedOrClosedMonths = new Set<string>();
  if (periodType !== 'WEEK') {
    const startMonth = period.startDate ? period.startDate.slice(0, 7) : '';
    const endMonth = period.endDate ? period.endDate.slice(0, 7) : '9999-12';
    const monthSet = new Set<string>();
    for (const b of dataset.monthly_bills) {
      if (b.month) monthSet.add(b.month);
    }
    for (const d of dataset.monthly_dues) {
      if (d.month) monthSet.add(d.month);
    }
    for (const m of monthSet) {
      if (startMonth && m < startMonth) continue;
      if (m > endMonth) continue;
      const mb = buildMonthlyBillData(dataset, m);
      const isIssuedOrClosed =
        mb.bill.status === 'CLOSED' || mb.bill.billed_total > 0 || mb.dues.length > 0;
      if (isIssuedOrClosed) {
        issuedOrClosedMonths.add(m);
        monthlyBillCostInPeriod += Number(mb.bill.actual_cost) || 0;
      }
    }
  }

  let badCost = 0;
  let badCount = 0;
  let fixedCount = 0;
  let adhocCount = 0;
  let drinkCost = 0;
  let drinkCount = 0;

  for (const s of dataset.sessions) {
    if (period.startDate && s.date < period.startDate) continue;
    if (period.endDate && s.date > period.endDate) continue;
    if (s.type === 'BADMINTON') {
      badCount++;
      if (s.billing_mode === 'AD_HOC') {
        adhocCount++;
        badCost += Number(s.total_amount) || 0;
      } else {
        fixedCount++;
        // Tránh đếm trùng: tháng đã phát hành/chốt hóa đơn đã tính qua monthlyBillCostInPeriod
        if (periodType === 'WEEK' || !issuedOrClosedMonths.has(s.date.slice(0, 7))) {
          badCost += Number(s.total_amount) || 0;
        }
      }
    } else if (s.type === 'DRINKING') {
      drinkCost += Number(s.total_amount) || 0;
      drinkCount++;
    }
  }

  const recentSessions = [...dataset.sessions]
    .sort((a, b) => b.date.localeCompare(a.date) || b.created_at.localeCompare(a.created_at))
    .slice(0, 5)
    .map((s) => ({
      ...s,
      payer_name: s.payer_name || membersMap.get(s.payer_id)?.name || s.payer_id,
    }));

  return {
    period,
    currentMonth,
    badminton: {
      periodCost: badCost + monthlyBillCostInPeriod,
      monthlyBillCostInPeriod,
      sessionCount: badCount,
      fixedSessionCount: fixedCount,
      adhocSessionCount: adhocCount,
      guestIncomeInMonth: monthlyBill.bill.guest_income,
      carryIn: monthlyBill.bill.carry_in,
      projectedCarryOut: monthlyBill.bill.carry_out,
      unpaidTotal: debts.badminton.totalOutstanding,
      monthlyBillIssued: monthlyBill.dues.length > 0 || monthlyBill.bill.billed_total > 0,
      monthlyBillStatus: monthlyBill.bill.status,
      estimate: monthlyBill.bill.estimate,
      billedTotal: monthlyBill.bill.billed_total,
      actualCost: monthlyBill.bill.actual_cost,
      perMember: monthlyBill.bill.per_member,
      paidMembersCount: monthlyBill.dues.filter((d) => d.is_paid).length,
      totalMembersCount: monthlyBill.dues.length,
      reserveBalance: monthlyBill.fundSummary?.reserveBalance ?? 0,
      operatingCashBalance: monthlyBill.fundSummary?.operatingCashBalance ?? 0,
    },
    drinking: {
      periodCost: drinkCost,
      sessionCount: drinkCount,
      unpaidTotal: debts.drinking.totalOutstanding,
    },
    recentSessions,
  };
}

export function buildSessionDetail(dataset: ClubDataset, sessionId: string): SessionDetailData {
  const membersMap = buildMembersMap(dataset.members);
  const rawSession = dataset.sessions.find((s) => s.session_id === sessionId);
  if (!rawSession) {
    throw new ApiClientError('NOT_FOUND', `Không tìm thấy buổi ${sessionId}`, 404);
  }
  const session: Session = {
    ...rawSession,
    payer_name: rawSession.payer_name || membersMap.get(rawSession.payer_id)?.name || rawSession.payer_id,
  };
  const attendances = dataset.attendance
    .filter((a) => a.session_id === sessionId)
    .map((a) => ({
      ...a,
      member_name: a.member_name || membersMap.get(a.member_id)?.name || a.member_id,
      creditor_name: a.creditor_name || membersMap.get(a.creditor_id)?.name || a.creditor_id,
    }));
  const items = dataset.session_items
    .filter((it) => it.session_id === sessionId)
    .map((it) => ({
      ...it,
      member_name: it.member_name || membersMap.get(it.member_id)?.name || it.member_id,
    }));

  return { session, attendances, items };
}

export function buildScheduleBundleData(
  dataset: ClubDataset,
  month?: string,
  includeSessions = false
): ScheduleBundleData {
  const targetMonth =
    month && /^\d{4}-\d{2}$/.test(month.trim())
      ? month.trim()
      : getTodayDateStr().slice(0, 7);
  const membersMap = buildMembersMap(dataset.members);
  const sessions: Session[] = includeSessions
    ? [...dataset.sessions]
        .sort((a, b) => b.date.localeCompare(a.date) || b.created_at.localeCompare(a.created_at))
        .map((s) => ({
          ...s,
          payer_name: s.payer_name || membersMap.get(s.payer_id)?.name || s.payer_id,
        }))
    : [];
  return {
    bootstrap: {
      settings: { ...dataset.settings },
      members: [...dataset.members],
      closedMonths: (dataset.monthly_bills || [])
        .filter((b) => b.status === 'CLOSED')
        .map((b) => b.month),
    },
    schedule: buildScheduleData(dataset, targetMonth),
    sessions,
  };
}

export function buildAllData(
  dataset: ClubDataset,
  periodType: PeriodType = 'MONTH',
  refDate?: string,
  month?: string
): AllDataResponse {
  const rDate = refDate && /^\d{4}-\d{2}-\d{2}$/.test(refDate) ? refDate : getTodayDateStr();
  const targetMonth = month && /^\d{4}-\d{2}$/.test(month) ? month : rDate.slice(0, 7);
  const membersMap = buildMembersMap(dataset.members);

  const debts = buildDebtsData(dataset);
  const cutoffDateStr = getCutoffDateSixMonthsAgo(rDate);
  const unpaidSessionSet = new Set<string>();
  for (const a of debts.drinking.unpaidAttendances) unpaidSessionSet.add(a.session_id);
  for (const g of debts.badminton.guestDues) unpaidSessionSet.add(g.session_id);
  for (const ad of debts.badminton.adhocDues) unpaidSessionSet.add(ad.session_id);

  const recentSessions = dataset.sessions
    .filter((s) => s.date >= cutoffDateStr || unpaidSessionSet.has(s.session_id))
    .sort((a, b) => b.date.localeCompare(a.date) || b.created_at.localeCompare(a.created_at))
    .map((s) => ({
      ...s,
      payer_name: s.payer_name || membersMap.get(s.payer_id)?.name || s.payer_id,
    }));

  return {
    bootstrap: {
      settings: { ...dataset.settings },
      members: [...dataset.members],
      closedMonths: dataset.monthly_bills
        .filter((b) => b.status === 'CLOSED')
        .map((b) => b.month),
    },
    dashboard: buildDashboardData(dataset, periodType, rDate),
    sessions: recentSessions,
    debts,
    schedule: buildScheduleData(dataset, targetMonth),
    monthlyBill: buildMonthlyBillData(dataset, targetMonth),
    guestStats: buildGuestStatsData(dataset, targetMonth),
    fundLedger: collectEffectiveFundLedgerEntries(dataset),
  };
}

// ============================================================================
// MUTATION PLANNERS (100% Parity with SheetService.gs)
// ============================================================================

function resolveQuickNewGuests(
  existingMembers: Member[],
  rawNewGuests: CreateSessionPayload['new_guests'] = [],
  rawPaidImmediate: string[] = [],
  now: string
): {
  allMembers: Member[];
  createdMembers: Member[];
  newGuestMemberIds: string[];
  paidImmediatelySet: Set<string>;
} {
  const allMembers = [...existingMembers];
  const byNameLower = new Map<string, Member>();
  for (const m of allMembers) {
    byNameLower.set(m.name.trim().toLowerCase(), m);
  }
  const paidImmediatelySet = new Set<string>(rawPaidImmediate.map((id) => String(id).trim()).filter(Boolean));
  const createdMembers: Member[] = [];
  const newGuestMemberIds: string[] = [];

  rawNewGuests.forEach((gItem, gIdx) => {
    const gName = typeof gItem === 'string' ? gItem.trim() : String(gItem?.name || '').trim();
    if (!gName) return;

    const existing = byNameLower.get(gName.toLowerCase());
    if (existing) {
      newGuestMemberIds.push(existing.member_id);
      if (typeof gItem === 'object' && gItem?.paidImmediately === true) {
        paidImmediatelySet.add(existing.member_id);
      }
      return;
    }

    const newId = generateEntityId('MEM', String(gIdx));
    const newMem: Member = {
      member_id: newId,
      name: gName,
      aliases: typeof gItem === 'object' && gItem ? String(gItem.aliases || '').trim() : '',
      type: 'GUEST',
      phone: '',
      bank_bin: '',
      bank_name: '',
      account_no: '',
      account_name: '',
      email: '',
      has_email: false,
      is_active: true,
      created_at: now,
      updated_at: now,
    };
    allMembers.push(newMem);
    createdMembers.push(newMem);
    byNameLower.set(gName.toLowerCase(), newMem);
    newGuestMemberIds.push(newId);

    if (typeof gItem === 'object' && gItem?.paidImmediately === true) {
      paidImmediatelySet.add(newId);
    }
  });

  return { allMembers, createdMembers, newGuestMemberIds, paidImmediatelySet };
}

function resolvePrimaryDrinkingPayer(
  items: SessionItem[],
  fallbackPayerId: string
): string {
  const billTotals = new Map<string, number>();
  const anyTotals = new Map<string, number>();
  for (const it of items) {
    const amt = Math.max(0, Number(it.amount) || 0);
    const mId = String(it.member_id || '').trim();
    if (!mId || amt <= 0) continue;
    anyTotals.set(mId, (anyTotals.get(mId) || 0) + amt);
    if (String(it.kind || '').toUpperCase() === 'BILL') {
      billTotals.set(mId, (billTotals.get(mId) || 0) + amt);
    }
  }
  const sourceMap = billTotals.size > 0 ? billTotals : anyTotals;
  let bestId = '';
  let bestAmt = -1;
  for (const [mId, amt] of sourceMap.entries()) {
    if (amt > bestAmt) {
      bestAmt = amt;
      bestId = mId;
    }
  }
  return bestId || fallbackPayerId;
}

function buildDrinkingSplitRows(params: {
  sessionId: string;
  dateStr: string;
  attendeeIds: string[];
  rawItems: SessionItemInput[] | undefined;
  payerId: string;
  totalAmountFallback: number;
  roundingUnit: number;
  membersMap: Map<string, Member>;
  now: string;
}): {
  totalAmount: number;
  perPersonAmount: number;
  attendeeCount: number;
  attendanceRows: Attendance[];
  itemsToSave: SessionItem[];
  primaryPayerId: string;
} {
  const {
    sessionId,
    dateStr,
    attendeeIds,
    rawItems,
    payerId,
    totalAmountFallback,
    roundingUnit,
    membersMap,
    now,
  } = params;

  const normalizedItems: SessionItemInput[] =
    Array.isArray(rawItems) && rawItems.length > 0
      ? rawItems.filter((it) => Math.round(Number(it.amount) || 0) > 0 && String(it.member_id || '').trim())
      : totalAmountFallback > 0 && payerId
        ? [{ member_id: payerId, kind: 'BILL', item_name: 'Hóa đơn quán', amount: totalAmountFallback }]
        : [];

  const itemsToSave: SessionItem[] = normalizedItems.map((it, idx) => ({
    item_id: generateEntityId('ITM', String(idx)),
    session_id: sessionId,
    member_id: it.member_id.trim(),
    member_name: membersMap.get(it.member_id.trim())?.name || '',
    kind: it.kind || 'ITEM',
    item_name: String(it.item_name || 'Đóng góp').trim(),
    amount: Math.max(0, Math.round(Number(it.amount) || 0)),
  }));

  const primaryPayerId = resolvePrimaryDrinkingPayer(itemsToSave, payerId);
  const split = calculateDrinkingSplit(attendeeIds, normalizedItems, roundingUnit, primaryPayerId);

  const attendanceRows: Attendance[] = split.splits.map((sp, idx) => {
    const member = membersMap.get(sp.memberId);
    return {
      attendance_id: generateEntityId('ATT', String(idx)),
      session_id: sessionId,
      session_date: dateStr,
      session_type: 'DRINKING',
      member_id: sp.memberId,
      member_name: member?.name || sp.memberId,
      member_type_snapshot: member?.type === 'GUEST' ? 'GUEST' : 'MAIN',
      fee_amount: sp.perPersonAmount,
      creditor_id: primaryPayerId || '',
      contributed_amount: sp.contributedAmount,
      net_amount: sp.netAmount,
      is_paid: sp.isPaid,
      paid_at: sp.isPaid ? now : '',
      settlement_id: '',
      note: '',
    };
  });

  return {
    totalAmount: split.totalAmount,
    perPersonAmount: split.perPersonAmount,
    attendeeCount: attendanceRows.length,
    attendanceRows,
    itemsToSave,
    primaryPayerId,
  };
}

export function planCreateSession(
  dataset: ClubDataset,
  payload: CreateSessionPayload,
  editorEmail: string
): BatchMutationPlan<CreateSessionResponse> {
  const now = nowIsoVN();
  const sessionType = payload.type;
  if (sessionType !== 'BADMINTON' && sessionType !== 'DRINKING') {
    throw new ApiClientError('BAD_REQUEST', 'type phải là BADMINTON hoặc DRINKING.', 400);
  }
  const dateStr = String(payload.date || getTodayDateStr()).trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
    throw new ApiClientError('BAD_REQUEST', 'Định dạng date phải là YYYY-MM-DD.', 400);
  }

  const settings = dataset.settings;
  const guestFee = Math.max(0, Math.round(Number(payload.guestFee ?? settings.guest_fee) || 0));
  const treasurerId = settings.treasurer_member_id;
  let payerId = String(payload.payerId || treasurerId || '').trim();

  const guestRes = resolveQuickNewGuests(
    dataset.members,
    payload.new_guests || [],
    payload.paidImmediatelyMemberIds || [],
    now
  );
  const membersMap = buildMembersMap(guestRes.allMembers);
  const attendeeIds = Array.from(
    new Set([...(payload.attendeeIds || []), ...guestRes.newGuestMemberIds].map((id) => String(id).trim()).filter(Boolean))
  );

  const sessionId = generateEntityId('SES');
  const billingMode =
    sessionType === 'BADMINTON'
      ? payload.billingMode === 'AD_HOC'
        ? 'AD_HOC'
        : 'MONTHLY'
      : undefined;

  let planId = String(payload.planId || '').trim();
  if (sessionType === 'BADMINTON' && billingMode !== 'AD_HOC' && !planId) {
    const matchedPlan = dataset.schedule.find(
      (d) => d.date === dateStr && d.status !== 'CANCELLED'
    );
    if (matchedPlan) planId = matchedPlan.plan_id;
  }

  let totalAmount = Math.max(0, Math.round(Number(payload.totalAmount) || 0));
  let perPerson = 0;
  let attendeeCount = attendeeIds.length;
  let attendanceRows: Attendance[] = [];
  let itemsToSave: SessionItem[] = [];
  const unit = settings.rounding_unit || 1000;

  const effectiveShuttleSource =
    payload.shuttleSource || payload.costDetail?.shuttleSource;
  const courtAmountVal =
    sessionType === 'BADMINTON' ? Math.max(0, Math.round(Number(payload.courtAmount) || 0)) : 0;
  const shuttleAmountVal =
    sessionType === 'BADMINTON' ? Math.max(0, Math.round(Number(payload.shuttleAmount) || 0)) : 0;
  const otherAmountVal =
    sessionType === 'BADMINTON' ? Math.max(0, Math.round(Number(payload.otherAmount) || 0)) : 0;
  const isPureClubShuttle =
    sessionType === 'BADMINTON' &&
    billingMode === 'AD_HOC' &&
    effectiveShuttleSource === 'CLUB_FUND' &&
    courtAmountVal === 0 &&
    otherAmountVal === 0 &&
    shuttleAmountVal > 0;

  if (sessionType === 'BADMINTON') {
    if (billingMode === 'AD_HOC') {
      if (isPureClubShuttle) {
        payerId = treasurerId || payerId;
      }
      perPerson = calculateAdhocPerPerson(totalAmount, attendeeIds.length, unit);
      attendanceRows = attendeeIds.map((mId, idx) => {
        const member = membersMap.get(mId);
        if (!member) throw new ApiClientError('NOT_FOUND', `Không tìm thấy thành viên ${mId}`, 404);
        const isPaid =
          (!isPureClubShuttle && mId === payerId) ||
          guestRes.paidImmediatelySet.has(mId) ||
          perPerson === 0;
        return {
          attendance_id: generateEntityId('ATT', String(idx)),
          session_id: sessionId,
          session_date: dateStr,
          session_type: 'BADMINTON',
          member_id: mId,
          member_name: member.name,
          member_type_snapshot: member.type === 'GUEST' ? 'GUEST' : 'MAIN',
          fee_amount: perPerson,
          creditor_id: payerId,
          contributed_amount: 0,
          net_amount: isPaid ? 0 : perPerson,
          is_paid: isPaid,
          paid_at: isPaid ? now : '',
          settlement_id: '',
          note: '',
        };
      });
    } else {
      attendanceRows = attendeeIds.map((mId, idx) => {
        const member = membersMap.get(mId);
        if (!member) throw new ApiClientError('NOT_FOUND', `Không tìm thấy thành viên ${mId}`, 404);
        const mType = member.type === 'GUEST' ? 'GUEST' : 'MAIN';
        const fee = mType === 'GUEST' ? guestFee : 0;
        const isPaid = mType === 'MAIN' || guestRes.paidImmediatelySet.has(mId) || fee === 0;
        return {
          attendance_id: generateEntityId('ATT', String(idx)),
          session_id: sessionId,
          session_date: dateStr,
          session_type: 'BADMINTON',
          member_id: mId,
          member_name: member.name,
          member_type_snapshot: mType,
          fee_amount: fee,
          creditor_id: treasurerId || payerId,
          contributed_amount: 0,
          net_amount: isPaid ? 0 : fee,
          is_paid: isPaid,
          paid_at: isPaid ? now : '',
          settlement_id: '',
          note: '',
        };
      });
    }
  } else {
    const split = buildDrinkingSplitRows({
      sessionId,
      dateStr,
      attendeeIds,
      rawItems: payload.items,
      payerId,
      totalAmountFallback: totalAmount,
      roundingUnit: unit,
      membersMap,
      now,
    });
    if (split.attendeeCount === 0) {
      throw new ApiClientError('BAD_REQUEST', 'Buổi Ăn nhậu phải có ít nhất 1 người tham gia.', 400);
    }
    totalAmount = split.totalAmount;
    perPerson = split.perPersonAmount;
    attendeeCount = split.attendeeCount;
    attendanceRows = split.attendanceRows;
    itemsToSave = split.itemsToSave;
    payerId = split.primaryPayerId;
  }

  const createCostDetailPayload =
    sessionType === 'BADMINTON'
      ? payload.costDetail
        ? {
            ...payload.costDetail,
            ...(payload.shuttleSource ? { shuttleSource: payload.shuttleSource } : {}),
          }
        : payload.shuttleSource
        ? {
            courtLines: [],
            shuttlePrice: 0,
            courtOverride: false,
            shuttleOverride: false,
            totalOverride: false,
            shuttleSource: payload.shuttleSource,
          }
        : null
      : null;

  const resolvedPayerId =
    sessionType === 'BADMINTON' && billingMode !== 'AD_HOC' ? treasurerId || payerId : payerId;
  const session: Session = {
    session_id: sessionId,
    date: dateStr,
    type: sessionType,
    title: String(payload.title || (sessionType === 'BADMINTON' ? `Cầu lông ${dateStr}` : `Ăn nhậu ${dateStr}`)).trim(),
    total_amount: totalAmount,
    guest_fee: sessionType === 'BADMINTON' && billingMode !== 'AD_HOC' ? guestFee : 0,
    payer_id: resolvedPayerId,
    payer_name: membersMap.get(resolvedPayerId)?.name || '',
    per_person_amount: perPerson,
    attendee_count: attendeeCount,
    receipt_drive_id: String(payload.receiptDriveId || '').trim(),
    receipt_url: String(payload.receiptUrl || '').trim(),
    receipt_summary: String(payload.receiptSummary || '').trim(),
    note: String(payload.note || '').trim(),
    court_amount: sessionType === 'BADMINTON' ? Math.max(0, Math.round(Number(payload.courtAmount) || 0)) : 0,
    shuttle_qty: sessionType === 'BADMINTON' ? Math.max(0, Math.round(Number(payload.shuttleQty) || 0)) : 0,
    shuttle_amount: sessionType === 'BADMINTON' ? Math.max(0, Math.round(Number(payload.shuttleAmount) || 0)) : 0,
    other_amount: sessionType === 'BADMINTON' ? Math.max(0, Math.round(Number(payload.otherAmount) || 0)) : 0,
    cost_detail: createCostDetailPayload ? JSON.stringify(createCostDetailPayload) : '',
    venue_type: sessionType === 'DRINKING' ? payload.venueType || 'RESTAURANT' : '',
    plan_id: planId,
    billing_mode: billingMode,
    created_by: editorEmail,
    created_at: now,
    updated_at: now,
  };

  const upserts: Partial<Record<CollectionKey, MutationUpsertItem[]>> = {
    sessions: [{ id: session.session_id, data: session as unknown as Record<string, unknown> }],
  };
  if (guestRes.createdMembers.length > 0) {
    upserts.members = guestRes.createdMembers.map((m) => ({
      id: m.member_id,
      data: toPublicMemberRecord(m, false) as unknown as Record<string, unknown>,
    }));
    upserts.members_private = guestRes.createdMembers.map((m) => ({
      id: m.member_id,
      data: {
        member_id: m.member_id,
        phone: '',
        email: '',
        updated_at: now,
      },
    }));
  }
  if (attendanceRows.length > 0) {
    upserts.attendance = attendanceRows.map((a) => ({
      id: a.attendance_id,
      data: a as unknown as Record<string, unknown>,
    }));
  }
  if (itemsToSave.length > 0) {
    upserts.session_items = itemsToSave.map((it) => ({
      id: it.item_id,
      data: it as unknown as Record<string, unknown>,
    }));
  }
  if (planId) {
    const existingPlan = dataset.schedule.find((d) => d.plan_id === planId);
    if (existingPlan) {
      const updatedPlan: ScheduleDay & { month?: string } = {
        ...existingPlan,
        status: 'DONE',
        session_id: sessionId,
        planned_member_ids: attendeeIds.join(','),
        updated_at: now,
        month: existingPlan.date.slice(0, 7),
      };
      upserts.schedule = [{ id: planId, data: updatedPlan as unknown as Record<string, unknown> }];
    }
  }

  return {
    upserts,
    deletes: {},
    result: {
      session,
      createdMembers: guestRes.createdMembers,
      attendances: attendanceRows,
      items: itemsToSave,
    },
  };
}

export function planUpdateSession(
  dataset: ClubDataset,
  payload: UpdateSessionPayload
): BatchMutationPlan<{ session: Session }> {
  const sessionId = String(payload.sessionId || '').trim();
  if (!sessionId) throw new ApiClientError('BAD_REQUEST', 'Thiếu sessionId cần cập nhật.', 400);

  const oldSession = dataset.sessions.find((s) => s.session_id === sessionId);
  if (!oldSession) throw new ApiClientError('NOT_FOUND', `Không tìm thấy buổi ${sessionId}`, 404);

  const oldAttendances = dataset.attendance.filter((a) => a.session_id === sessionId);
  const oldItems = dataset.session_items.filter((it) => it.session_id === sessionId);
  const hasSettledAttendance = oldAttendances.some((a) => Boolean(a.settlement_id));

  const now = nowIsoVN();
  const settings = dataset.settings;
  const sessionTypeRaw = String(payload.type || oldSession.type).trim().toUpperCase();
  if (sessionTypeRaw !== 'BADMINTON' && sessionTypeRaw !== 'DRINKING') {
    throw new ApiClientError('BAD_REQUEST', 'type phải là BADMINTON hoặc DRINKING.', 400);
  }
  const sessionType = sessionTypeRaw as Session['type'];
  const dateStr = String(payload.date || oldSession.date).trim();
  const title = String(payload.title || oldSession.title).trim();
  const billingMode =
    sessionType === 'BADMINTON'
      ? (payload.billingMode || oldSession.billing_mode || 'MONTHLY') === 'AD_HOC'
        ? 'AD_HOC'
        : 'MONTHLY'
      : undefined;
  const guestFeeFallback = oldSession.guest_fee > 0 ? oldSession.guest_fee : settings.guest_fee;
  const guestFee = Math.max(0, Math.round(Number(payload.guestFee ?? guestFeeFallback) || 0));
  const treasurerId = settings.treasurer_member_id;
  const payerId = String(payload.payerId || oldSession.payer_id || treasurerId || '').trim();

  if (hasSettledAttendance) {
    const oldAttendeeIds = Array.from(new Set(oldAttendances.map((a) => a.member_id))).sort();
    const newAttendeeIds = Array.from(
      new Set((payload.attendeeIds || []).map((id) => String(id).trim()).filter(Boolean))
    ).sort();
    const sameAttendees =
      oldAttendeeIds.length === newAttendeeIds.length &&
      oldAttendeeIds.every((id, idx) => id === newAttendeeIds[idx]);
    const hasNewGuests = (payload.new_guests || []).length > 0;
    const nextTotalAmount =
      payload.totalAmount !== undefined
        ? Math.max(0, Math.round(Number(payload.totalAmount) || 0))
        : oldSession.total_amount;
    const sameBillingMode =
      sessionType !== 'BADMINTON' ||
      (billingMode || 'MONTHLY') === (oldSession.billing_mode || 'MONTHLY');
    const samePayer =
      sessionType === 'DRINKING' ||
      billingMode !== 'AD_HOC' ||
      payerId === (oldSession.payer_id || treasurerId || '');
    const sameGuestFee =
      sessionType !== 'BADMINTON' ||
      billingMode !== 'MONTHLY' ||
      guestFee === (oldSession.guest_fee > 0 ? oldSession.guest_fee : settings.guest_fee);

    let sameDrinkingItems = true;
    if (sessionType === 'DRINKING' && payload.items !== undefined) {
      const normOldItems = oldItems
        .filter((it) => it.amount > 0 && it.member_id)
        .map((it) => `${it.member_id}|${it.kind}|${Math.round(it.amount)}|${String(it.item_name || '').trim()}`)
        .sort();
      const normNewItems = (payload.items || [])
        .filter((it) => Number(it.amount) > 0 && it.member_id)
        .map((it) => `${String(it.member_id).trim()}|${it.kind === 'BILL' ? 'BILL' : 'ITEM'}|${Math.round(Number(it.amount) || 0)}|${String(it.item_name || '').trim()}`)
        .sort();
      sameDrinkingItems =
        normOldItems.length === normNewItems.length &&
        normOldItems.every((v, idx) => v === normNewItems[idx]);
    }

    const financialUnchanged =
      sessionType === oldSession.type &&
      dateStr === oldSession.date &&
      sameBillingMode &&
      nextTotalAmount === oldSession.total_amount &&
      sameGuestFee &&
      samePayer &&
      sameAttendees &&
      !hasNewGuests &&
      sameDrinkingItems;

    if (!financialUnchanged) {
      throw new ApiClientError(
        'BAD_REQUEST',
        'Buổi đã có khoản thanh toán đối soát, chỉ được sửa Tiêu đề, Ghi chú hoặc Ảnh hóa đơn (không sửa được số tiền / người tham gia).',
        400
      );
    }

    const metadataSession: Session = {
      ...oldSession,
      title,
      receipt_drive_id:
        payload.receiptDriveId !== undefined
          ? String(payload.receiptDriveId)
          : oldSession.receipt_drive_id,
      receipt_url:
        payload.receiptUrl !== undefined ? String(payload.receiptUrl) : oldSession.receipt_url,
      receipt_summary:
        payload.receiptSummary !== undefined
          ? String(payload.receiptSummary)
          : oldSession.receipt_summary,
      note: payload.note !== undefined ? String(payload.note) : oldSession.note,
      venue_type:
        sessionType === 'DRINKING'
          ? payload.venueType || oldSession.venue_type || 'RESTAURANT'
          : oldSession.venue_type,
      updated_at: now,
    };

    return {
      upserts: {
        sessions: [{ id: sessionId, data: metadataSession as unknown as Record<string, unknown> }],
      },
      deletes: {},
      result: { session: metadataSession },
    };
  }

  const guestRes = resolveQuickNewGuests(
    dataset.members,
    payload.new_guests || [],
    payload.paidImmediatelyMemberIds || [],
    now
  );
  const membersMap = buildMembersMap(guestRes.allMembers);
  const attendeeIds = Array.from(
    new Set([...(payload.attendeeIds || []), ...guestRes.newGuestMemberIds].map((id) => String(id).trim()).filter(Boolean))
  );

  let totalAmount = Math.max(0, Math.round(Number(payload.totalAmount ?? oldSession.total_amount) || 0));
  let resolvedDrinkPayerId = payerId;
  let perPerson = 0;
  let attendeeCount = attendeeIds.length;
  let attendanceRows: Attendance[] = [];
  let itemsToSave: SessionItem[] = [];
  const unit = settings.rounding_unit || 1000;

  let effectiveUpdatePayerId = payerId;
  const updCourtAmount =
    sessionType === 'BADMINTON'
      ? Math.max(0, Math.round(Number(payload.courtAmount ?? oldSession.court_amount) || 0))
      : 0;
  const updShuttleAmount =
    sessionType === 'BADMINTON'
      ? Math.max(0, Math.round(Number(payload.shuttleAmount ?? oldSession.shuttle_amount) || 0))
      : 0;
  const updOtherAmount =
    sessionType === 'BADMINTON'
      ? Math.max(0, Math.round(Number(payload.otherAmount ?? oldSession.other_amount) || 0))
      : 0;
  let updShuttleSource = payload.shuttleSource || payload.costDetail?.shuttleSource;
  if (!updShuttleSource && oldSession.cost_detail) {
    try {
      updShuttleSource = (JSON.parse(oldSession.cost_detail) as { shuttleSource?: 'CLUB_FUND' | 'PAYER' })
        ?.shuttleSource;
    } catch {
      // ignore
    }
  }
  const isPureClubShuttleUpdate =
    sessionType === 'BADMINTON' &&
    billingMode === 'AD_HOC' &&
    updShuttleSource === 'CLUB_FUND' &&
    updCourtAmount === 0 &&
    updOtherAmount === 0 &&
    updShuttleAmount > 0;

  if (sessionType === 'BADMINTON') {
    for (const mId of attendeeIds) {
      if (!membersMap.has(mId)) {
        throw new ApiClientError('NOT_FOUND', `Không tìm thấy thành viên ${mId}`, 404);
      }
    }
    if (billingMode === 'AD_HOC') {
      if (isPureClubShuttleUpdate) {
        effectiveUpdatePayerId = treasurerId || payerId;
      }
      perPerson = calculateAdhocPerPerson(totalAmount, attendeeIds.length, unit);
      attendanceRows = attendeeIds.map((mId, idx) => {
        const member = membersMap.get(mId)!;
        const isPaid =
          (!isPureClubShuttleUpdate && mId === effectiveUpdatePayerId) ||
          guestRes.paidImmediatelySet.has(mId) ||
          perPerson === 0;
        return {
          attendance_id: generateEntityId('ATT', `U_${idx}`),
          session_id: sessionId,
          session_date: dateStr,
          session_type: 'BADMINTON',
          member_id: mId,
          member_name: member.name,
          member_type_snapshot: member.type === 'GUEST' ? 'GUEST' : 'MAIN',
          fee_amount: perPerson,
          creditor_id: effectiveUpdatePayerId,
          contributed_amount: 0,
          net_amount: isPaid ? 0 : perPerson,
          is_paid: isPaid,
          paid_at: isPaid ? now : '',
          settlement_id: '',
          note: '',
        };
      });
    } else {
      attendanceRows = attendeeIds.map((mId, idx) => {
        const member = membersMap.get(mId)!;
        const mType = member.type === 'GUEST' ? 'GUEST' : 'MAIN';
        const fee = mType === 'GUEST' ? guestFee : 0;
        const isPaid = mType === 'MAIN' || guestRes.paidImmediatelySet.has(mId) || fee === 0;
        return {
          attendance_id: generateEntityId('ATT', `U_${idx}`),
          session_id: sessionId,
          session_date: dateStr,
          session_type: 'BADMINTON',
          member_id: mId,
          member_name: member.name,
          member_type_snapshot: mType,
          fee_amount: fee,
          creditor_id: treasurerId || payerId,
          contributed_amount: 0,
          net_amount: isPaid ? 0 : fee,
          is_paid: isPaid,
          paid_at: isPaid ? now : '',
          settlement_id: '',
          note: '',
        };
      });
    }
    attendeeCount = attendanceRows.length;
  } else {
    const split = buildDrinkingSplitRows({
      sessionId,
      dateStr,
      attendeeIds,
      rawItems: payload.items,
      payerId,
      totalAmountFallback: totalAmount,
      roundingUnit: unit,
      membersMap,
      now,
    });
    if (split.attendeeCount === 0) {
      throw new ApiClientError('BAD_REQUEST', 'Buổi Ăn nhậu phải có ít nhất 1 người tham gia.', 400);
    }
    totalAmount = split.totalAmount;
    perPerson = split.perPersonAmount;
    attendeeCount = split.attendeeCount;
    attendanceRows = split.attendanceRows;
    itemsToSave = split.itemsToSave;
    resolvedDrinkPayerId = split.primaryPayerId;
  }

  let nextPlanId =
    sessionType === 'BADMINTON' && billingMode !== 'AD_HOC'
      ? payload.planId !== undefined
        ? String(payload.planId || '').trim()
        : oldSession.plan_id
      : '';
  if (sessionType === 'BADMINTON' && billingMode !== 'AD_HOC' && !nextPlanId) {
    const matchedPlan = dataset.schedule.find(
      (d) => d.date === dateStr && d.status !== 'CANCELLED'
    );
    if (matchedPlan) nextPlanId = matchedPlan.plan_id;
  }

  const resolvedPayerId =
    sessionType === 'BADMINTON' && billingMode !== 'AD_HOC'
      ? treasurerId || payerId
      : sessionType === 'BADMINTON'
      ? effectiveUpdatePayerId
      : resolvedDrinkPayerId;
  const updatedSession: Session = {
    ...oldSession,
    date: dateStr,
    type: sessionType,
    title,
    total_amount: totalAmount,
    guest_fee: sessionType === 'BADMINTON' && billingMode !== 'AD_HOC' ? guestFee : 0,
    payer_id: resolvedPayerId,
    payer_name: membersMap.get(resolvedPayerId)?.name || '',
    per_person_amount: perPerson,
    attendee_count: attendeeCount,
    receipt_drive_id: payload.receiptDriveId !== undefined ? String(payload.receiptDriveId) : oldSession.receipt_drive_id,
    receipt_url: payload.receiptUrl !== undefined ? String(payload.receiptUrl) : oldSession.receipt_url,
    receipt_summary: payload.receiptSummary !== undefined ? String(payload.receiptSummary) : oldSession.receipt_summary,
    note: payload.note !== undefined ? String(payload.note) : oldSession.note,
    court_amount:
      sessionType === 'BADMINTON'
        ? Math.max(0, Math.round(Number(payload.courtAmount ?? oldSession.court_amount) || 0))
        : 0,
    shuttle_qty:
      sessionType === 'BADMINTON'
        ? Math.max(0, Math.round(Number(payload.shuttleQty ?? oldSession.shuttle_qty) || 0))
        : 0,
    shuttle_amount:
      sessionType === 'BADMINTON'
        ? Math.max(0, Math.round(Number(payload.shuttleAmount ?? oldSession.shuttle_amount) || 0))
        : 0,
    other_amount:
      sessionType === 'BADMINTON'
        ? Math.max(0, Math.round(Number(payload.otherAmount ?? oldSession.other_amount) || 0))
        : 0,
    cost_detail:
      sessionType === 'BADMINTON'
        ? payload.costDetail
          ? JSON.stringify({
              ...payload.costDetail,
              ...(payload.shuttleSource ? { shuttleSource: payload.shuttleSource } : {}),
            })
          : payload.shuttleSource
          ? (() => {
              try {
                const prevParsed = oldSession.cost_detail ? JSON.parse(oldSession.cost_detail) : {};
                return JSON.stringify({ ...prevParsed, shuttleSource: payload.shuttleSource });
              } catch {
                return oldSession.cost_detail;
              }
            })()
          : oldSession.cost_detail
        : '',
    venue_type: sessionType === 'DRINKING' ? payload.venueType || oldSession.venue_type || 'RESTAURANT' : '',
    billing_mode: billingMode,
    plan_id: nextPlanId,
    updated_at: now,
  };

  const upserts: Partial<Record<CollectionKey, MutationUpsertItem[]>> = {
    sessions: [{ id: sessionId, data: updatedSession as unknown as Record<string, unknown> }],
  };
  if (guestRes.createdMembers.length > 0) {
    upserts.members = guestRes.createdMembers.map((m) => ({
      id: m.member_id,
      data: toPublicMemberRecord(m, false) as unknown as Record<string, unknown>,
    }));
    upserts.members_private = guestRes.createdMembers.map((m) => ({
      id: m.member_id,
      data: {
        member_id: m.member_id,
        phone: '',
        email: '',
        updated_at: now,
      },
    }));
  }
  if (attendanceRows.length > 0) {
    upserts.attendance = attendanceRows.map((a) => ({
      id: a.attendance_id,
      data: a as unknown as Record<string, unknown>,
    }));
  }
  if (itemsToSave.length > 0) {
    upserts.session_items = itemsToSave.map((it) => ({
      id: it.item_id,
      data: it as unknown as Record<string, unknown>,
    }));
  }

  const scheduleUpdates: MutationUpsertItem[] = [];
  if (oldSession.plan_id && oldSession.plan_id !== nextPlanId) {
    const oldPlan = dataset.schedule.find((d) => d.plan_id === oldSession.plan_id);
    if (oldPlan && (!oldPlan.session_id || oldPlan.session_id === sessionId)) {
      const resetOldPlan: ScheduleDay & { month?: string } = {
        ...oldPlan,
        status: 'PLANNED',
        session_id: '',
        updated_at: now,
        month: oldPlan.date.slice(0, 7),
      };
      scheduleUpdates.push({
        id: oldPlan.plan_id,
        data: resetOldPlan as unknown as Record<string, unknown>,
      });
    }
  }
  if (nextPlanId) {
    const nextPlan = dataset.schedule.find((d) => d.plan_id === nextPlanId);
    if (nextPlan) {
      const doneNextPlan: ScheduleDay & { month?: string } = {
        ...nextPlan,
        status: 'DONE',
        session_id: sessionId,
        planned_member_ids: attendeeIds.join(','),
        updated_at: now,
        month: nextPlan.date.slice(0, 7),
      };
      scheduleUpdates.push({
        id: nextPlanId,
        data: doneNextPlan as unknown as Record<string, unknown>,
      });
    }
  }
  if (scheduleUpdates.length > 0) {
    upserts.schedule = scheduleUpdates;
  }

  return {
    upserts,
    deletes: {
      attendance: oldAttendances.map((a) => a.attendance_id),
      session_items: oldItems.map((it) => it.item_id),
    },
    result: { session: updatedSession },
  };
}

export function planDeleteSession(
  dataset: ClubDataset,
  sessionId: string
): BatchMutationPlan<{ deletedSessionId: string }> {
  const target = dataset.sessions.find((s) => s.session_id === sessionId);
  if (!target) throw new ApiClientError('NOT_FOUND', `Không tìm thấy buổi ${sessionId}`, 404);

  const sessAtts = dataset.attendance.filter((a) => a.session_id === sessionId);
  if (sessAtts.some((a) => Boolean(a.settlement_id))) {
    throw new ApiClientError(
      'BAD_REQUEST',
      'Không thể xóa buổi đã có khoản thanh toán được đối soát.',
      400
    );
  }
  const sessItems = dataset.session_items.filter((it) => it.session_id === sessionId);

  const upserts: Partial<Record<CollectionKey, MutationUpsertItem[]>> = {};
  if (target.plan_id) {
    const plan = dataset.schedule.find((d) => d.plan_id === target.plan_id);
    if (plan && (!plan.session_id || plan.session_id === sessionId)) {
      const resetPlan: ScheduleDay & { month?: string } = {
        ...plan,
        status: 'PLANNED',
        session_id: '',
        updated_at: nowIsoVN(),
        month: plan.date.slice(0, 7),
      };
      upserts.schedule = [{ id: plan.plan_id, data: resetPlan as unknown as Record<string, unknown> }];
    }
  }

  return {
    upserts,
    deletes: {
      sessions: [sessionId],
      attendance: sessAtts.map((a) => a.attendance_id),
      session_items: sessItems.map((it) => it.item_id),
    },
    result: { deletedSessionId: sessionId },
  };
}

const REC_LEDGER_PREFIX = 'REC:';

function encodeReconciledIds(ids: string[]): string {
  const clean = Array.from(new Set(ids.map((x) => x.trim()).filter(Boolean)));
  return clean.length > 0 ? `${REC_LEDGER_PREFIX}${clean.join(',')}` : '';
}

function parseReconciledIds(raw: string | undefined): string[] {
  const str = String(raw || '').trim();
  if (!str.startsWith(REC_LEDGER_PREFIX)) return [];
  return str
    .slice(REC_LEDGER_PREFIX.length)
    .split(',')
    .map((x) => x.trim())
    .filter(Boolean);
}

function applyDrinkingItemsPaymentToRows(
  rows: Attendance[],
  sessionId: string,
  sourceAttIds: Set<string>,
  toMemberId: string,
  settlementId: string,
  paidAt: string
): Attendance[] {
  let reduction = 0;
  const nextRows = rows.map((a) => {
    if (a.session_id === sessionId && sourceAttIds.has(a.attendance_id) && !a.is_paid) {
      const amt = Math.abs(Math.round(Number(a.net_amount) || Number(a.fee_amount) || 0));
      reduction += amt;
      return {
        ...a,
        net_amount: 0,
        is_paid: true,
        paid_at: paidAt,
        settlement_id: settlementId,
      };
    }
    return { ...a };
  });

  if (reduction <= 0) return nextRows;

  // Phân bổ giảm nợ cho chủ nợ trong buổi: ưu tiên toMemberId, sau đó chủ nợ âm nhiều nhất
  const creditorIndices = nextRows
    .map((a, idx) => ({ a, idx }))
    .filter(({ a }) => a.session_id === sessionId && !a.is_paid && a.net_amount < 0)
    .sort((x, y) => {
      const xPref = x.a.member_id === toMemberId ? 0 : 1;
      const yPref = y.a.member_id === toMemberId ? 0 : 1;
      if (xPref !== yPref) return xPref - yPref;
      return x.a.net_amount - y.a.net_amount;
    });

  let remaining = reduction;
  for (const { idx } of creditorIndices) {
    if (remaining <= 0) break;
    const creditor = nextRows[idx];
    const canAbsorb = Math.abs(creditor.net_amount);
    const apply = Math.min(remaining, canAbsorb);
    const nextNet = Math.round(creditor.net_amount + apply);
    const closed = nextNet >= 0;
    nextRows[idx] = {
      ...creditor,
      net_amount: closed ? 0 : nextNet,
      is_paid: closed,
      paid_at: closed ? paidAt : creditor.paid_at,
      settlement_id: closed ? settlementId : creditor.settlement_id,
    };
    remaining -= apply;
  }

  return nextRows;
}

export function planConfirmPayment(
  dataset: ClubDataset,
  payload: ConfirmPaymentPayload,
  editorEmail: string
): BatchMutationPlan<ConfirmPaymentResponse> {
  if (!payload.fromMemberId || !payload.toMemberId) {
    throw new ApiClientError('BAD_REQUEST', 'Thiếu fromMemberId hoặc toMemberId.', 400);
  }

  const now = nowIsoVN();
  const settlementId = generateEntityId('SET');
  const membersMap = buildMembersMap(dataset.members);
  const category = String(payload.category || 'DRINKING').trim().toUpperCase();
  const mode = String(
    payload.mode || (category === 'BADMINTON' ? 'ITEMS' : 'SIMPLIFIED_TRANSFER')
  )
    .trim()
    .toUpperCase();

  if (category === 'BADMINTON') {
    const setIds = new Set((payload.attendanceIds || []).map((id) => String(id).trim()).filter(Boolean));
    let paidSum = 0;
    const updatedAtts: Attendance[] = [];

    for (const a of dataset.attendance) {
      if (a.session_type === 'BADMINTON' && setIds.has(a.attendance_id) && !a.is_paid) {
        paidSum += Number(a.fee_amount) || 0;
        updatedAtts.push({
          ...a,
          net_amount: 0,
          is_paid: true,
          paid_at: now,
          settlement_id: settlementId,
        });
      }
    }

    if (updatedAtts.length === 0) {
      throw new ApiClientError(
        'CONFLICT_LOCK',
        'Các khoản này đã được thanh toán trước đó hoặc không có khoản nợ hợp lệ để gạch nợ.',
        409
      );
    }

    const updatedAttIds = updatedAtts.map((a) => a.attendance_id);

    const settlement: Settlement = {
      settlement_id: settlementId,
      from_member_id: payload.fromMemberId,
      from_name: membersMap.get(payload.fromMemberId)?.name || payload.fromMemberId,
      to_member_id: payload.toMemberId,
      to_name: membersMap.get(payload.toMemberId)?.name || payload.toMemberId,
      amount: paidSum || Math.round(Number(payload.amount) || 0),
      settled_at: now,
      method: payload.method || 'VIETQR',
      category: 'BADMINTON',
      source_attendance_ids: updatedAttIds.join(','),
      source_ledger_ids: '',
      is_reconciled: true,
      transfer_content: payload.transferContent || '',
      note: payload.note || '',
      confirmed_by: editorEmail,
    };

    const plan: BatchMutationPlan<ConfirmPaymentResponse> = {
      upserts: {
        attendance: updatedAtts.map((a) => ({
          id: a.attendance_id,
          data: a as unknown as Record<string, unknown>,
        })),
        settlements: [
          { id: settlement.settlement_id, data: settlement as unknown as Record<string, unknown> },
        ],
      },
      deletes: {},
      result: { settlement, updatedDebts: { treasurerMemberId: '', badminton: {} as SeparatedDebtsData['badminton'], drinking: {} as SeparatedDebtsData['drinking'] } },
    };
    const nextDataset = applyMutationPlanToDataset(dataset, plan);
    plan.result.updatedDebts = buildDebtsData(nextDataset);
    return plan;
  }

  // DRINKING
  if (mode === 'ITEMS') {
    const setIds = new Set((payload.attendanceIds || []).map((id) => String(id).trim()).filter(Boolean));
    let totalPaid = 0;
    const affectedSessionIds = new Set<string>();
    const paidDebtorIds: string[] = [];

    for (const a of dataset.attendance) {
      const rawNet = Math.round(Number(a.net_amount) || 0);
      const fallbackFee = rawNet === 0 ? Math.round(Number(a.fee_amount) || 0) : 0;
      const payableAmt = rawNet > 0 ? rawNet : fallbackFee;
      if (a.session_type === 'DRINKING' && setIds.has(a.attendance_id) && !a.is_paid && payableAmt > 0) {
        totalPaid += payableAmt;
        paidDebtorIds.push(a.attendance_id);
        if (a.session_id) affectedSessionIds.add(a.session_id);
      }
    }

    if (paidDebtorIds.length === 0) {
      throw new ApiClientError(
        'CONFLICT_LOCK',
        'Các khoản này đã được thanh toán trước đó hoặc không phải khoản nợ hợp lệ.',
        409
      );
    }

    const validDebtorSet = new Set(paidDebtorIds);
    const updatedAtts: Attendance[] = [];
    for (const sid of affectedSessionIds) {
      const sessRows = dataset.attendance.filter((a) => a.session_id === sid && a.session_type === 'DRINKING');
      const nextSessRows = applyDrinkingItemsPaymentToRows(
        sessRows,
        sid,
        validDebtorSet,
        payload.toMemberId,
        settlementId,
        now
      );
      const beforeById = new Map(sessRows.map((r) => [r.attendance_id, r]));
      for (const r of nextSessRows) {
        const prev = beforeById.get(r.attendance_id);
        if (
          !prev ||
          prev.net_amount !== r.net_amount ||
          prev.is_paid !== r.is_paid ||
          prev.settlement_id !== r.settlement_id
        ) {
          updatedAtts.push(r);
        }
      }
    }

    const settlement: Settlement = {
      settlement_id: settlementId,
      from_member_id: payload.fromMemberId,
      from_name: membersMap.get(payload.fromMemberId)?.name || payload.fromMemberId,
      to_member_id: payload.toMemberId,
      to_name: membersMap.get(payload.toMemberId)?.name || payload.toMemberId,
      amount: totalPaid || Math.round(Number(payload.amount) || 0),
      settled_at: now,
      method: payload.method || 'VIETQR',
      category: 'DRINKING',
      source_attendance_ids: paidDebtorIds.join(','),
      source_ledger_ids: '',
      is_reconciled: true,
      transfer_content: payload.transferContent || '',
      note: payload.note || '',
      confirmed_by: editorEmail,
    };

    const plan: BatchMutationPlan<ConfirmPaymentResponse> = {
      upserts: {
        attendance: updatedAtts.map((a) => ({
          id: a.attendance_id,
          data: a as unknown as Record<string, unknown>,
        })),
        settlements: [
          { id: settlement.settlement_id, data: settlement as unknown as Record<string, unknown> },
        ],
      },
      deletes: {},
      result: { settlement, updatedDebts: { treasurerMemberId: '', badminton: {} as SeparatedDebtsData['badminton'], drinking: {} as SeparatedDebtsData['drinking'] } },
    };
    const nextDataset = applyMutationPlanToDataset(dataset, plan);
    plan.result.updatedDebts = buildDebtsData(nextDataset);
    return plan;
  }

  // mode = SIMPLIFIED_TRANSFER
  const amount = Math.round(Number(payload.amount) || 0);
  if (amount <= 0) {
    throw new ApiClientError('BAD_REQUEST', 'Số tiền thanh toán phải lớn hơn 0.', 400);
  }

  const settlement: Settlement = {
    settlement_id: settlementId,
    from_member_id: payload.fromMemberId,
    from_name: membersMap.get(payload.fromMemberId)?.name || payload.fromMemberId,
    to_member_id: payload.toMemberId,
    to_name: membersMap.get(payload.toMemberId)?.name || payload.toMemberId,
    amount,
    settled_at: now,
    method: payload.method || 'VIETQR',
    category: 'DRINKING',
    source_attendance_ids: '',
    source_ledger_ids: '',
    is_reconciled: false,
    transfer_content: payload.transferContent || '',
    note: payload.note || '',
    confirmed_by: editorEmail,
  };

  const initialPlan: BatchMutationPlan<ConfirmPaymentResponse> = {
    upserts: {
      settlements: [
        { id: settlement.settlement_id, data: settlement as unknown as Record<string, unknown> },
      ],
    },
    deletes: {},
    result: { settlement, updatedDebts: { treasurerMemberId: '', badminton: {} as SeparatedDebtsData['badminton'], drinking: {} as SeparatedDebtsData['drinking'] } },
  };
  let nextDataset = applyMutationPlanToDataset(dataset, initialPlan);
  let debtsAfter = buildDebtsData(nextDataset);

  if (debtsAfter.drinking.simplifiedTransfers.length === 0) {
    const closedAtts: Attendance[] = nextDataset.attendance
      .filter((a) => a.session_type === 'DRINKING' && !a.is_paid)
      .map((a) => ({
        ...a,
        is_paid: true,
        paid_at: now,
        settlement_id: settlementId,
      }));
    const batchRaw = nextDataset.settlements.filter(
      (s) => (!s.category || String(s.category).trim().toUpperCase() === 'DRINKING') && !s.is_reconciled
    );
    const encodedBatch = encodeReconciledIds(batchRaw.map((s) => s.settlement_id));
    const reconciledSettlements: Settlement[] = batchRaw.map((s) => ({
      ...s,
      is_reconciled: true,
      source_ledger_ids:
        s.settlement_id === settlementId ? encodedBatch : s.source_ledger_ids,
    }));

    if (closedAtts.length > 0) {
      initialPlan.upserts.attendance = closedAtts.map((a) => ({
        id: a.attendance_id,
        data: a as unknown as Record<string, unknown>,
      }));
    }
    initialPlan.upserts.settlements = reconciledSettlements.map((s) => ({
      id: s.settlement_id,
      data: s as unknown as Record<string, unknown>,
    }));
    const updatedPrimary = reconciledSettlements.find((s) => s.settlement_id === settlementId);
    if (updatedPrimary) {
      initialPlan.result.settlement = updatedPrimary;
    }
    nextDataset = applyMutationPlanToDataset(dataset, initialPlan);
    debtsAfter = buildDebtsData(nextDataset);
  }

  initialPlan.result.updatedDebts = debtsAfter;
  return initialPlan;
}

export function planUndoSettlement(
  dataset: ClubDataset,
  settlementId: string
): BatchMutationPlan<{ undoneSettlementId: string; updatedDebts: SeparatedDebtsData }> {
  const st = dataset.settlements.find((s) => s.settlement_id === settlementId);
  if (!st) {
    throw new ApiClientError('NOT_FOUND', `Không tìm thấy giao dịch thanh toán ${settlementId}`, 404);
  }

  const rawLedgerRef = String(st.source_ledger_ids || '').trim();
  if (rawLedgerRef.startsWith('MDB:')) {
    const debtId = rawLedgerRef.slice(4).trim();
    const debt = (dataset.manual_debts || []).find((d) => d.debt_id === debtId);
    const upserts: Partial<Record<CollectionKey, MutationUpsertItem[]>> = {};
    const deletes: Partial<Record<CollectionKey, string[]>> = {
      settlements: [settlementId],
    };
    if (debt) {
      const revertedDebt: ManualDebt = {
        ...debt,
        is_paid: false,
        paid_at: '',
        settlement_id: '',
        fund_ledger_entry_id: '',
        updated_at: nowIsoVN(),
      };
      upserts.manual_debts = [
        { id: revertedDebt.debt_id, data: revertedDebt as unknown as Record<string, unknown> },
      ];
    }
    const ledgerIdToDel = debt?.fund_ledger_entry_id || `FLG_MDB_${debtId}`;
    if ((dataset.fund_ledger || []).some((e) => e.entry_id === ledgerIdToDel)) {
      deletes.fund_ledger = [ledgerIdToDel];
    }
    const manualPlan: BatchMutationPlan<{
      undoneSettlementId: string;
      updatedDebts: SeparatedDebtsData;
    }> = {
      upserts,
      deletes,
      result: {
        undoneSettlementId: settlementId,
        updatedDebts: {
          treasurerMemberId: '',
          badminton: {} as SeparatedDebtsData['badminton'],
          drinking: {} as SeparatedDebtsData['drinking'],
        },
      },
    };
    const nextDataset = applyMutationPlanToDataset(dataset, manualPlan);
    manualPlan.result.updatedDebts = buildDebtsData(nextDataset);
    return manualPlan;
  }

  const category = (st.category || 'DRINKING').toUpperCase();
  const sourceSet = new Set(
    String(st.source_attendance_ids || '')
      .split(',')
      .map((x) => x.trim())
      .filter(Boolean)
  );
  const updatedAttMap = new Map<string, Attendance>();
  const updatedSettlements: Settlement[] = [];

  if (category === 'BADMINTON') {
    for (const a of dataset.attendance) {
      if (a.settlement_id === settlementId || sourceSet.has(a.attendance_id)) {
        const fee = Math.round(Number(a.fee_amount) || 0);
        updatedAttMap.set(a.attendance_id, {
          ...a,
          is_paid: false,
          paid_at: '',
          settlement_id: '',
          net_amount: fee,
        });
      }
    }
  } else if (sourceSet.size === 0) {
    // DRINKING SIMPLIFIED_TRANSFER:
    // - Nếu chưa đối soát (!st.is_reconciled): chỉ cần xóa bản ghi settlement
    // - Nếu đã chốt đợt: mở lại attendance gắn với giao dịch chốt đợt & trả các giao dịch còn lại về is_reconciled=false
    if (st.is_reconciled) {
      const ownBatchIds = parseReconciledIds(st.source_ledger_ids);
      const closingSt =
        ownBatchIds.length > 0
          ? st
          : dataset.settlements.find((s) => parseReconciledIds(s.source_ledger_ids).includes(settlementId));

      if (closingSt) {
        const batchIds = parseReconciledIds(closingSt.source_ledger_ids);
        for (const a of dataset.attendance) {
          if (a.settlement_id === closingSt.settlement_id) {
            updatedAttMap.set(a.attendance_id, {
              ...a,
              is_paid: false,
              paid_at: '',
              settlement_id: '',
            });
          }
        }
        for (const bId of batchIds) {
          if (bId === settlementId) continue;
          const bSt = dataset.settlements.find((s) => s.settlement_id === bId);
          if (bSt) {
            updatedSettlements.push({
              ...bSt,
              is_reconciled: false,
              source_ledger_ids: bSt.settlement_id === closingSt.settlement_id ? '' : bSt.source_ledger_ids,
            });
          }
        }
      } else {
        // Fallback cho dữ liệu cũ chưa gắn REC:
        for (const a of dataset.attendance) {
          if (a.settlement_id === settlementId) {
            updatedAttMap.set(a.attendance_id, {
              ...a,
              is_paid: false,
              paid_at: '',
              settlement_id: '',
            });
          }
        }
      }
    }
  } else {
    // DRINKING ITEMS: tính lại gốc buổi bị ảnh hưởng rồi replay các settlement ITEMS còn lại
    const affectedSessionIds = new Set<string>();
    for (const a of dataset.attendance) {
      if (a.settlement_id === settlementId || sourceSet.has(a.attendance_id)) {
        if (a.session_id) affectedSessionIds.add(a.session_id);
      }
    }

    if (affectedSessionIds.size > 0) {
      const membersMap = buildMembersMap(dataset.members);
      const unit = dataset.settings.rounding_unit || 1000;
      const now = nowIsoVN();

      const remainingItemSettlements = dataset.settlements
        .filter(
          (s) =>
            s.settlement_id !== settlementId &&
            (!s.category || String(s.category).trim().toUpperCase() === 'DRINKING') &&
            String(s.source_attendance_ids || '').trim() !== ''
        )
        .sort((a, b) => (a.settled_at || '').localeCompare(b.settled_at || ''));

      for (const sId of affectedSessionIds) {
        const sess = dataset.sessions.find((s) => s.session_id === sId);
        if (!sess) continue;
        const sessAtts = dataset.attendance.filter((a) => a.session_id === sId);
        if (sessAtts.length === 0) continue;
        const sessItems = dataset.session_items.filter((it) => it.session_id === sId);

        const recomputed = buildDrinkingSplitRows({
          sessionId: sId,
          dateStr: sess.date,
          attendeeIds: sessAtts.map((a) => a.member_id),
          rawItems: sessItems.map((it) => ({
            member_id: it.member_id,
            kind: it.kind,
            item_name: it.item_name,
            amount: it.amount,
          })),
          payerId: sess.payer_id,
          totalAmountFallback: sess.total_amount,
          roundingUnit: unit,
          membersMap,
          now,
        });

        const netByMember = new Map(recomputed.attendanceRows.map((r) => [r.member_id, r]));
        let workingRows: Attendance[] = sessAtts.map((a) => {
          const rRow = netByMember.get(a.member_id);
          if (!rRow) return { ...a };
          const isZero = rRow.net_amount === 0;
          return {
            ...a,
            net_amount: rRow.net_amount,
            is_paid: isZero,
            paid_at: isZero ? a.paid_at || now : '',
            settlement_id: '',
          };
        });

        for (const remSt of remainingItemSettlements) {
          const remAttSet = new Set(
            String(remSt.source_attendance_ids || '')
              .split(',')
              .map((x) => x.trim())
              .filter(Boolean)
          );
          if (!workingRows.some((r) => remAttSet.has(r.attendance_id))) continue;
          workingRows = applyDrinkingItemsPaymentToRows(
            workingRows,
            sId,
            remAttSet,
            remSt.to_member_id,
            remSt.settlement_id,
            remSt.settled_at || now
          );
        }

        // Bảo toàn trạng thái nếu buổi đang nằm trong đợt chốt SIMPLIFIED_TRANSFER khác còn hiệu lực
        for (const r of workingRows) {
          const orig = sessAtts.find((o) => o.attendance_id === r.attendance_id);
          if (
            orig &&
            !r.is_paid &&
            orig.is_paid &&
            orig.settlement_id &&
            orig.settlement_id !== settlementId
          ) {
            const origSt = dataset.settlements.find((s) => s.settlement_id === orig.settlement_id);
            if (origSt && origSt.is_reconciled && !origSt.source_attendance_ids) {
              r.is_paid = true;
              r.paid_at = orig.paid_at;
              r.settlement_id = orig.settlement_id;
            }
          }
          updatedAttMap.set(r.attendance_id, r);
        }
      }
    }
  }

  const upserts: Partial<Record<CollectionKey, MutationUpsertItem[]>> = {};
  if (updatedAttMap.size > 0) {
    upserts.attendance = Array.from(updatedAttMap.values()).map((a) => ({
      id: a.attendance_id,
      data: a as unknown as Record<string, unknown>,
    }));
  }
  if (updatedSettlements.length > 0) {
    upserts.settlements = updatedSettlements.map((s) => ({
      id: s.settlement_id,
      data: s as unknown as Record<string, unknown>,
    }));
  }

  const plan: BatchMutationPlan<{ undoneSettlementId: string; updatedDebts: SeparatedDebtsData }> = {
    upserts,
    deletes: { settlements: [settlementId] },
    result: {
      undoneSettlementId: settlementId,
      updatedDebts: {
        treasurerMemberId: '',
        badminton: {} as SeparatedDebtsData['badminton'],
        drinking: {} as SeparatedDebtsData['drinking'],
      },
    },
  };

  const nextDataset = applyMutationPlanToDataset(dataset, plan);
  plan.result.updatedDebts = buildDebtsData(nextDataset);
  return plan;
}

export function planGenerateSchedule(
  dataset: ClubDataset,
  payload: GenerateSchedulePayload
): BatchMutationPlan<ScheduleData> {
  const monthStr = String(payload.month || getTodayDateStr().slice(0, 7)).trim();
  if (!/^\d{4}-\d{2}$/.test(monthStr)) {
    throw new ApiClientError('BAD_REQUEST', 'month phải đúng định dạng YYYY-MM.', 400);
  }

  const dates = generateMonthScheduleDates(monthStr, payload.weekdays, payload.fromDate);
  const existingDates = new Set(
    dataset.schedule.filter((d) => d.date.slice(0, 7) === monthStr).map((d) => d.date)
  );
  const fixedByDate = new Map<string, Session>();
  for (const s of dataset.sessions) {
    if (s.type === 'BADMINTON' && s.billing_mode !== 'AD_HOC' && s.date.slice(0, 7) === monthStr) {
      if (!fixedByDate.has(s.date)) fixedByDate.set(s.date, s);
    }
  }

  const now = nowIsoVN();
  const toCreate: Array<ScheduleDay & { month: string }> = [];
  for (const d of dates) {
    if (existingDates.has(d)) continue;
    const matched = fixedByDate.get(d);
    toCreate.push({
      plan_id: generateEntityId('PLN', d.slice(8, 10)),
      date: d,
      month: monthStr,
      start_time: payload.startTime || '20:00',
      end_time: payload.endTime || '21:30',
      courts: Math.max(1, Math.round(Number(payload.courts) || 2)),
      planned_member_ids: (payload.plannedMemberIds || []).join(','),
      status: matched ? 'DONE' : 'PLANNED',
      session_id: matched?.session_id || '',
      note: payload.note || '',
      created_at: now,
      updated_at: now,
    });
  }

  const plan: BatchMutationPlan<ScheduleData> = {
    upserts: toCreate.length > 0
      ? {
          schedule: toCreate.map((row) => ({
            id: row.plan_id,
            data: row as unknown as Record<string, unknown>,
          })),
        }
      : {},
    deletes: {},
    result: { month: monthStr, days: [] },
  };
  const nextDataset = applyMutationPlanToDataset(dataset, plan);
  plan.result = buildScheduleData(nextDataset, monthStr);
  return plan;
}

export function planUpdateScheduleDay(
  dataset: ClubDataset,
  payload: UpdateScheduleDayPayload
): BatchMutationPlan<{ schedule?: ScheduleData; deletedPlanId?: string }> {
  const now = nowIsoVN();
  if (payload.operation === 'DELETE') {
    if (!payload.planId) {
      throw new ApiClientError('BAD_REQUEST', 'Thiếu planId để xóa lịch.', 400);
    }
    return {
      upserts: {},
      deletes: { schedule: [payload.planId] },
      result: { deletedPlanId: payload.planId },
    };
  }

  const dateStr = String(payload.date || '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
    throw new ApiClientError('BAD_REQUEST', 'date phải đúng định dạng YYYY-MM-DD.', 400);
  }
  const monthStr = dateStr.slice(0, 7);
  const existing = payload.planId
    ? dataset.schedule.find((d) => d.plan_id === payload.planId)
    : undefined;

  const row: ScheduleDay & { month: string } = existing
    ? {
        ...existing,
        date: dateStr,
        month: monthStr,
        start_time: payload.startTime || existing.start_time,
        end_time: payload.endTime || existing.end_time,
        courts:
          payload.courts !== undefined
            ? Math.max(1, Math.round(Number(payload.courts) || 2))
            : existing.courts,
        planned_member_ids:
          payload.plannedMemberIds !== undefined
            ? payload.plannedMemberIds.join(',')
            : existing.planned_member_ids,
        status: payload.status || existing.status,
        note: payload.note !== undefined ? payload.note : existing.note,
        updated_at: now,
      }
    : {
        plan_id: payload.planId || generateEntityId('PLN'),
        date: dateStr,
        month: monthStr,
        start_time: payload.startTime || '20:00',
        end_time: payload.endTime || '21:30',
        courts: Math.max(1, Math.round(Number(payload.courts) || 2)),
        planned_member_ids: (payload.plannedMemberIds || []).join(','),
        status: payload.status || 'PLANNED',
        session_id: '',
        note: payload.note || '',
        created_at: now,
        updated_at: now,
      };

  const plan: BatchMutationPlan<{ schedule?: ScheduleData; deletedPlanId?: string }> = {
    upserts: {
      schedule: [{ id: row.plan_id, data: row as unknown as Record<string, unknown> }],
    },
    deletes: {},
    result: {},
  };
  const nextDataset = applyMutationPlanToDataset(dataset, plan);
  plan.result = { schedule: buildScheduleData(nextDataset, monthStr) };
  return plan;
}

export function planIssueMonthlyBill(
  dataset: ClubDataset,
  payload: IssueMonthlyBillPayload,
  editorEmail: string
): BatchMutationPlan<MonthlyBillData> {
  const targetMonth = String(payload.month || getTodayDateStr().slice(0, 7)).trim();
  if (!/^\d{4}-\d{2}$/.test(targetMonth)) {
    throw new ApiClientError('BAD_REQUEST', 'month phải đúng định dạng YYYY-MM.', 400);
  }

  const mainMembers = dataset.members.filter((m) => m.is_active && m.type === 'MAIN');
  const memberIds =
    payload.memberIds && payload.memberIds.length > 0
      ? Array.from(new Set(payload.memberIds.map((id) => String(id).trim()).filter(Boolean)))
      : mainMembers.map((m) => m.member_id);
  if (memberIds.length === 0) {
    throw new ApiClientError('BAD_REQUEST', 'Không có thành viên chính (MAIN) nào để chia tiền tháng.', 400);
  }

  const membersForCalc = [...dataset.members];
  const updatedMembers: Member[] = [];
  const now = nowIsoVN();
  if (payload.syncMemberTypes) {
    const selectedSet = new Set(memberIds);
    for (let i = 0; i < membersForCalc.length; i++) {
      const m = membersForCalc[i];
      if (!m.is_active) continue;
      const targetType: Member['type'] = selectedSet.has(m.member_id) ? 'MAIN' : 'GUEST';
      if (m.type !== targetType) {
        const updatedM: Member = { ...m, type: targetType, updated_at: now };
        membersForCalc[i] = updatedM;
        updatedMembers.push(updatedM);
      }
    }
  }

  const membersMap = buildMembersMap(membersForCalc);
  const current = buildMonthlyBillData(
    updatedMembers.length > 0 ? { ...dataset, members: membersForCalc } : dataset,
    targetMonth
  );
  const carryIn =
    payload.carryIn !== undefined ? Math.round(Number(payload.carryIn) || 0) : current.bill.carry_in;

  const appliedCredits = normalizeContributionsList(
    payload.appliedCredits ?? current.prevMonthContributions,
    membersMap,
    now
  );
  const courtFee = Math.max(0, Math.round(Number(payload.courtFee ?? 0) || 0));
  const shuttleTubeQty = Math.max(0, Number(payload.shuttleTubeQty) || 0);
  const shuttleTubePrice = Math.max(0, Math.round(Number(payload.shuttleTubePrice) || 0));
  const shuttleTubeAmount =
    payload.shuttleTubeAmount !== undefined
      ? Math.max(0, Math.round(Number(payload.shuttleTubeAmount) || 0))
      : Math.round(shuttleTubeQty * shuttleTubePrice);
  const prevOvertimeFee = Math.max(0, Math.round(Number(payload.prevOvertimeFee) || 0));
  const hasExplicitEstimate =
    payload.estimate !== undefined &&
    payload.estimate !== null &&
    String(payload.estimate).trim() !== '';

  const memberIdSet = new Set(memberIds);
  const newMemberIds = Array.from(
    new Set(
      (payload.newMemberIds || [])
        .map((id) => String(id).trim())
        .filter((id) => memberIdSet.has(id))
    )
  );

  const previewCalc = calculateDetailedMonthlyBill({
    courtFee,
    shuttleTubeQty,
    shuttleTubePrice,
    shuttleAmountOverride: payload.shuttleTubeAmount !== undefined,
    manualShuttleAmount: shuttleTubeAmount,
    prevOvertimeFee,
    venueTotalOverride: hasExplicitEstimate,
    manualVenueTotal: hasExplicitEstimate ? payload.estimate : undefined,
    carryIn,
    memberIds,
    newMemberIds,
    appliedCredits,
    roundingUnit: dataset.settings.rounding_unit,
    actualCost: current.bill.actual_cost,
    guestIncome: current.bill.guest_income,
  });

  const existingBill = dataset.monthly_bills.find((b) => b.month === targetMonth);
  let existingParsedDetail: MonthlyBillDetail = {};
  if (existingBill?.bill_detail) {
    try {
      const parsed = JSON.parse(existingBill.bill_detail);
      if (parsed && typeof parsed === 'object') existingParsedDetail = parsed as MonthlyBillDetail;
    } catch {
      existingParsedDetail = {};
    }
  }
  const hasExistingOverride =
    existingBill &&
    existingBill.actual_cost_override !== null &&
    existingBill.actual_cost_override !== undefined &&
    String(existingBill.actual_cost_override) !== '';
  const existingActualOverride = hasExistingOverride
    ? Number(existingBill.actual_cost_override)
    : null;
  const nextActualCost =
    existingActualOverride !== null
      ? existingActualOverride
      : previewCalc.venueTotal > 0
        ? previewCalc.venueTotal
        : (current.bill.logged_sessions_cost ?? 0);

  const detailed = calculateDetailedMonthlyBill({
    courtFee,
    shuttleTubeQty,
    shuttleTubePrice,
    shuttleAmountOverride: payload.shuttleTubeAmount !== undefined,
    manualShuttleAmount: shuttleTubeAmount,
    prevOvertimeFee,
    venueTotalOverride: hasExplicitEstimate,
    manualVenueTotal: hasExplicitEstimate ? payload.estimate : undefined,
    carryIn,
    memberIds,
    newMemberIds,
    appliedCredits,
    roundingUnit: dataset.settings.rounding_unit,
    actualCost: nextActualCost,
    guestIncome: current.bill.guest_income,
  });

  const existingDues = dataset.monthly_dues.filter((d) => d.month === targetMonth);
  const oldDueByMember = new Map(existingDues.map((d) => [d.member_id, d]));
  const oldPaidMap = new Map(
    existingDues.filter((d) => d.is_paid).map((d) => [d.member_id, d])
  );
  const todayDate = now.slice(0, 10);

  const nextDues: MonthlyDue[] = detailed.memberDues.map((line, i) => {
    const oldDue = oldDueByMember.get(line.memberId);
    const oldPaid = oldPaidMap.get(line.memberId);
    const oldPaidAmount = oldPaid ? Math.round(Number(oldPaid.amount) || 0) : 0;
    const isExactMatch = Boolean(oldPaid && (oldPaidAmount === line.netAmount || line.netAmount === 0));
    const isPaid = isExactMatch || line.netAmount === 0;
    let creditNote = line.creditNote;
    if (oldPaid && !isExactMatch) {
      const diff = line.netAmount - oldPaidAmount;
      const diffNote =
        diff > 0
          ? `Đã đóng trước ${oldPaidAmount.toLocaleString('vi-VN')}đ — thiếu thêm ${diff.toLocaleString('vi-VN')}đ`
          : `Đã đóng trước ${oldPaidAmount.toLocaleString('vi-VN')}đ — dư ${(-diff).toLocaleString('vi-VN')}đ cần hoàn`;
      creditNote = creditNote ? `${creditNote} • ${diffNote}` : diffNote;
    }
    return {
      due_id: generateEntityId('DUE', String(i)),
      month: targetMonth,
      member_id: line.memberId,
      member_name: membersMap.get(line.memberId)?.name || line.memberId,
      amount: line.netAmount,
      base_amount: line.baseAmount,
      credit_amount: line.creditAmount,
      credit_note: creditNote,
      is_new_member: line.isNewMember,
      issued_at: oldDue?.issued_at || todayDate,
      is_paid: isPaid,
      paid_at: isExactMatch ? oldPaid?.paid_at || now : line.netAmount === 0 ? now : '',
      confirmed_by: isExactMatch
        ? oldPaid?.confirmed_by || editorEmail
        : line.netAmount === 0
        ? editorEmail
        : '',
    };
  });

  const carryOverCredits: ShuttleContributionItem[] = detailed.carryOverCredits.map((c) => ({
    ...c,
    id: `CARRY_${targetMonth}_${c.member_id}`,
    member_name: membersMap.get(c.member_id)?.name || c.member_id,
    contribution_timing: 'PREV_MONTH',
    note: `Dư góp cầu T${targetMonth.slice(5, 7)} chuyển sang`,
    created_at: now,
  }));

  const refundCredits: ShuttleContributionItem[] = detailed.refundCredits.map((r) => ({
    ...r,
    member_name: membersMap.get(r.member_id)?.name || r.member_name || r.member_id,
    created_at: now,
  }));

  const preservedFundTransactions = Array.isArray(payload.billDetail?.fundTransactions)
    ? normalizeFundTransactionsList(payload.billDetail?.fundTransactions, targetMonth, now)
    : normalizeFundTransactionsList(existingParsedDetail.fundTransactions, targetMonth, now);

  const nextBillCarryOut =
    detailed.carryOut +
    (current.bill.club_fund_shuttle_income || 0) +
    (current.bill.fund_transactions_net || 0) -
    (current.bill.paid_from_fund_contribs_total || 0);

  const nextBill: MonthlyBill = {
    month: targetMonth,
    estimate: detailed.venueTotal,
    carry_in: detailed.carryIn,
    to_collect: detailed.toCollect,
    member_count: detailed.memberCount,
    per_member: detailed.perMember,
    billed_total: detailed.billedTotal,
    actual_cost: detailed.actualCost,
    actual_cost_override: existingBill ? existingBill.actual_cost_override : null,
    guest_income: detailed.guestIncome,
    carry_out: nextBillCarryOut,
    status: 'OPEN',
    created_by: existingBill?.created_by || editorEmail,
    closed_at: '',
    updated_at: now,
    court_fee: courtFee,
    shuttle_tube_qty: shuttleTubeQty,
    shuttle_tube_price: shuttleTubePrice,
    shuttle_tube_amount: shuttleTubeAmount,
    prev_overtime_fee: prevOvertimeFee,
    bill_detail: JSON.stringify({
      ...(existingParsedDetail.venuePaid !== undefined ? { venuePaid: existingParsedDetail.venuePaid } : {}),
      ...(existingParsedDetail.venuePaidAt ? { venuePaidAt: existingParsedDetail.venuePaidAt } : {}),
      ...(existingParsedDetail.venuePaidAmount !== undefined
        ? { venuePaidAmount: existingParsedDetail.venuePaidAmount }
        : {}),
      ...(existingParsedDetail.shuttleStockPurchased !== undefined
        ? { shuttleStockPurchased: existingParsedDetail.shuttleStockPurchased }
        : {}),
      ...(existingParsedDetail.shuttleStockPurchasedAt
        ? { shuttleStockPurchasedAt: existingParsedDetail.shuttleStockPurchasedAt }
        : {}),
      ...(existingParsedDetail.shuttleStockEntryId
        ? { shuttleStockEntryId: existingParsedDetail.shuttleStockEntryId }
        : {}),
      ...(existingParsedDetail.shuttleStockTubeQty !== undefined
        ? { shuttleStockTubeQty: existingParsedDetail.shuttleStockTubeQty }
        : {}),
      ...(existingParsedDetail.shuttleStockPerTube !== undefined
        ? { shuttleStockPerTube: existingParsedDetail.shuttleStockPerTube }
        : {}),
      ...(payload.billDetail || {}),
      appliedCredits,
      startOfMonthCreditsTotal: detailed.startOfMonthCreditsTotal,
      prevMonthCreditsTotal: detailed.prevMonthCreditsTotal,
      newMemberIds,
      perNewMember: detailed.perNewMember,
      perOldMember: detailed.perOldMember,
      fundTransactions: preservedFundTransactions,
      refundCredits,
      refundCreditsTotal: detailed.refundCreditsTotal,
    }),
    shuttle_contributions: existingBill?.shuttle_contributions || '[]',
    applied_credits_total: detailed.appliedCreditsTotal,
    refund_credits_total: detailed.refundCreditsTotal,
    carry_over_credits: JSON.stringify(carryOverCredits),
  };

  const scheduleUpserts: Array<{ id: string; data: Record<string, unknown> }> = [];
  const sc = payload.scheduleConfig;
  if (sc && Array.isArray(sc.weekdays) && sc.weekdays.length > 0) {
    const genDates = generateMonthScheduleDates(targetMonth, sc.weekdays, sc.fromDate);
    const existingDates = new Set(
      dataset.schedule.filter((d) => d.date.slice(0, 7) === targetMonth).map((d) => d.date)
    );
    const fixedByDate = new Map<string, Session>();
    for (const s of dataset.sessions) {
      if (s.type === 'BADMINTON' && s.billing_mode !== 'AD_HOC' && s.date.slice(0, 7) === targetMonth) {
        if (!fixedByDate.has(s.date)) fixedByDate.set(s.date, s);
      }
    }
    const courtsNum = Math.max(1, Math.round(Number(sc.courts) || dataset.settings.default_court_count || 2));
    const sTime = sc.startTime || '20:00';
    const eTime = sc.endTime || '21:30';
    const plannedCsv = memberIds.join(',');

    for (const d of genDates) {
      if (existingDates.has(d)) continue;
      const matched = fixedByDate.get(d);
      const newPlan: ScheduleDay & { month: string } = {
        plan_id: generateEntityId('PLN', d.slice(8, 10)),
        date: d,
        month: targetMonth,
        start_time: sTime,
        end_time: eTime,
        courts: courtsNum,
        planned_member_ids: plannedCsv,
        status: matched ? 'DONE' : 'PLANNED',
        session_id: matched?.session_id || '',
        note: '',
        created_at: now,
        updated_at: now,
      };
      scheduleUpserts.push({
        id: newPlan.plan_id,
        data: newPlan as unknown as Record<string, unknown>,
      });
    }

    for (const row of dataset.schedule) {
      if (row.date.slice(0, 7) === targetMonth && row.status === 'PLANNED') {
        const updatedPlan: ScheduleDay & { month: string } = {
          ...row,
          month: targetMonth,
          planned_member_ids: plannedCsv,
          updated_at: now,
        };
        scheduleUpserts.push({
          id: updatedPlan.plan_id,
          data: updatedPlan as unknown as Record<string, unknown>,
        });
      }
    }
  }

  const upserts: Partial<Record<CollectionKey, MutationUpsertItem[]>> = {
    monthly_bills: [{ id: targetMonth, data: nextBill as unknown as Record<string, unknown> }],
    monthly_dues: nextDues.map((d) => ({
      id: d.due_id,
      data: d as unknown as Record<string, unknown>,
    })),
  };
  if (updatedMembers.length > 0) {
    upserts.members = updatedMembers.map((m) => ({
      id: m.member_id,
      data: toPublicMemberRecord(m) as unknown as Record<string, unknown>,
    }));
  }
  if (scheduleUpserts.length > 0) {
    upserts.schedule = scheduleUpserts;
  }

  const plan: BatchMutationPlan<MonthlyBillData> = {
    upserts,
    deletes: {
      monthly_dues: existingDues.map((d) => d.due_id),
    },
    result: current,
  };
  const nextDataset = applyMutationPlanToDataset(dataset, plan);
  plan.result = buildMonthlyBillData(nextDataset, targetMonth);
  return plan;
}

export function planSaveMonthlyContributions(
  dataset: ClubDataset,
  payload: SaveMonthlyContributionsPayload,
  editorEmail: string
): BatchMutationPlan<MonthlyBillData> {
  const targetMonth = String(payload.month || getTodayDateStr().slice(0, 7)).trim();
  if (!/^\d{4}-\d{2}$/.test(targetMonth)) {
    throw new ApiClientError('BAD_REQUEST', 'month phải đúng định dạng YYYY-MM.', 400);
  }
  const now = nowIsoVN();
  const membersMap = buildMembersMap(dataset.members);
  const normalized = normalizeContributionsList(payload.contributions || [], membersMap, now);
  const serialized = JSON.stringify(normalized);

  const existing = dataset.monthly_bills.find((b) => b.month === targetMonth);
  const current = buildMonthlyBillData(dataset, targetMonth);
  const nextBill: MonthlyBill = stripTransientMonthlyBillFields(
    existing
      ? {
          ...existing,
          shuttle_contributions: serialized,
          updated_at: now,
        }
      : {
          ...current.bill,
          created_by: editorEmail,
          updated_at: now,
          shuttle_contributions: serialized,
        }
  );

  const plan: BatchMutationPlan<MonthlyBillData> = {
    upserts: {
      monthly_bills: [{ id: targetMonth, data: nextBill as unknown as Record<string, unknown> }],
    },
    deletes: {},
    result: current,
  };
  const nextDataset = applyMutationPlanToDataset(dataset, plan);
  plan.result = buildMonthlyBillData(nextDataset, targetMonth);
  return plan;
}

export function planSaveMonthlyFundTransactions(
  dataset: ClubDataset,
  payload: SaveMonthlyFundTransactionsPayload,
  editorEmail: string
): BatchMutationPlan<MonthlyBillData> {
  const targetMonth = String(payload.month || getTodayDateStr().slice(0, 7)).trim();
  if (!/^\d{4}-\d{2}$/.test(targetMonth)) {
    throw new ApiClientError('BAD_REQUEST', 'month phải đúng định dạng YYYY-MM.', 400);
  }
  const now = nowIsoVN();
  const normalized = normalizeFundTransactionsList(payload.transactions || [], targetMonth, now);

  const existingManualEntries = (dataset.fund_ledger || []).filter(
    (e) =>
      e.month === targetMonth &&
      e.entry_type !== 'TRANSFER_IN' &&
      e.entry_type !== 'TRANSFER_OUT'
  );
  const existingCreatedAtById = new Map(
    existingManualEntries.map((e) => [e.entry_id, e.created_at])
  );
  const existingCreatedByById = new Map(
    existingManualEntries.map((e) => [e.entry_id, e.created_by])
  );

  const nextEntries: FundLedgerEntry[] = normalized
    .filter((tx) => tx.entry_type !== 'TRANSFER_IN' && tx.entry_type !== 'TRANSFER_OUT')
    .map((tx) => {
      const entryType = normalizeFundLedgerEntryType(tx.entry_type, tx.type);
      const signedOrAbs =
        entryType === 'ADJUSTMENT'
          ? tx.type === 'EXPENSE'
            ? -Math.abs(tx.amount)
            : Math.abs(tx.amount)
          : Math.abs(tx.amount);
      const qtyDelta = Math.round(Number(tx.shuttle_qty_delta) || 0);
      const unitPrice = Math.max(0, Math.round(Number(tx.shuttle_unit_price) || 0));
      return {
        entry_id: tx.id,
        date: tx.date,
        month: targetMonth,
        fund_id: normalizeFundId(tx.fund_id),
        entry_type: entryType,
        category: tx.category,
        amount: signedOrAbs,
        transfer_group_id: tx.transfer_group_id || '',
        ref_month: tx.ref_month || '',
        ...(qtyDelta !== 0 ? { shuttle_qty_delta: qtyDelta } : {}),
        ...(unitPrice > 0 ? { shuttle_unit_price: unitPrice } : {}),
        ...(tx.member_id ? { member_id: tx.member_id } : {}),
        note: tx.note || '',
        created_by: existingCreatedByById.get(tx.id) || editorEmail,
        created_at: existingCreatedAtById.get(tx.id) || tx.created_at || now,
        updated_at: now,
      };
    });

  const nextIdSet = new Set(nextEntries.map((e) => e.entry_id));
  const deleteIds = existingManualEntries
    .map((e) => e.entry_id)
    .filter((id) => !nextIdSet.has(id));

  const existing = dataset.monthly_bills.find((b) => b.month === targetMonth);
  const current = buildMonthlyBillData(dataset, targetMonth);
  let parsedDetail: MonthlyBillDetail = {};
  const rawDetail = existing?.bill_detail || current.bill.bill_detail;
  if (rawDetail) {
    try {
      const parsed = JSON.parse(rawDetail);
      if (parsed && typeof parsed === 'object') parsedDetail = parsed as MonthlyBillDetail;
    } catch {
      parsedDetail = {};
    }
  }

  const upserts: Partial<Record<CollectionKey, MutationUpsertItem[]>> = {};
  if (nextEntries.length > 0) {
    upserts.fund_ledger = nextEntries.map((e) => ({
      id: e.entry_id,
      data: e as unknown as Record<string, unknown>,
    }));
  }

  // Nếu bill cũ đang nhúng fundTransactions trong bill_detail -> dọn về [] để tránh đếm trùng sau khi chuyển sang fund_ledger
  const hasLegacyInBill =
    Array.isArray(parsedDetail.fundTransactions) && parsedDetail.fundTransactions.length > 0;
  if (hasLegacyInBill && existing) {
    const nextDetailStr = JSON.stringify({
      ...parsedDetail,
      fundTransactions: [],
    });
    const nextBill: MonthlyBill = stripTransientMonthlyBillFields({
      ...existing,
      bill_detail: nextDetailStr,
      updated_at: now,
    });
    upserts.monthly_bills = [
      { id: targetMonth, data: nextBill as unknown as Record<string, unknown> },
    ];
  }

  const plan: BatchMutationPlan<MonthlyBillData> = {
    upserts,
    deletes: deleteIds.length > 0 ? { fund_ledger: deleteIds } : {},
    result: current,
  };
  const nextDataset = applyMutationPlanToDataset(dataset, plan);
  plan.result = buildMonthlyBillData(nextDataset, targetMonth);
  return plan;
}

export function planTransferBetweenFunds(
  dataset: ClubDataset,
  payload: TransferFundsPayload,
  editorEmail: string
): BatchMutationPlan<MonthlyBillData> {
  const fromFundId = normalizeFundId(payload.fromFundId);
  const toFundId = normalizeFundId(payload.toFundId);
  if (fromFundId === toFundId) {
    throw new ApiClientError('BAD_REQUEST', 'Quỹ nguồn và quỹ đích phải khác nhau.', 400);
  }
  const amount = Math.max(0, Math.round(Number(payload.amount) || 0));
  if (amount <= 0) {
    throw new ApiClientError('BAD_REQUEST', 'Số tiền kết chuyển phải lớn hơn 0.', 400);
  }
  const dateRaw = String(payload.date || getTodayDateStr()).trim();
  const date = /^\d{4}-\d{2}-\d{2}$/.test(dateRaw) ? dateRaw : getTodayDateStr();
  const targetMonth =
    payload.month && /^\d{4}-\d{2}$/.test(payload.month.trim())
      ? payload.month.trim()
      : date.slice(0, 7);
  const now = nowIsoVN();
  const groupId = generateEntityId('XFR');
  const FUND_NAMES: Record<FundAccountId, string> = {
    OPERATING_FUND: 'Quỹ Sân tháng',
    RESERVE_FUND: 'Quỹ Dự phòng CLB',
    DEPOSIT_FUND: 'Quỹ Cọc & Ký quỹ',
    SHUTTLE_INVENTORY: 'Kho Cầu CLB',
    DRINKING_EVENT_FUND: 'Quỹ Liên hoan / Nhậu',
  };
  const note =
    String(payload.note || '').trim() ||
    `Kết chuyển ${FUND_NAMES[fromFundId]} → ${FUND_NAMES[toFundId]}`;

  const outEntry: FundLedgerEntry = {
    entry_id: generateEntityId('FLG', 'OUT'),
    date,
    month: targetMonth,
    fund_id: fromFundId,
    entry_type: 'TRANSFER_OUT',
    category: 'OTHER',
    amount,
    transfer_group_id: groupId,
    ref_month: '',
    note,
    created_by: editorEmail,
    created_at: now,
    updated_at: now,
  };
  const inEntry: FundLedgerEntry = {
    entry_id: generateEntityId('FLG', 'IN'),
    date,
    month: targetMonth,
    fund_id: toFundId,
    entry_type: 'TRANSFER_IN',
    category: 'OTHER',
    amount,
    transfer_group_id: groupId,
    ref_month: '',
    note,
    created_by: editorEmail,
    created_at: now,
    updated_at: now,
  };

  const plan: BatchMutationPlan<MonthlyBillData> = {
    upserts: {
      fund_ledger: [
        { id: outEntry.entry_id, data: outEntry as unknown as Record<string, unknown> },
        { id: inEntry.entry_id, data: inEntry as unknown as Record<string, unknown> },
      ],
    },
    deletes: {},
    result: buildMonthlyBillData(dataset, targetMonth),
  };
  const nextDataset = applyMutationPlanToDataset(dataset, plan);
  plan.result = buildMonthlyBillData(nextDataset, targetMonth);
  return plan;
}

export function planDeleteFundLedgerEntry(
  dataset: ClubDataset,
  entryId: string,
  monthHint?: string
): BatchMutationPlan<MonthlyBillData> {
  const cleanId = String(entryId || '').trim();
  if (!cleanId) {
    throw new ApiClientError('BAD_REQUEST', 'Thiếu entryId cần xóa.', 400);
  }
  const allLedger = dataset.fund_ledger || [];
  const target = allLedger.find((e) => e.entry_id === cleanId);
  if (!target) {
    throw new ApiClientError('NOT_FOUND', `Không tìm thấy bút toán quỹ ${cleanId}`, 404);
  }
  const targetMonth =
    monthHint && /^\d{4}-\d{2}$/.test(monthHint.trim())
      ? monthHint.trim()
      : target.month || getTodayDateStr().slice(0, 7);

  const deleteIds = target.transfer_group_id
    ? allLedger
        .filter((e) => e.transfer_group_id === target.transfer_group_id)
        .map((e) => e.entry_id)
    : [target.entry_id];

  const plan: BatchMutationPlan<MonthlyBillData> = {
    upserts: {},
    deletes: { fund_ledger: deleteIds },
    result: buildMonthlyBillData(dataset, targetMonth),
  };
  const nextDataset = applyMutationPlanToDataset(dataset, plan);
  plan.result = buildMonthlyBillData(nextDataset, targetMonth);
  return plan;
}

export function planMarkDuePaid(
  dataset: ClubDataset,
  payload: MarkDuePaidPayload,
  editorEmail: string
): BatchMutationPlan<{ monthlyBill: MonthlyBillData; debts: SeparatedDebtsData }> {
  const due = dataset.monthly_dues.find((d) => d.due_id === payload.dueId);
  if (!due) {
    throw new ApiClientError('NOT_FOUND', `Không tìm thấy khoản thu ${payload.dueId}`, 404);
  }
  const nextPaid = payload.isPaid ?? true;
  const now = nowIsoVN();
  const updatedDue: MonthlyDue = {
    ...due,
    is_paid: nextPaid,
    paid_at: nextPaid ? now : '',
    confirmed_by: nextPaid ? editorEmail : '',
  };

  const plan: BatchMutationPlan<{ monthlyBill: MonthlyBillData; debts: SeparatedDebtsData }> = {
    upserts: {
      monthly_dues: [{ id: updatedDue.due_id, data: updatedDue as unknown as Record<string, unknown> }],
    },
    deletes: {},
    result: {
      monthlyBill: {} as MonthlyBillData,
      debts: {} as SeparatedDebtsData,
    },
  };
  const nextDataset = applyMutationPlanToDataset(dataset, plan);
  plan.result = {
    monthlyBill: buildMonthlyBillData(nextDataset, due.month),
    debts: buildDebtsData(nextDataset),
  };
  return plan;
}

export function planCloseMonth(
  dataset: ClubDataset,
  payload: CloseMonthPayload,
  editorEmail: string
): BatchMutationPlan<MonthlyBillData> {
  const targetMonth = String(payload.month || getTodayDateStr().slice(0, 7)).trim();
  const current = buildMonthlyBillData(dataset, targetMonth);
  const existing = dataset.monthly_bills.find((b) => b.month === targetMonth);

  let parsedDetail: MonthlyBillDetail = {};
  const rawDetail = existing?.bill_detail || current.bill.bill_detail;
  if (rawDetail) {
    try {
      const parsed = JSON.parse(rawDetail);
      if (parsed && typeof parsed === 'object') {
        parsedDetail = parsed as MonthlyBillDetail;
      }
    } catch {
      parsedDetail = {};
    }
  }

  const hasCarryOutOverride =
    payload.carryOutOverride !== undefined &&
    payload.carryOutOverride !== null &&
    String(payload.carryOutOverride).trim() !== '' &&
    Number.isFinite(Number(payload.carryOutOverride));
  const hasActualOverride =
    payload.actualCostOverride !== undefined &&
    payload.actualCostOverride !== null &&
    String(payload.actualCostOverride).trim() !== '';
  const actualCostOverride = hasActualOverride
    ? Math.max(0, Math.round(Number(payload.actualCostOverride) || 0))
    : null;

  let actualCost = current.bill.actual_cost;
  let carryOut: number;
  let nextActualCostOverride = existing?.actual_cost_override ?? current.bill.actual_cost_override ?? null;

  const hasTransferToReserve =
    payload.transferToReserve !== undefined &&
    payload.transferToReserve !== null &&
    Number.isFinite(Number(payload.transferToReserve));
  const now = nowIsoVN();
  const upserts: Partial<Record<CollectionKey, MutationUpsertItem[]>> = {};
  const deletes: Partial<Record<CollectionKey, string[]>> = {};

  let nextOperatingFundNet = current.bill.fund_transactions_net || 0;
  if (hasTransferToReserve) {
    const transferAmt = Math.round(Number(payload.transferToReserve));
    const existingCloseEntries = (dataset.fund_ledger || []).filter(
      (e) => e.ref_month === targetMonth && e.category === 'MONTH_CLOSE_TRANSFER'
    );
    const oldOpTransferNet = existingCloseEntries
      .filter((e) => e.fund_id === 'OPERATING_FUND')
      .reduce((s, e) => s + getFundEntrySignedAmount(e), 0);
    const operatingNetBase = nextOperatingFundNet - oldOpTransferNet;

    const newEntries: FundLedgerEntry[] = [];
    if (transferAmt !== 0) {
      const groupId = `XFR_CLOSE_${targetMonth}`;
      const closeDate = lastDayOfMonthStr(targetMonth);
      const monthLabelShort = `T${targetMonth.slice(5, 7)}/${targetMonth.slice(0, 4)}`;
      const note =
        transferAmt > 0
          ? `Kết chuyển dư sân ${monthLabelShort} sang Quỹ Dự phòng CLB`
          : `Rút Quỹ Dự phòng CLB bù thiếu sân ${monthLabelShort}`;
      newEntries.push(
        {
          entry_id: `FLG_CLOSE_OUT_${targetMonth}`,
          date: closeDate,
          month: targetMonth,
          fund_id: transferAmt > 0 ? 'OPERATING_FUND' : 'RESERVE_FUND',
          entry_type: 'TRANSFER_OUT',
          category: 'MONTH_CLOSE_TRANSFER',
          amount: Math.abs(transferAmt),
          transfer_group_id: groupId,
          ref_month: targetMonth,
          note,
          created_by: editorEmail,
          created_at: now,
          updated_at: now,
        },
        {
          entry_id: `FLG_CLOSE_IN_${targetMonth}`,
          date: closeDate,
          month: targetMonth,
          fund_id: transferAmt > 0 ? 'RESERVE_FUND' : 'OPERATING_FUND',
          entry_type: 'TRANSFER_IN',
          category: 'MONTH_CLOSE_TRANSFER',
          amount: Math.abs(transferAmt),
          transfer_group_id: groupId,
          ref_month: targetMonth,
          note,
          created_by: editorEmail,
          created_at: now,
          updated_at: now,
        }
      );
      upserts.fund_ledger = newEntries.map((e) => ({
        id: e.entry_id,
        data: e as unknown as Record<string, unknown>,
      }));
    }

    const newIds = new Set(newEntries.map((e) => e.entry_id));
    const delIds = existingCloseEntries
      .map((e) => e.entry_id)
      .filter((id) => !newIds.has(id));
    if (delIds.length > 0) {
      deletes.fund_ledger = delIds;
    }

    nextOperatingFundNet = operatingNetBase - transferAmt;
  }

  if (hasCarryOutOverride) {
    carryOut = Math.round(Number(payload.carryOutOverride));
    parsedDetail = { ...parsedDetail, carryOutOverride: carryOut };
  } else {
    actualCost = actualCostOverride !== null ? actualCostOverride : current.bill.actual_cost;
    carryOut =
      current.bill.carry_in +
      current.bill.billed_total +
      current.bill.guest_income +
      (current.bill.club_fund_shuttle_income || 0) +
      nextOperatingFundNet -
      actualCost -
      (current.bill.refund_credits_total || 0) -
      (current.bill.paid_from_fund_contribs_total || 0);
    nextActualCostOverride = actualCostOverride;
    if ('carryOutOverride' in parsedDetail) {
      const { carryOutOverride: _removed, ...rest } = parsedDetail;
      parsedDetail = rest;
    }
  }

  const nextBillDetailStr = Object.keys(parsedDetail).length > 0 ? JSON.stringify(parsedDetail) : '';

  const closedBill: MonthlyBill = stripTransientMonthlyBillFields({
    ...(existing || current.bill),
    actual_cost: actualCost,
    actual_cost_override: nextActualCostOverride,
    guest_income: current.bill.guest_income,
    carry_out: carryOut,
    bill_detail: nextBillDetailStr,
    status: 'CLOSED',
    created_by: existing?.created_by || current.bill.created_by || editorEmail,
    closed_at: now,
    updated_at: now,
  });

  upserts.monthly_bills = [
    { id: targetMonth, data: closedBill as unknown as Record<string, unknown> },
  ];

  const plan: BatchMutationPlan<MonthlyBillData> = {
    upserts,
    deletes,
    result: current,
  };
  const nextDataset = applyMutationPlanToDataset(dataset, plan);
  plan.result = buildMonthlyBillData(nextDataset, targetMonth);
  return plan;
}

export function planUpdateMonthlyBillChecklist(
  dataset: ClubDataset,
  payload: UpdateMonthlyBillChecklistPayload,
  editorEmail: string
): BatchMutationPlan<MonthlyBillData> {
  const targetMonth = String(payload.month || getTodayDateStr().slice(0, 7)).trim();
  if (!/^\d{4}-\d{2}$/.test(targetMonth)) {
    throw new ApiClientError('BAD_REQUEST', 'month phải đúng định dạng YYYY-MM.', 400);
  }
  const now = nowIsoVN();
  const current = buildMonthlyBillData(dataset, targetMonth);
  const existing = dataset.monthly_bills.find((b) => b.month === targetMonth);

  let nextDetail: MonthlyBillDetail = {};
  const rawDetail = existing?.bill_detail || current.bill.bill_detail;
  if (rawDetail) {
    try {
      const parsed = JSON.parse(rawDetail);
      if (parsed && typeof parsed === 'object') nextDetail = { ...(parsed as MonthlyBillDetail) };
    } catch {
      nextDetail = {};
    }
  }

  const upserts: Partial<Record<CollectionKey, MutationUpsertItem[]>> = {};
  const deletes: Partial<Record<CollectionKey, string[]>> = {};

  if (payload.venuePaid !== undefined) {
    const nextPaid = Boolean(payload.venuePaid);
    nextDetail.venuePaid = nextPaid;
    nextDetail.venuePaidAt = nextPaid ? now : '';
    const defaultVenueAmt = Math.max(
      0,
      Math.round(
        (existing?.actual_cost ?? current.bill.actual_cost) -
          (existing?.shuttle_tube_amount ?? current.bill.shuttle_tube_amount ?? 0)
      )
    );
    if (payload.venuePaidAmount !== undefined) {
      nextDetail.venuePaidAmount = Math.max(0, Math.round(Number(payload.venuePaidAmount) || 0));
    } else if (nextPaid && nextDetail.venuePaidAmount === undefined) {
      nextDetail.venuePaidAmount = defaultVenueAmt;
    }
  }

  if (payload.shuttleStockPurchased !== undefined) {
    const nextPurchased = Boolean(payload.shuttleStockPurchased);
    const prevEntryId = String(nextDetail.shuttleStockEntryId || '').trim();
    const entryId = prevEntryId || `FLG_MSTOCK_${targetMonth}`;
    const existingLedger = (dataset.fund_ledger || []).find((e) => e.entry_id === entryId);

    if (nextPurchased) {
      const perTube =
        (payload.shuttlesPerTube ?? dataset.settings.shuttles_per_tube ?? 12) === 10 ? 10 : 12;
      const tubes = Math.max(
        0,
        Number(
          payload.shuttleTubeQty ??
            existing?.shuttle_tube_qty ??
            current.bill.shuttle_tube_qty ??
            4
        ) || 0
      );
      const qtyDelta = Math.round(tubes * perTube);
      const fallbackTubePrice =
        (existing?.shuttle_tube_price ?? current.bill.shuttle_tube_price ?? 0) ||
        Math.round((dataset.settings.shuttle_price || 0) * perTube);
      const defaultAmount =
        (existing?.shuttle_tube_amount ?? current.bill.shuttle_tube_amount ?? 0) ||
        Math.round(tubes * fallbackTubePrice);
      const amount = Math.max(
        0,
        Math.round(Number(payload.shuttleStockAmount ?? defaultAmount) || 0)
      );
      const today = getTodayDateStr();
      const dateRaw = String(payload.date || '').trim();
      const entryDate = /^\d{4}-\d{2}-\d{2}$/.test(dateRaw)
        ? dateRaw
        : today.startsWith(targetMonth)
        ? today
        : `${targetMonth}-01`;

      const stockEntry: FundLedgerEntry = {
        entry_id: entryId,
        date: entryDate,
        month: targetMonth,
        fund_id: 'SHUTTLE_INVENTORY',
        entry_type: 'EXPENSE',
        category: 'SHUTTLE_PURCHASE',
        amount,
        transfer_group_id: '',
        ref_month: targetMonth,
        ...(qtyDelta !== 0 ? { shuttle_qty_delta: qtyDelta } : {}),
        note:
          String(payload.note || '').trim() ||
          `Mua ${tubes} ống cầu đầu tháng ${targetMonth.slice(5, 7)}/${targetMonth.slice(0, 4)} (${qtyDelta} cái)`,
        created_by: existingLedger?.created_by || editorEmail,
        created_at: existingLedger?.created_at || now,
        updated_at: now,
      };
      upserts.fund_ledger = [
        { id: stockEntry.entry_id, data: stockEntry as unknown as Record<string, unknown> },
      ];
      nextDetail.shuttleStockPurchased = true;
      nextDetail.shuttleStockPurchasedAt = now;
      nextDetail.shuttleStockEntryId = entryId;
      nextDetail.shuttleStockTubeQty = tubes;
      nextDetail.shuttleStockPerTube = perTube;
    } else {
      if (existingLedger) {
        deletes.fund_ledger = [entryId];
      }
      nextDetail.shuttleStockPurchased = false;
      nextDetail.shuttleStockPurchasedAt = '';
      nextDetail.shuttleStockEntryId = '';
    }
  }

  const nextBill: MonthlyBill = stripTransientMonthlyBillFields({
    ...(existing || current.bill),
    bill_detail: JSON.stringify(nextDetail),
    created_by: existing?.created_by || current.bill.created_by || editorEmail,
    updated_at: now,
  });
  upserts.monthly_bills = [
    { id: targetMonth, data: nextBill as unknown as Record<string, unknown> },
  ];

  const plan: BatchMutationPlan<MonthlyBillData> = {
    upserts,
    deletes,
    result: current,
  };
  const nextDataset = applyMutationPlanToDataset(dataset, plan);
  plan.result = buildMonthlyBillData(nextDataset, targetMonth);
  return plan;
}

export function planLinkMemberEmail(
  dataset: ClubDataset,
  memberId: string,
  userEmail: string
): BatchMutationPlan<{ linkedMemberId: string; email: string }> {
  const email = String(userEmail || '').trim().toLowerCase();
  const cleanId = String(memberId || '').trim();
  if (!cleanId) throw new ApiClientError('BAD_REQUEST', 'Thiếu memberId cần liên kết.', 400);
  if (!email) throw new ApiClientError('UNAUTHORIZED', 'Thiếu email tài khoản Google.', 401);

  const target = dataset.members.find((m) => m.member_id === cleanId);
  if (!target) {
    throw new ApiClientError('NOT_FOUND', `Không tìm thấy thành viên ${cleanId}`, 404);
  }
  const privByMemberId = new Map<string, MemberPrivateRecord>(
    (dataset.members_private || []).map((p) => [p.member_id, p])
  );
  const currentTargetEmail = String(
    privByMemberId.get(cleanId)?.email ?? target.email ?? ''
  )
    .trim()
    .toLowerCase();
  if (currentTargetEmail && currentTargetEmail !== email) {
    throw new ApiClientError(
      'BAD_REQUEST',
      `Thành viên ${target.name} đã được liên kết với tài khoản Google khác.`,
      400
    );
  }

  const now = nowIsoVN();
  const memberUpdates: MutationUpsertItem[] = [];
  const privateUpdates: MutationUpsertItem[] = [];

  // Gỡ liên kết cũ của chính userEmail nếu trước đó gắn nhầm thành viên khác
  for (const m of dataset.members) {
    const mPriv = privByMemberId.get(m.member_id);
    const mEmail = String(mPriv?.email ?? m.email ?? '').trim().toLowerCase();
    if (mEmail === email && m.member_id !== cleanId) {
      memberUpdates.push({
        id: m.member_id,
        data: toPublicMemberRecord(m, false) as unknown as Record<string, unknown>,
      });
      privateUpdates.push({
        id: m.member_id,
        data: {
          member_id: m.member_id,
          phone: mPriv?.phone ?? m.phone ?? '',
          email: '',
          updated_at: now,
        },
      });
    }
  }

  const targetPriv = privByMemberId.get(cleanId);
  memberUpdates.push({
    id: target.member_id,
    data: toPublicMemberRecord(target, true) as unknown as Record<string, unknown>,
  });
  privateUpdates.push({
    id: target.member_id,
    data: {
      member_id: target.member_id,
      phone: targetPriv?.phone ?? target.phone ?? '',
      email,
      updated_at: now,
    },
  });

  return {
    upserts: {
      members: memberUpdates,
      members_private: privateUpdates,
    },
    deletes: {},
    result: { linkedMemberId: cleanId, email },
  };
}

export function planUpsertMember(
  dataset: ClubDataset,
  payload: UpsertMemberPayload
): BatchMutationPlan<{ member: Member }> {
  const name = String(payload.name || '').trim();
  if (!name) {
    throw new ApiClientError('BAD_REQUEST', 'Tên thành viên không được để trống.', 400);
  }

  const now = nowIsoVN();
  const type = payload.type === 'GUEST' ? 'GUEST' : 'MAIN';
  const memberId = String(payload.memberId || '').trim();
  const existing = memberId ? dataset.members.find((m) => m.member_id === memberId) : undefined;
  if (memberId && !existing) {
    throw new ApiClientError('NOT_FOUND', `Không tìm thấy thành viên ${memberId}`, 404);
  }

  const nextBillingPayerId = memberId
    ? payload.billingPayerId !== undefined
      ? String(payload.billingPayerId || '').trim()
      : String(existing?.billing_payer_id || '').trim()
    : String(payload.billingPayerId || '').trim();

  if (nextBillingPayerId) {
    if (memberId && nextBillingPayerId === memberId) {
      throw new ApiClientError('BAD_REQUEST', 'Không thể chọn chính mình làm người đóng hộ.', 400);
    }
    const targetPayer = dataset.members.find((m) => m.member_id === nextBillingPayerId);
    if (!targetPayer) {
      throw new ApiClientError('BAD_REQUEST', 'Không tìm thấy thành viên đóng hộ.', 400);
    }
    if (String(targetPayer.billing_payer_id || '').trim()) {
      throw new ApiClientError(
        'BAD_REQUEST',
        'Người này đang được người khác đóng hộ, không thể nối dây chuyền.',
        400
      );
    }
    if (
      memberId &&
      dataset.members.some(
        (m) => m.member_id !== memberId && String(m.billing_payer_id || '').trim() === memberId
      )
    ) {
      throw new ApiClientError(
        'BAD_REQUEST',
        'Thành viên này đang đóng hộ cho người khác, hãy gỡ liên kết của họ trước.',
        400
      );
    }
  }

  if (!existing) {
    const phone = String(payload.phone || '').trim();
    const member: Member = {
      member_id: generateEntityId('MEM'),
      name,
      aliases: String(payload.aliases || '').trim(),
      type,
      phone,
      bank_bin: String(payload.bankBin || '').trim(),
      bank_name: String(payload.bankName || '').trim(),
      account_no: String(payload.accountNo || '').trim(),
      account_name: String(payload.accountName || '').trim().toUpperCase(),
      email: '',
      has_email: false,
      billing_payer_id: nextBillingPayerId,
      is_active: payload.isActive ?? true,
      created_at: now,
      updated_at: now,
    };
    return {
      upserts: {
        members: [{ id: member.member_id, data: toPublicMemberRecord(member, false) as unknown as Record<string, unknown> }],
        members_private: [
          {
            id: member.member_id,
            data: {
              member_id: member.member_id,
              phone,
              email: '',
              updated_at: now,
            },
          },
        ],
      },
      deletes: {},
      result: { member },
    };
  }

  const existingPriv = (dataset.members_private || []).find((p) => p.member_id === existing.member_id);
  const preservedEmail = String(existingPriv?.email ?? existing.email ?? '').trim().toLowerCase();
  const nextPhone =
    payload.phone !== undefined
      ? String(payload.phone).trim()
      : String(existingPriv?.phone ?? existing.phone ?? '').trim();

  const updated: Member = {
    ...existing,
    name,
    aliases: payload.aliases !== undefined ? String(payload.aliases).trim() : existing.aliases,
    type,
    phone: nextPhone,
    email: preservedEmail,
    has_email: Boolean(preservedEmail || existing.has_email),
    billing_payer_id: nextBillingPayerId,
    bank_bin: payload.bankBin !== undefined ? String(payload.bankBin).trim() : existing.bank_bin,
    bank_name: payload.bankName !== undefined ? String(payload.bankName).trim() : existing.bank_name,
    account_no: payload.accountNo !== undefined ? String(payload.accountNo).trim() : existing.account_no,
    account_name: (payload.accountName !== undefined
      ? String(payload.accountName).trim()
      : existing.account_name
    ).toUpperCase(),
    is_active: payload.isActive ?? existing.is_active,
    updated_at: now,
  };

  return {
    upserts: {
      members: [{ id: updated.member_id, data: toPublicMemberRecord(updated, Boolean(preservedEmail || existing.has_email)) as unknown as Record<string, unknown> }],
      members_private: [
        {
          id: updated.member_id,
          data: {
            member_id: updated.member_id,
            phone: nextPhone,
            email: preservedEmail,
            updated_at: now,
          },
        },
      ],
    },
    deletes: {},
    result: { member: updated },
  };
}

export function planUpdateSettings(
  dataset: ClubDataset,
  payload: UpdateSettingsPayload,
  editorEmail: string
): BatchMutationPlan<{ settings: SettingsMap }> {
  const incoming = payload.settings || {};
  const keys = Object.keys(incoming);
  if (keys.length === 0) {
    throw new ApiClientError('BAD_REQUEST', 'Không có khóa cấu hình nào để cập nhật.', 400);
  }

  const now = nowIsoVN();
  const baseRows = settingsMapToRows(dataset.settings, editorEmail, now);
  const rowMap = new Map<string, SettingRow>(baseRows.map((r) => [r.key, { ...r }]));

  for (const key of keys) {
    const rawVal = incoming[key];
    if (rawVal === undefined) continue;
    const prev = rowMap.get(key);
    rowMap.set(key, {
      key,
      value: String(rawVal ?? ''),
      description: prev?.description || DEFAULT_SETTING_DESCRIPTIONS[key] || '',
      updated_at: now,
      updated_by: editorEmail,
    });
  }

  const nextRows = Array.from(rowMap.values());
  const nextSettings = buildSettingsMapFromRows(nextRows);

  return {
    upserts: {
      settings: [{ id: 'club', data: nextSettings as unknown as Record<string, unknown> }],
    },
    deletes: {},
    result: { settings: nextSettings },
  };
}

export function planManageEditors(
  dataset: ClubDataset,
  payload: ManageEditorsPayload,
  actorEmail: string,
  actorRole: EditorRole
): BatchMutationPlan<Editor[]> {
  if (actorRole !== 'ADMIN') {
    throw new ApiClientError(
      'FORBIDDEN',
      'Chỉ tài khoản có vai trò ADMIN mới được quản lý danh sách Editors.',
      403
    );
  }

  const email = String(payload.email || '').trim().toLowerCase();
  if (!email) throw new ApiClientError('BAD_REQUEST', 'Thiếu email của Editor.', 400);

  if (payload.operation === 'DELETE') {
    if (email === actorEmail.trim().toLowerCase()) {
      throw new ApiClientError(
        'BAD_REQUEST',
        'Không thể tự xóa chính tài khoản ADMIN đang đăng nhập.',
        400
      );
    }
    const nextList = dataset.editors.filter((e) => e.email.toLowerCase() !== email);
    return {
      upserts: {},
      deletes: { editors: [email] },
      result: nextList,
    };
  }

  const existing = dataset.editors.find((e) => e.email.toLowerCase() === email);
  const role: EditorRole =
    payload.role === 'ADMIN' || payload.role === 'EDITOR'
      ? payload.role
      : existing?.role || 'EDITOR';

  const nextEditor: Editor = existing
    ? {
        ...existing,
        email,
        name:
          payload.operation !== 'TOGGLE_ACTIVE' && payload.name !== undefined
            ? String(payload.name).trim() || email
            : existing.name,
        role: payload.operation !== 'TOGGLE_ACTIVE' ? role : existing.role,
        is_active: payload.isActive ?? existing.is_active,
      }
    : {
        email,
        name: String(payload.name || email).trim(),
        role,
        is_active: payload.isActive ?? true,
        added_at: nowIsoVN(),
      };

  const nextList = existing
    ? dataset.editors.map((e) => (e.email.toLowerCase() === email ? nextEditor : e))
    : [...dataset.editors, nextEditor];

  return {
    upserts: {
      editors: [{ id: email, data: nextEditor as unknown as Record<string, unknown> }],
    },
    deletes: {},
    result: nextList,
  };
}

function getMonthBounds(monthStr: string): { start: string; end: string } | null {
  if (!/^\d{4}-\d{2}$/.test(monthStr)) return null;
  const [y, m] = monthStr.split('-').map(Number);
  const lastDay = new Date(y, m, 0).getDate();
  return {
    start: `${monthStr}-01`,
    end: `${monthStr}-${String(lastDay).padStart(2, '0')}`,
  };
}

export interface ResetTargetIdsResult {
  sessions: string[];
  attendance: string[];
  session_items: string[];
  monthly_bills: string[];
  monthly_dues: string[];
  settlements: string[];
  fund_ledger: string[];
  manual_debts: string[];
  schedule: string[];
  counts: Record<string, number>;
}

/**
 * Tính danh sách ID cần xóa cho Reset dữ liệu kế toán (BY_PERIOD hoặc FULL_GOLIVE).
 * Luôn giữ nguyên members, members_private, member_links, editors, allowed_emails, club_security, settings, _meta.
 */
export function computeResetTargetIds(
  dataset: ClubDataset,
  payload: Pick<ResetAccountingPayload, 'mode' | 'startDate' | 'endDate' | 'includeSchedule'>
): ResetTargetIdsResult {
  const includeSchedule = Boolean(payload.includeSchedule);

  if (payload.mode === 'FULL_GOLIVE') {
    const sessions = (dataset.sessions || []).map((s) => s.session_id).filter(Boolean);
    const attendance = (dataset.attendance || []).map((a) => a.attendance_id).filter(Boolean);
    const session_items = (dataset.session_items || []).map((si) => si.item_id).filter(Boolean);
    const monthly_bills = (dataset.monthly_bills || []).map((b) => b.month).filter(Boolean);
    const monthly_dues = (dataset.monthly_dues || []).map((d) => d.due_id).filter(Boolean);
    const settlements = (dataset.settlements || []).map((st) => st.settlement_id).filter(Boolean);
    const fund_ledger = (dataset.fund_ledger || []).map((e) => e.entry_id).filter(Boolean);
    const manual_debts = (dataset.manual_debts || []).map((md) => md.debt_id).filter(Boolean);
    const schedule = includeSchedule
      ? (dataset.schedule || []).map((sc) => sc.plan_id).filter(Boolean)
      : [];

    return {
      sessions,
      attendance,
      session_items,
      monthly_bills,
      monthly_dues,
      settlements,
      fund_ledger,
      manual_debts,
      schedule,
      counts: {
        sessions: sessions.length,
        attendance: attendance.length,
        session_items: session_items.length,
        monthly_bills: monthly_bills.length,
        monthly_dues: monthly_dues.length,
        settlements: settlements.length,
        fund_ledger: fund_ledger.length,
        manual_debts: manual_debts.length,
        schedule: schedule.length,
      },
    };
  }

  const startDate = String(payload.startDate || '').trim();
  const endDate = String(payload.endDate || '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(startDate) || !/^\d{4}-\d{2}-\d{2}$/.test(endDate)) {
    throw new Error('Khoảng ngày reset không hợp lệ (cần YYYY-MM-DD).');
  }
  if (startDate > endDate) {
    throw new Error('Ngày bắt đầu không được lớn hơn ngày kết thúc.');
  }

  const sessions = (dataset.sessions || [])
    .filter((s) => s.date >= startDate && s.date <= endDate)
    .map((s) => s.session_id)
    .filter(Boolean);
  const sessionIdSet = new Set(sessions);

  const attendance = (dataset.attendance || [])
    .filter((a) => sessionIdSet.has(a.session_id))
    .map((a) => a.attendance_id)
    .filter(Boolean);

  const session_items = (dataset.session_items || [])
    .filter((si) => sessionIdSet.has(si.session_id))
    .map((si) => si.item_id)
    .filter(Boolean);

  const isMonthFullyContained = (monthStr: string): boolean => {
    const bounds = getMonthBounds(monthStr);
    if (!bounds) return false;
    return bounds.start >= startDate && bounds.end <= endDate;
  };

  const monthly_bills = (dataset.monthly_bills || [])
    .filter((b) => isMonthFullyContained(b.month))
    .map((b) => b.month)
    .filter(Boolean);

  const monthly_dues = (dataset.monthly_dues || [])
    .filter((d) => isMonthFullyContained(d.month))
    .map((d) => d.due_id)
    .filter(Boolean);

  const settlements = (dataset.settlements || [])
    .filter((st) => {
      const d = String(st.settled_at || '').slice(0, 10);
      return d >= startDate && d <= endDate;
    })
    .map((st) => st.settlement_id)
    .filter(Boolean);

  const fund_ledger = (dataset.fund_ledger || [])
    .filter((e) => {
      const d = String(e.date || (e.month ? `${e.month}-01` : '')).trim();
      return d >= startDate && d <= endDate;
    })
    .map((e) => e.entry_id)
    .filter(Boolean);

  const manual_debts = (dataset.manual_debts || [])
    .filter((md) => {
      const d = String(md.date || '').trim();
      return d >= startDate && d <= endDate;
    })
    .map((md) => md.debt_id)
    .filter(Boolean);

  const schedule = includeSchedule
    ? (dataset.schedule || [])
        .filter((sc) => sc.date >= startDate && sc.date <= endDate)
        .map((sc) => sc.plan_id)
        .filter(Boolean)
    : [];

  return {
    sessions,
    attendance,
    session_items,
    monthly_bills,
    monthly_dues,
    settlements,
    fund_ledger,
    manual_debts,
    schedule,
    counts: {
      sessions: sessions.length,
      attendance: attendance.length,
      session_items: session_items.length,
      monthly_bills: monthly_bills.length,
      monthly_dues: monthly_dues.length,
      settlements: settlements.length,
      fund_ledger: fund_ledger.length,
      manual_debts: manual_debts.length,
      schedule: schedule.length,
    },
  };
}

/**
 * Lập MutationPlan thuần để Reset dữ liệu kế toán (BY_PERIOD hoặc FULL_GOLIVE).
 * Chỉ ADMIN mới có quyền thực thi.
 */
export function planResetAccounting(
  dataset: ClubDataset,
  payload: ResetAccountingPayload,
  actorEmail: string,
  actorRole: EditorRole
): BatchMutationPlan<ResetAccountingResult> {
  if (actorRole !== 'ADMIN') {
    throw new Error('FORBIDDEN: Chỉ ADMIN mới được Reset dữ liệu kế toán.');
  }

  const targets = computeResetTargetIds(dataset, payload);
  const deletes: BatchMutationPlan<ResetAccountingResult>['deletes'] = {
    sessions: targets.sessions,
    attendance: targets.attendance,
    session_items: targets.session_items,
    monthly_bills: targets.monthly_bills,
    monthly_dues: targets.monthly_dues,
    settlements: targets.settlements,
    fund_ledger: targets.fund_ledger,
    manual_debts: targets.manual_debts,
  };
  if (payload.includeSchedule && targets.schedule.length > 0) {
    deletes.schedule = targets.schedule;
  }

  if (payload.mode !== 'FULL_GOLIVE') {
    return {
      upserts: {},
      deletes,
      result: {
        deletedCounts: targets.counts,
        createdOpeningEntries: 0,
      },
    };
  }

  const openingDate = String(payload.openingDate || '2027-01-01').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(openingDate)) {
    throw new Error('Ngày mở sổ đầu kỳ không hợp lệ (cần YYYY-MM-DD).');
  }
  const openingMonth = openingDate.slice(0, 7);
  const ymSlug = openingMonth.replace('-', '');
  const nowIso = nowIsoVN();
  const shuttlesPerTube = Math.max(1, Math.round(Number(dataset.settings.shuttles_per_tube || 12)));
  const defaultTubePrice =
    Number(dataset.settings.shuttle_price) > 0
      ? Math.round(Number(dataset.settings.shuttle_price) * shuttlesPerTube)
      : 310000;

  const upserts: BatchMutationPlan<ResetAccountingResult>['upserts'] = {};
  let createdOpeningEntries = 0;

  const openingOperatingCash = Math.round(Number(payload.openingOperatingCash || 0));
  if (openingOperatingCash !== 0) {
    const openingBill: MonthlyBill = {
      month: openingMonth,
      estimate: 0,
      carry_in: openingOperatingCash,
      to_collect: 0,
      member_count: 0,
      per_member: 0,
      billed_total: 0,
      actual_cost: 0,
      actual_cost_override: null,
      guest_income: 0,
      carry_out: openingOperatingCash,
      status: 'OPEN',
      created_by: actorEmail,
      closed_at: '',
      updated_at: nowIso,
      court_fee: 0,
      shuttle_tube_qty: 0,
      shuttle_tube_price: defaultTubePrice,
      shuttle_tube_amount: 0,
      prev_overtime_fee: 0,
      bill_detail: JSON.stringify({ carryInOverride: true, note: 'Số dư đầu kỳ Go-Live' }),
      shuttle_contributions: '[]',
      carry_over_credits: '[]',
    };
    upserts.monthly_bills = [
      { id: openingMonth, data: openingBill as unknown as Record<string, unknown> },
    ];
    createdOpeningEntries += 1;
  }

  const fundUpserts: Array<{ id: string; data: Record<string, unknown> }> = [];

  const openingReserveBalance = Math.round(Number(payload.openingReserveBalance || 0));
  if (openingReserveBalance !== 0) {
    const reserveEntry: FundLedgerEntry = {
      entry_id: `FLG_OPENING_RESERVE_${ymSlug}`,
      date: openingDate,
      month: openingMonth,
      fund_id: 'RESERVE_FUND',
      entry_type: 'ADJUSTMENT',
      category: 'OTHER',
      amount: openingReserveBalance,
      transfer_group_id: '',
      ref_month: openingMonth,
      note: 'Số dư Quỹ Dự phòng đầu kỳ Go-Live',
      created_by: actorEmail,
      created_at: nowIso,
      updated_at: nowIso,
    };
    fundUpserts.push({
      id: reserveEntry.entry_id,
      data: reserveEntry as unknown as Record<string, unknown>,
    });
    createdOpeningEntries += 1;
  }

  const openingDrinkingBalance = Math.round(Number(payload.openingDrinkingBalance || 0));
  if (openingDrinkingBalance !== 0) {
    const drinkingEntry: FundLedgerEntry = {
      entry_id: `FLG_OPENING_DRINKING_${ymSlug}`,
      date: openingDate,
      month: openingMonth,
      fund_id: 'DRINKING_EVENT_FUND',
      entry_type: 'ADJUSTMENT',
      category: 'OTHER',
      amount: openingDrinkingBalance,
      transfer_group_id: '',
      ref_month: openingMonth,
      note: 'Số dư Quỹ Liên hoan đầu kỳ Go-Live',
      created_by: actorEmail,
      created_at: nowIso,
      updated_at: nowIso,
    };
    fundUpserts.push({
      id: drinkingEntry.entry_id,
      data: drinkingEntry as unknown as Record<string, unknown>,
    });
    createdOpeningEntries += 1;
  }

  const totalOpeningPieces = Math.max(
    0,
    Math.round(
      Number(payload.openingShuttleTubes || 0) * shuttlesPerTube +
        Number(payload.openingShuttlePieces || 0)
    )
  );
  if (totalOpeningPieces > 0) {
    const tubePrice = Math.max(
      0,
      Math.round(Number(payload.openingShuttleTubePrice || defaultTubePrice))
    );
    const unitPrice = shuttlesPerTube > 0 ? Math.round(tubePrice / shuttlesPerTube) : 0;
    const deductCash = Boolean(payload.openingShuttleDeductCash);
    const cashCost = deductCash
      ? Math.round((totalOpeningPieces / shuttlesPerTube) * tubePrice)
      : 0;
    const shuttleEntry: FundLedgerEntry = {
      entry_id: `FLG_OPENING_SHUTTLE_${ymSlug}`,
      date: openingDate,
      month: openingMonth,
      fund_id: 'SHUTTLE_INVENTORY',
      entry_type: deductCash ? 'EXPENSE' : 'ADJUSTMENT',
      category: 'SHUTTLE_PURCHASE',
      amount: cashCost,
      transfer_group_id: '',
      ref_month: openingMonth,
      shuttle_qty_delta: totalOpeningPieces,
      shuttle_unit_price: unitPrice,
      note: deductCash
        ? `Tồn kho cầu đầu kỳ Go-Live (${totalOpeningPieces} cái · trừ quỹ tiền mặt)`
        : `Tồn kho cầu đầu kỳ Go-Live (${totalOpeningPieces} cái · không trừ tiền mặt)`,
      created_by: actorEmail,
      created_at: nowIso,
      updated_at: nowIso,
    };
    fundUpserts.push({
      id: shuttleEntry.entry_id,
      data: shuttleEntry as unknown as Record<string, unknown>,
    });
    createdOpeningEntries += 1;
  }

  if (fundUpserts.length > 0) {
    upserts.fund_ledger = fundUpserts;
  }

  return {
    upserts,
    deletes,
    result: {
      deletedCounts: targets.counts,
      createdOpeningEntries,
      openingMonth,
    },
  };
}

// ============================================================================
// PER-USER DEBT EDITING & MANUAL DEBT RECONCILIATION (KHỚP EXCEL)
// ============================================================================

function mapManualDebtFundCategory(
  fundId: FundAccountId,
  isRefund: boolean
): FundTransactionCategory {
  switch (fundId) {
    case 'RESERVE_FUND':
      return isRefund ? 'OTHER' : 'RESERVE_TOPUP';
    case 'DEPOSIT_FUND':
      return isRefund ? 'MEMBER_DEPOSIT_REFUND' : 'MEMBER_DEPOSIT';
    case 'SHUTTLE_INVENTORY':
      return 'OTHER';
    case 'DRINKING_EVENT_FUND':
      return isRefund ? 'DRINKING_PARTY' : 'DRINKING_SURPLUS';
    case 'OPERATING_FUND':
    default:
      return 'CUSTOM_MEMBER';
  }
}

export function planUpsertManualDebt(
  dataset: ClubDataset,
  payload: UpsertManualDebtPayload,
  editorEmail: string
): BatchMutationPlan<{ debt: ManualDebt; debts: SeparatedDebtsData }> {
  const now = nowIsoVN();
  const membersMap = buildMembersMap(dataset.members);
  const memberId = String(payload.memberId || '').trim();
  const member = membersMap.get(memberId);
  if (!member) {
    throw new ApiClientError('NOT_FOUND', `Không tìm thấy thành viên ${memberId}.`, 404);
  }

  const title = String(payload.title || '').trim();
  if (!title) {
    throw new ApiClientError('BAD_REQUEST', 'Vui lòng nhập nội dung khoản nợ (nợ tiền gì).', 400);
  }

  const dateStr = String(payload.date || getTodayDateStr()).trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
    throw new ApiClientError('BAD_REQUEST', 'Ngày nợ phải đúng định dạng YYYY-MM-DD.', 400);
  }

  const amount = Math.round(Number(payload.amount) || 0);
  if (amount <= 0) {
    throw new ApiClientError('BAD_REQUEST', 'Số tiền phải lớn hơn 0.', 400);
  }

  const targetType: ManualDebtTargetType =
    payload.targetType === 'MEMBER' ? 'MEMBER' : 'CLUB_FUND';

  let fundId: FundAccountId | '' = '';
  let creditorId = '';
  let direction: ManualDebtDirection = 'DEBTOR_OWES';

  if (targetType === 'CLUB_FUND') {
    fundId = normalizeFundId(payload.fundId || 'OPERATING_FUND');
    creditorId = String(
      payload.creditorId || dataset.settings.treasurer_member_id || ''
    ).trim();
    if (creditorId && !membersMap.has(creditorId)) {
      throw new ApiClientError('NOT_FOUND', `Không tìm thấy người nhận/thủ quỹ ${creditorId}.`, 404);
    }
    direction = payload.direction === 'CREDITOR_OWES' ? 'CREDITOR_OWES' : 'DEBTOR_OWES';
  } else {
    creditorId = String(payload.creditorId || '').trim();
    if (!creditorId || !membersMap.has(creditorId)) {
      throw new ApiClientError('BAD_REQUEST', 'Vui lòng chọn thành viên chủ nợ hợp lệ.', 400);
    }
    if (creditorId === memberId) {
      throw new ApiClientError('BAD_REQUEST', 'Người nợ và người nhận không thể là cùng 1 người.', 400);
    }
    fundId = '';
    direction = 'DEBTOR_OWES';
  }

  const existingId = String(payload.debtId || '').trim();
  const existing = existingId
    ? (dataset.manual_debts || []).find((d) => d.debt_id === existingId)
    : undefined;
  if (existing && existing.is_paid) {
    throw new ApiClientError(
      'BAD_REQUEST',
      'Khoản nợ đã được thanh toán. Hãy hoàn tác thanh toán trước khi chỉnh sửa.',
      400
    );
  }

  const creditorName = creditorId
    ? membersMap.get(creditorId)?.name || creditorId
    : 'Thủ quỹ CLB';

  const debt: ManualDebt = {
    debt_id: existing?.debt_id || generateEntityId('MDB'),
    date: dateStr,
    member_id: memberId,
    member_name: member.name,
    title,
    target_type: targetType,
    fund_id: fundId,
    creditor_id: creditorId,
    creditor_name: creditorName,
    direction,
    amount,
    is_paid: false,
    paid_at: '',
    settlement_id: '',
    fund_ledger_entry_id: '',
    note: String(payload.note || '').trim(),
    created_by: existing?.created_by || editorEmail,
    created_at: existing?.created_at || now,
    updated_at: now,
  };

  const plan: BatchMutationPlan<{ debt: ManualDebt; debts: SeparatedDebtsData }> = {
    upserts: {
      manual_debts: [{ id: debt.debt_id, data: debt as unknown as Record<string, unknown> }],
    },
    deletes: {},
    result: {
      debt,
      debts: {} as SeparatedDebtsData,
    },
  };
  const nextDataset = applyMutationPlanToDataset(dataset, plan);
  plan.result.debts = buildDebtsData(nextDataset);
  return plan;
}

export function planMarkManualDebtPaid(
  dataset: ClubDataset,
  payload: MarkManualDebtPaidPayload,
  editorEmail: string
): BatchMutationPlan<{ debt: ManualDebt; debts: SeparatedDebtsData }> {
  const debtId = String(payload.debtId || '').trim();
  const debt = (dataset.manual_debts || []).find((d) => d.debt_id === debtId);
  if (!debt) {
    throw new ApiClientError('NOT_FOUND', `Không tìm thấy khoản nợ ${debtId}.`, 404);
  }

  const nextPaid = payload.isPaid ?? true;
  const now = nowIsoVN();
  const membersMap = buildMembersMap(dataset.members);
  const upserts: Partial<Record<CollectionKey, MutationUpsertItem[]>> = {};
  const deletes: Partial<Record<CollectionKey, string[]>> = {};
  let nextDebt: ManualDebt;

  if (nextPaid) {
    if (debt.is_paid) {
      throw new ApiClientError('CONFLICT_LOCK', 'Khoản nợ này đã được thanh toán trước đó.', 409);
    }
    const paidDateRaw = String(payload.paidDate || '').trim();
    const paidDate = /^\d{4}-\d{2}-\d{2}$/.test(paidDateRaw) ? paidDateRaw : getTodayDateStr();
    const settlementId = generateEntityId('SET');
    const isRefund = debt.target_type === 'CLUB_FUND' && debt.direction === 'CREDITOR_OWES';
    const treasurerId = String(dataset.settings.treasurer_member_id || '').trim();
    const resolvedCreditorId = debt.creditor_id || treasurerId || debt.member_id;

    const fromId = isRefund ? resolvedCreditorId : debt.member_id;
    const toId = isRefund ? debt.member_id : resolvedCreditorId;
    const fromName = membersMap.get(fromId)?.name || fromId;
    const toName = membersMap.get(toId)?.name || toId;

    const settlement: Settlement = {
      settlement_id: settlementId,
      from_member_id: fromId,
      from_name: fromName,
      to_member_id: toId,
      to_name: toName,
      amount: Math.round(Number(debt.amount) || 0),
      settled_at: now,
      method: payload.method || 'VIETQR',
      category: debt.fund_id === 'DRINKING_EVENT_FUND' ? 'DRINKING' : 'BADMINTON',
      source_attendance_ids: '',
      source_ledger_ids: `MDB:${debt.debt_id}`,
      is_reconciled: true,
      transfer_content: '',
      note: `[Khớp công nợ] ${debt.title}${debt.note ? ` — ${debt.note}` : ''}`,
      confirmed_by: editorEmail,
    };
    upserts.settlements = [
      { id: settlement.settlement_id, data: settlement as unknown as Record<string, unknown> },
    ];

    let ledgerEntryId = '';
    if (debt.target_type === 'CLUB_FUND') {
      const resolvedFundId = normalizeFundId(debt.fund_id || 'OPERATING_FUND');
      ledgerEntryId = `FLG_MDB_${debt.debt_id}`;
      const ledgerEntry: FundLedgerEntry = {
        entry_id: ledgerEntryId,
        date: paidDate,
        month: paidDate.slice(0, 7),
        fund_id: resolvedFundId,
        entry_type: isRefund ? 'EXPENSE' : 'INCOME',
        category: mapManualDebtFundCategory(resolvedFundId, isRefund),
        amount: Math.round(Number(debt.amount) || 0),
        transfer_group_id: '',
        ref_month: paidDate.slice(0, 7),
        member_id: debt.member_id,
        note: `[Khớp công nợ] ${membersMap.get(debt.member_id)?.name || debt.member_id}: ${debt.title}${debt.note ? ` (${debt.note})` : ''}`,
        created_by: editorEmail,
        created_at: now,
        updated_at: now,
      };
      upserts.fund_ledger = [
        { id: ledgerEntry.entry_id, data: ledgerEntry as unknown as Record<string, unknown> },
      ];
    }

    nextDebt = {
      ...debt,
      is_paid: true,
      paid_at: now,
      settlement_id: settlementId,
      fund_ledger_entry_id: ledgerEntryId,
      updated_at: now,
    };
    upserts.manual_debts = [
      { id: nextDebt.debt_id, data: nextDebt as unknown as Record<string, unknown> },
    ];
  } else {
    if (debt.settlement_id && dataset.settlements.some((s) => s.settlement_id === debt.settlement_id)) {
      deletes.settlements = [debt.settlement_id];
    }
    const ledgerId = debt.fund_ledger_entry_id || `FLG_MDB_${debt.debt_id}`;
    if ((dataset.fund_ledger || []).some((e) => e.entry_id === ledgerId)) {
      deletes.fund_ledger = [ledgerId];
    }
    nextDebt = {
      ...debt,
      is_paid: false,
      paid_at: '',
      settlement_id: '',
      fund_ledger_entry_id: '',
      updated_at: now,
    };
    upserts.manual_debts = [
      { id: nextDebt.debt_id, data: nextDebt as unknown as Record<string, unknown> },
    ];
  }

  const plan: BatchMutationPlan<{ debt: ManualDebt; debts: SeparatedDebtsData }> = {
    upserts,
    deletes,
    result: {
      debt: nextDebt,
      debts: {} as SeparatedDebtsData,
    },
  };
  const nextDataset = applyMutationPlanToDataset(dataset, plan);
  plan.result.debts = buildDebtsData(nextDataset);
  return plan;
}

export function planDeleteManualDebt(
  dataset: ClubDataset,
  debtId: string
): BatchMutationPlan<{ deletedDebtId: string; debts: SeparatedDebtsData }> {
  const cleanId = String(debtId || '').trim();
  const debt = (dataset.manual_debts || []).find((d) => d.debt_id === cleanId);
  if (!debt) {
    throw new ApiClientError('NOT_FOUND', `Không tìm thấy khoản nợ ${cleanId}.`, 404);
  }

  const deletes: Partial<Record<CollectionKey, string[]>> = {
    manual_debts: [cleanId],
  };
  if (debt.settlement_id && dataset.settlements.some((s) => s.settlement_id === debt.settlement_id)) {
    deletes.settlements = [debt.settlement_id];
  }
  const ledgerId = debt.fund_ledger_entry_id || `FLG_MDB_${cleanId}`;
  if ((dataset.fund_ledger || []).some((e) => e.entry_id === ledgerId)) {
    deletes.fund_ledger = [ledgerId];
  }

  const plan: BatchMutationPlan<{ deletedDebtId: string; debts: SeparatedDebtsData }> = {
    upserts: {},
    deletes,
    result: {
      deletedDebtId: cleanId,
      debts: {} as SeparatedDebtsData,
    },
  };
  const nextDataset = applyMutationPlanToDataset(dataset, plan);
  plan.result.debts = buildDebtsData(nextDataset);
  return plan;
}

function syncMonthlyBillTotalsFromDues(
  dataset: ClubDataset,
  targetMonth: string,
  now: string
): MonthlyBill | null {
  const existingBill = dataset.monthly_bills.find((b) => b.month === targetMonth);
  if (!existingBill) return null;

  const monthDues = dataset.monthly_dues.filter((d) => d.month === targetMonth);
  const billedTotal = monthDues.reduce(
    (sum, d) => sum + Math.max(0, Math.round(Number(d.amount) || 0)),
    0
  );
  const memberCount = monthDues.length;
  const currentData = buildMonthlyBillData(dataset, targetMonth);

  let hasCarryOutOverride = false;
  if (existingBill.bill_detail) {
    try {
      const parsed = JSON.parse(existingBill.bill_detail) as MonthlyBillDetail;
      hasCarryOutOverride =
        parsed.carryOutOverride !== undefined &&
        parsed.carryOutOverride !== null &&
        Number.isFinite(Number(parsed.carryOutOverride));
    } catch {
      hasCarryOutOverride = false;
    }
  }

  const nextCarryOut = hasCarryOutOverride
    ? existingBill.carry_out
    : currentData.bill.carry_in +
      billedTotal +
      currentData.bill.guest_income +
      (currentData.bill.club_fund_shuttle_income || 0) +
      (currentData.bill.fund_transactions_net || 0) -
      currentData.bill.actual_cost -
      (currentData.bill.refund_credits_total || 0) -
      (currentData.bill.paid_from_fund_contribs_total || 0);

  return stripTransientMonthlyBillFields({
    ...existingBill,
    member_count: memberCount,
    billed_total: billedTotal,
    carry_out: nextCarryOut,
    updated_at: now,
  });
}

export function planUpdateMonthlyDue(
  dataset: ClubDataset,
  payload: UpdateMonthlyDuePayload,
  editorEmail: string
): BatchMutationPlan<{ monthlyBill: MonthlyBillData; debts: SeparatedDebtsData }> {
  const due = dataset.monthly_dues.find((d) => d.due_id === payload.dueId);
  if (!due) {
    throw new ApiClientError('NOT_FOUND', `Không tìm thấy khoản thu ${payload.dueId}.`, 404);
  }
  const nextAmount = Math.max(0, Math.round(Number(payload.amount) || 0));
  const prevBase = Math.max(0, Math.round(Number(due.base_amount ?? due.amount) || 0));
  const nextBase = nextAmount > prevBase ? nextAmount : prevBase;
  const nextCredit = Math.max(0, nextBase - nextAmount);
  const nextIssuedAt =
    payload.issuedAt && /^\d{4}-\d{2}-\d{2}$/.test(payload.issuedAt.trim())
      ? payload.issuedAt.trim()
      : due.issued_at;
  const now = nowIsoVN();
  const nextPaid = payload.isPaid !== undefined ? Boolean(payload.isPaid) : due.is_paid;
  const rawPaidAt = String(payload.paidAt || '').trim();
  const normalizedPaidAt = /^\d{4}-\d{2}-\d{2}$/.test(rawPaidAt)
    ? `${rawPaidAt}T12:00:00+07:00`
    : rawPaidAt;

  const updatedDue: MonthlyDue = {
    ...due,
    amount: nextAmount,
    base_amount: nextBase,
    credit_amount: nextCredit,
    credit_note: payload.creditNote !== undefined ? String(payload.creditNote).trim() : due.credit_note,
    ...(nextIssuedAt ? { issued_at: nextIssuedAt } : {}),
    is_paid: nextPaid,
    paid_at: nextPaid ? normalizedPaidAt || due.paid_at || now : '',
    confirmed_by: nextPaid ? due.confirmed_by || editorEmail : '',
  };

  const draftDataset = applyMutationPlanToDataset(dataset, {
    upserts: {
      monthly_dues: [{ id: updatedDue.due_id, data: updatedDue as unknown as Record<string, unknown> }],
    },
    deletes: {},
    result: null,
  });
  const syncedBill = syncMonthlyBillTotalsFromDues(draftDataset, due.month, now);

  const upserts: Partial<Record<CollectionKey, MutationUpsertItem[]>> = {
    monthly_dues: [{ id: updatedDue.due_id, data: updatedDue as unknown as Record<string, unknown> }],
  };
  if (syncedBill) {
    upserts.monthly_bills = [
      { id: syncedBill.month, data: syncedBill as unknown as Record<string, unknown> },
    ];
  }

  const plan: BatchMutationPlan<{ monthlyBill: MonthlyBillData; debts: SeparatedDebtsData }> = {
    upserts,
    deletes: {},
    result: {
      monthlyBill: {} as MonthlyBillData,
      debts: {} as SeparatedDebtsData,
    },
  };
  const nextDataset = applyMutationPlanToDataset(dataset, plan);
  plan.result = {
    monthlyBill: buildMonthlyBillData(nextDataset, due.month),
    debts: buildDebtsData(nextDataset),
  };
  return plan;
}

export function planDeleteMonthlyDue(
  dataset: ClubDataset,
  dueId: string
): BatchMutationPlan<{
  deletedDueId: string;
  monthlyBill: MonthlyBillData;
  debts: SeparatedDebtsData;
}> {
  const due = dataset.monthly_dues.find((d) => d.due_id === dueId);
  if (!due) {
    throw new ApiClientError('NOT_FOUND', `Không tìm thấy khoản thu ${dueId}.`, 404);
  }
  const now = nowIsoVN();
  const draftDataset = applyMutationPlanToDataset(dataset, {
    upserts: {},
    deletes: { monthly_dues: [dueId] },
    result: null,
  });
  const syncedBill = syncMonthlyBillTotalsFromDues(draftDataset, due.month, now);

  const upserts: Partial<Record<CollectionKey, MutationUpsertItem[]>> = {};
  if (syncedBill) {
    upserts.monthly_bills = [
      { id: syncedBill.month, data: syncedBill as unknown as Record<string, unknown> },
    ];
  }

  const plan: BatchMutationPlan<{
    deletedDueId: string;
    monthlyBill: MonthlyBillData;
    debts: SeparatedDebtsData;
  }> = {
    upserts,
    deletes: { monthly_dues: [dueId] },
    result: {
      deletedDueId: dueId,
      monthlyBill: {} as MonthlyBillData,
      debts: {} as SeparatedDebtsData,
    },
  };
  const nextDataset = applyMutationPlanToDataset(dataset, plan);
  plan.result = {
    deletedDueId: dueId,
    monthlyBill: buildMonthlyBillData(nextDataset, due.month),
    debts: buildDebtsData(nextDataset),
  };
  return plan;
}

export function planUpdateAttendanceDebt(
  dataset: ClubDataset,
  payload: UpdateAttendanceDebtPayload
): BatchMutationPlan<{ attendance: Attendance; debts: SeparatedDebtsData }> {
  const attId = String(payload.attendanceId || '').trim();
  const att = dataset.attendance.find((a) => a.attendance_id === attId);
  if (!att) {
    throw new ApiClientError('NOT_FOUND', `Không tìm thấy dòng công nợ ${attId}.`, 404);
  }
  if (att.settlement_id) {
    throw new ApiClientError(
      'BAD_REQUEST',
      'Khoản này đã gắn với giao dịch thanh toán. Hãy hoàn tác gạch nợ trước khi chỉnh sửa.',
      400
    );
  }

  const membersMap = buildMembersMap(dataset.members);
  const nextDate =
    payload.sessionDate && /^\d{4}-\d{2}-\d{2}$/.test(payload.sessionDate.trim())
      ? payload.sessionDate.trim()
      : att.session_date;
  const nextCreditorId =
    payload.creditorId !== undefined ? String(payload.creditorId).trim() : att.creditor_id;
  if (nextCreditorId && !membersMap.has(nextCreditorId)) {
    throw new ApiClientError('NOT_FOUND', `Không tìm thấy chủ nợ ${nextCreditorId}.`, 404);
  }
  const nextCreditorName = nextCreditorId
    ? membersMap.get(nextCreditorId)?.name || nextCreditorId
    : att.creditor_name;
  const nextNote = payload.note !== undefined ? String(payload.note).trim() : att.note;
  const now = nowIsoVN();

  const updatedRows: Attendance[] = [];
  let updatedAtt: Attendance;

  if (att.session_type === 'BADMINTON') {
    const nextFee =
      payload.feeAmount !== undefined
        ? Math.max(0, Math.round(Number(payload.feeAmount) || 0))
        : Math.round(Number(att.fee_amount) || 0);
    const nextPaid =
      payload.isPaid !== undefined ? Boolean(payload.isPaid) || nextFee === 0 : nextFee === 0;
    updatedAtt = {
      ...att,
      session_date: nextDate,
      creditor_id: nextCreditorId,
      ...(nextCreditorName ? { creditor_name: nextCreditorName } : {}),
      fee_amount: nextFee,
      net_amount: nextPaid ? 0 : nextFee,
      is_paid: nextPaid,
      paid_at: nextPaid ? att.paid_at || now : '',
      note: nextNote,
    };
    updatedRows.push(updatedAtt);
  } else {
    const oldNet = Math.round(Number(att.net_amount) || 0);
    const nextFee =
      payload.feeAmount !== undefined
        ? Math.max(0, Math.round(Number(payload.feeAmount) || 0))
        : Math.round(Number(att.fee_amount) || 0);
    const nextContributed =
      payload.contributedAmount !== undefined
        ? Math.max(0, Math.round(Number(payload.contributedAmount) || 0))
        : Math.round(Number(att.contributed_amount) || 0);
    const nextNet =
      payload.netAmount !== undefined
        ? Math.round(Number(payload.netAmount) || 0)
        : payload.isPaid === false && oldNet === 0 && nextFee > 0
        ? Math.max(0, nextFee - nextContributed)
        : payload.netAmount !== undefined
        ? Math.round(Number(payload.netAmount) || 0)
        : nextFee - nextContributed;
    const nextPaid =
      payload.isPaid !== undefined ? Boolean(payload.isPaid) || nextNet === 0 : nextNet === 0;

    updatedAtt = {
      ...att,
      session_date: nextDate,
      creditor_id: nextCreditorId,
      ...(nextCreditorName ? { creditor_name: nextCreditorName } : {}),
      fee_amount: nextFee,
      contributed_amount: nextContributed,
      net_amount: nextNet,
      is_paid: nextPaid,
      paid_at: nextPaid ? att.paid_at || now : '',
      note: nextNote,
    };
    updatedRows.push(updatedAtt);

    const delta = nextNet - oldNet;
    if (payload.autoBalanceCreditor && delta !== 0) {
      const sess = dataset.sessions.find((s) => s.session_id === att.session_id);
      const preferredCreditor = nextCreditorId || sess?.payer_id || '';
      const candidates = dataset.attendance
        .filter(
          (a) =>
            a.session_id === att.session_id &&
            a.attendance_id !== att.attendance_id &&
            !a.settlement_id
        )
        .sort((a, b) => {
          const aPref = a.member_id === preferredCreditor ? 0 : 1;
          const bPref = b.member_id === preferredCreditor ? 0 : 1;
          if (aPref !== bPref) return aPref - bPref;
          return (Number(a.net_amount) || 0) - (Number(b.net_amount) || 0);
        });
      const counter = candidates[0];
      if (counter) {
        const counterNet = Math.round(Number(counter.net_amount) || 0) - delta;
        const counterPaid = counterNet === 0;
        const counterFee = Math.round(Number(counter.fee_amount) || 0);
        updatedRows.push({
          ...counter,
          net_amount: counterNet,
          contributed_amount: Math.max(0, counterFee - counterNet),
          is_paid: counterPaid,
          paid_at: counterPaid ? counter.paid_at || now : '',
        });
      }
    }
  }

  const plan: BatchMutationPlan<{ attendance: Attendance; debts: SeparatedDebtsData }> = {
    upserts: {
      attendance: updatedRows.map((a) => ({
        id: a.attendance_id,
        data: a as unknown as Record<string, unknown>,
      })),
    },
    deletes: {},
    result: {
      attendance: updatedAtt,
      debts: {} as SeparatedDebtsData,
    },
  };
  const nextDataset = applyMutationPlanToDataset(dataset, plan);
  plan.result.debts = buildDebtsData(nextDataset);
  return plan;
}
