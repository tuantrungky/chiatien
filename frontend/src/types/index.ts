/**
 * Schema 10 bảng (Firestore & Google Sheets) và API Contract giữa Frontend & Backend
 */

export type MemberType = 'MAIN' | 'GUEST';
export type SessionType = 'BADMINTON' | 'DRINKING';
export type BadmintonBillingMode = 'MONTHLY' | 'AD_HOC';
export type DrinkingVenueType = 'RESTAURANT' | 'HOME';
export type SessionItemKind = 'BILL' | 'ITEM';
export type ScheduleStatus = 'PLANNED' | 'DONE' | 'CANCELLED';
export type MonthlyBillStatus = 'OPEN' | 'CLOSED';
export type ShuttleContributionTiming = 'START_OF_MONTH' | 'PREV_MONTH';
export type ShuttleContributionSettlementMode = 'DEDUCT_NEXT_BILL' | 'PAID_FROM_FUND';
export type ShuttleSource = 'CLUB_FUND' | 'PAYER';
export type ShuttleUnit = 'PIECE' | 'TUBE';
export type FundAccountId =
  | 'OPERATING_FUND'
  | 'RESERVE_FUND'
  | 'DEPOSIT_FUND'
  | 'SHUTTLE_INVENTORY'
  | 'DRINKING_EVENT_FUND';
export type FundLedgerEntryType =
  | 'INCOME'
  | 'EXPENSE'
  | 'TRANSFER_IN'
  | 'TRANSFER_OUT'
  | 'ADJUSTMENT';
export type FundTransactionType = 'INCOME' | 'EXPENSE';
export type FundTransactionCategory =
  | 'GIFT_EVENT'
  | 'INTERCLUB'
  | 'SHUTTLE_REFUND'
  | 'OVERTIME_PAID'
  | 'CUSTOM_MEMBER'
  | 'MONTH_CLOSE_TRANSFER'
  | 'RESERVE_TOPUP'
  | 'MEMBER_DEPOSIT'
  | 'MEMBER_DEPOSIT_REFUND'
  | 'VENUE_DEPOSIT'
  | 'VENUE_DEPOSIT_RETURN'
  | 'SHUTTLE_PURCHASE'
  | 'SHUTTLE_USAGE'
  | 'DRINKING_SURPLUS'
  | 'DRINKING_PARTY'
  | 'OTHER';
export type PaymentMethod = 'VIETQR' | 'CASH' | 'BANK_TRANSFER';
export type EditorRole = 'ADMIN' | 'EDITOR' | 'MEMBER';
export type PeriodType = 'WEEK' | 'MONTH' | 'QUARTER' | 'YEAR' | 'ALL';
export type ManualDebtTargetType = 'CLUB_FUND' | 'MEMBER';
export type ManualDebtDirection = 'DEBTOR_OWES' | 'CREDITOR_OWES';

// ============================================================================
// 1. SCHEMA 10 BẢNG + VÙNG RIÊNG TƯ (MEMBERS_PRIVATE)
// ============================================================================

export interface Member {
  member_id: string;
  name: string;
  aliases: string;
  type: MemberType;
  phone?: string;
  bank_bin: string;
  bank_name: string;
  account_no: string;
  account_name: string;
  email?: string;
  has_email?: boolean;
  billing_payer_id?: string;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

export interface MemberPrivateRecord {
  member_id: string;
  phone: string;
  email: string;
  updated_at?: string;
}

export interface CourtLineItem {
  label: string;
  courts: number;
  hours: number;
  pricePerHour: number;
  amount?: number;
  isExtra?: boolean;
}

export interface BadmintonCostDetail {
  courtLines: CourtLineItem[];
  shuttlePrice: number;
  courtOverride: boolean;
  shuttleOverride: boolean;
  totalOverride: boolean;
  shuttleSource?: ShuttleSource;
  shuttleUnit?: ShuttleUnit;
  shuttlesPerTube?: number;
}

export interface Session {
  session_id: string;
  date: string; // YYYY-MM-DD
  type: SessionType;
  title: string;
  total_amount: number;
  guest_fee: number;
  payer_id: string;
  payer_name?: string;
  per_person_amount: number;
  attendee_count: number;
  receipt_drive_id: string;
  receipt_url: string;
  receipt_summary: string;
  note: string;
  court_amount: number;
  shuttle_qty: number;
  shuttle_amount: number;
  other_amount: number;
  cost_detail: string; // JSON stringified BadmintonCostDetail
  venue_type: DrinkingVenueType | '';
  plan_id: string;
  billing_mode?: BadmintonBillingMode;
  created_by: string;
  created_at: string;
  updated_at: string;
}

export interface SessionItem {
  item_id: string;
  session_id: string;
  member_id: string;
  member_name?: string;
  kind: SessionItemKind;
  item_name: string;
  amount: number;
}

export interface Attendance {
  attendance_id: string;
  session_id: string;
  session_date: string; // YYYY-MM-DD
  session_type: SessionType;
  member_id: string;
  member_name?: string;
  member_type_snapshot: MemberType;
  fee_amount: number;
  creditor_id: string;
  creditor_name?: string;
  contributed_amount: number;
  net_amount: number; // + phải trả thêm, - được nhận lại (DRINKING) hoặc phí vãng lai (BADMINTON GUEST)
  is_paid: boolean;
  paid_at: string;
  settlement_id: string;
  note: string;
}

export interface ScheduleDay {
  plan_id: string;
  date: string; // YYYY-MM-DD
  start_time: string; // HH:mm
  end_time: string; // HH:mm
  courts: number;
  planned_member_ids: string; // comma-separated member_ids
  status: ScheduleStatus;
  session_id: string;
  note: string;
  created_at?: string;
  updated_at?: string;
}

export interface ShuttleContributionItem {
  id: string;
  member_id: string;
  member_name?: string;
  tube_qty: number;
  unit_price: number;
  amount: number;
  contribution_timing?: ShuttleContributionTiming;
  settlement_mode?: ShuttleContributionSettlementMode;
  note?: string;
  created_at?: string;
}

export interface ClubFundTransaction {
  id: string;
  date: string; // YYYY-MM-DD
  type: FundTransactionType;
  category: FundTransactionCategory;
  amount: number;
  note: string;
  fund_id?: FundAccountId;
  entry_type?: FundLedgerEntryType;
  transfer_group_id?: string;
  ref_month?: string;
  shuttle_qty_delta?: number;
  shuttle_unit_price?: number;
  member_id?: string;
  created_at?: string;
}

export interface FundLedgerEntry {
  entry_id: string;
  date: string; // YYYY-MM-DD
  month: string; // YYYY-MM
  fund_id: FundAccountId;
  entry_type: FundLedgerEntryType;
  category: FundTransactionCategory;
  amount: number; // >= 0 cho INCOME/EXPENSE/TRANSFER_IN/TRANSFER_OUT; có dấu cho ADJUSTMENT
  transfer_group_id: string;
  ref_month: string;
  shuttle_qty_delta?: number;
  shuttle_unit_price?: number;
  member_id?: string;
  note: string;
  created_by: string;
  created_at: string;
  updated_at: string;
}

export interface ShuttleLotUsage {
  id: string;
  date: string;
  time?: string;
  label: string;
  qtyUsed: number;
}

export interface ShuttleInventoryLot {
  lotId: string;
  date: string;
  time?: string;
  sourceLabel: string;
  ownerName: string;
  memberId?: string;
  initialQty: number;
  remainingQty: number;
  totalCost: number;
  unitPrice: number; // đ/cái
  tubePrice: number; // đ/ống
  remainingValue: number;
  note?: string;
  usages: ShuttleLotUsage[];
}

export interface OperatingFundBreakdown {
  carryIn: number;
  collectedMainTotal: number;
  guestPaidAmount: number;
  clubFundShuttleCollected: number;
  fundTransactionsNet: number;
  paidVenueOutflow: number;
  refundCreditsTotal: number;
  paidFromFundContribsTotal: number;
  billedTotal: number;
  actualCost: number;
  unpaidMainTotal: number;
  unpaidGuestAmount: number;
  unpaidClubFundShuttle: number;
}

export interface ClubFundSummary {
  reserveBalance: number;
  reserveMonthIncome: number;
  reserveMonthExpense: number;
  reserveMonthNet: number;
  operatingCarryOut: number;
  operatingCashBalance: number;
  operatingCarryOutBeforeTransfer: number;
  monthCloseTransferToReserve: number;
  totalClubCashBalance: number;
  totalClubProjectedBalance: number;
  // Giai đoạn 2: Quỹ Cọc / Ký quỹ & Trung chuyển Thủ quỹ
  depositFundNetCash: number;
  memberDepositLiability: number;
  venueDepositAsset: number;
  carryOverCreditsLiability: number;
  clearingUnreconciledIn: number;
  clearingUnreconciledOut: number;
  clearingNetHeld: number;
  // Giai đoạn 3: Kho Cầu & Quỹ Liên hoan
  shuttleInventoryCashNet: number;
  shuttleInventoryQty: number;
  shuttleInventoryAvgPrice: number;
  shuttleInventoryValue: number;
  shuttleInventoryLots?: ShuttleInventoryLot[];
  operatingBreakdown?: OperatingFundBreakdown;
  drinkingEventBalance: number;
  // Tổng hợp Cân đối Tài khoản Thủ quỹ
  expectedTreasurerBankCash: number;
  totalClubReceivables: number;
  totalNonCashAssets: number;
  totalClubNetWorth: number;
}

export interface MonthlyBillDetail {
  shuttleAmountOverride?: boolean;
  venueTotalOverride?: boolean;
  carryInOverride?: boolean;
  carryOutOverride?: number | null;
  appliedCredits?: ShuttleContributionItem[];
  startOfMonthCreditsTotal?: number;
  prevMonthCreditsTotal?: number;
  newMemberIds?: string[];
  perNewMember?: number;
  perOldMember?: number;
  fundTransactions?: ClubFundTransaction[];
  refundCredits?: ShuttleContributionItem[];
  refundCreditsTotal?: number;
  venuePaid?: boolean;
  venuePaidAt?: string;
  venuePaidAmount?: number;
  shuttleStockPurchased?: boolean;
  shuttleStockPurchasedAt?: string;
  shuttleStockEntryId?: string;
  shuttleStockTubeQty?: number;
  shuttleStockPerTube?: number;
  note?: string;
}

export interface MonthlyBill {
  month: string; // YYYY-MM
  estimate: number;
  carry_in: number;
  to_collect: number;
  member_count: number;
  per_member: number;
  billed_total: number;
  actual_cost: number;
  actual_cost_override: number | null;
  guest_income: number;
  carry_out: number;
  status: MonthlyBillStatus;
  created_by: string;
  closed_at: string;
  updated_at?: string;
  court_fee?: number;
  shuttle_tube_qty?: number;
  shuttle_tube_price?: number;
  shuttle_tube_amount?: number;
  prev_overtime_fee?: number;
  bill_detail?: string;
  shuttle_contributions?: string;
  applied_credits_total?: number;
  refund_credits_total?: number;
  carry_over_credits?: string;
  logged_sessions_cost?: number;
  is_projected_cost?: boolean;
  club_fund_shuttle_income?: number;
  club_fund_shuttle_collected?: number;
  fund_income_total?: number;
  fund_expense_total?: number;
  fund_transactions_net?: number;
  paid_from_fund_contribs_total?: number;
  collected_main_total?: number;
  unpaid_main_total?: number;
  cash_balance?: number;
}

export interface MonthlyDue {
  due_id: string;
  month: string;
  member_id: string;
  member_name?: string;
  amount: number;
  base_amount?: number;
  credit_amount?: number;
  credit_note?: string;
  is_new_member?: boolean;
  issued_at?: string;
  is_paid: boolean;
  paid_at: string;
  confirmed_by: string;
}

export interface Settlement {
  settlement_id: string;
  from_member_id: string;
  from_name?: string;
  to_member_id: string;
  to_name?: string;
  amount: number;
  settled_at: string;
  method: PaymentMethod;
  category?: SessionType;
  source_attendance_ids: string;
  source_ledger_ids: string;
  is_reconciled: boolean;
  transfer_content: string;
  note: string;
  confirmed_by: string;
}

export interface ManualDebt {
  debt_id: string;
  date: string; // YYYY-MM-DD
  member_id: string;
  member_name?: string;
  title: string;
  target_type: ManualDebtTargetType;
  fund_id: FundAccountId | '';
  creditor_id: string;
  creditor_name?: string;
  direction: ManualDebtDirection;
  amount: number;
  is_paid: boolean;
  paid_at: string;
  settlement_id: string;
  fund_ledger_entry_id: string;
  note: string;
  created_by: string;
  created_at: string;
  updated_at: string;
}

export interface ManualDebtItem extends ManualDebt {
  member_name: string;
  creditor_name: string;
  creditorBank: BankInfo | null;
  memberBank: BankInfo | null;
  transferContent: string;
  vietQrUrl: string | null;
}

export interface ManualDebtsData {
  items: ManualDebtItem[];
  paidItems?: ManualDebtItem[];
  totalMemberOwes: number;
  totalFundRefunds: number;
  totalClubFundOutstanding: number;
  recentSettlements?: Settlement[];
}

export interface SettingRow {
  key: string;
  value: string;
  description: string;
  updated_at: string;
  updated_by: string;
}

export interface SettingsMap {
  club_name: string;
  treasurer_member_id: string;
  guest_fee: number;
  court_price_per_hour: number;
  shuttle_price: number;
  default_court_count: number;
  default_play_hours: number;
  drive_folder_id: string;
  rounding_unit: number;
  vietqr_template: string;
  transfer_prefix: string;
  shuttles_per_tube?: number;
  monthly_fee?: number;
  default_monthly_fund?: number;
  default_guest_fee?: number;
  raw?: SettingRow[];
}

export interface Editor {
  email: string;
  name: string;
  role: EditorRole;
  is_active: boolean;
  added_at: string;
}

export interface AllowedEmailRecord {
  email: string;
  name: string;
  is_active: boolean;
  joined_via: 'ADMIN' | 'INVITE_CODE' | 'SYNC';
  added_by?: string;
  added_at: string;
}

export interface ClubInviteConfig {
  code: string;
  enabled: boolean;
  updated_at: string;
  updated_by: string;
}

// ============================================================================
// 2. API ENVELOPE & RESPONSE TYPES
// ============================================================================

export type ErrorCode =
  | 'BAD_REQUEST'
  | 'UNAUTHORIZED'
  | 'FORBIDDEN'
  | 'NOT_FOUND'
  | 'CONFLICT_LOCK'
  | 'GEMINI_ERROR'
  | 'DRIVE_ERROR'
  | 'INTERNAL_ERROR';

export interface ApiError {
  code: ErrorCode | string;
  message: string;
  status?: number;
}

export interface ApiResponse<T> {
  ok: boolean;
  data: T | null;
  meta: {
    timestamp: string;
  };
  error: ApiError | null;
}

export interface PeriodRange {
  type: PeriodType;
  startDate: string | null;
  endDate: string | null;
  label: string;
}

export interface BootstrapData {
  settings: SettingsMap;
  members: Member[];
  closedMonths?: string[];
}

export interface BankInfo {
  bankBin: string;
  bankName: string;
  accountNo: string;
  accountName: string;
}

export interface BadmintonMonthlyDueItem {
  due_id: string;
  month: string;
  member_id: string;
  member_name: string;
  amount: number;
  base_amount?: number;
  credit_amount?: number;
  credit_note?: string;
  is_new_member?: boolean;
  issued_at?: string;
  is_paid: boolean;
  paid_at: string;
  confirmed_by?: string;
  transferContent: string;
  vietQrUrl: string | null;
}

export interface BadmintonGuestDueItem {
  attendance_id: string;
  session_id: string;
  session_date: string;
  session_title: string;
  member_id: string;
  member_name: string;
  amount: number;
  transferContent: string;
  vietQrUrl: string | null;
}

export interface BadmintonAdhocDueItem {
  attendance_id: string;
  session_id: string;
  session_date: string;
  session_title: string;
  member_id: string;
  member_name: string;
  member_type_snapshot: MemberType;
  creditor_id: string;
  creditor_name: string;
  creditorBank: BankInfo | null;
  amount: number;
  transferContent: string;
  vietQrUrl: string | null;
}

export interface BadmintonDuesData {
  treasurerMemberId: string;
  treasurerBank: BankInfo | null;
  monthlyDues: BadmintonMonthlyDueItem[];
  paidMonthlyDues?: BadmintonMonthlyDueItem[];
  guestDues: BadmintonGuestDueItem[];
  adhocDues: BadmintonAdhocDueItem[];
  totalMonthlyUnpaid: number;
  totalGuestUnpaid: number;
  totalAdhocUnpaid: number;
  totalOutstanding: number;
  recentSettlements?: Settlement[];
}

export interface SimplifiedTransfer {
  fromMemberId: string;
  fromName: string;
  toMemberId: string;
  toName: string;
  amount: number;
  transferContent: string;
  toBank: BankInfo | null;
  vietQrUrl: string | null;
}

export interface NetBalanceItem {
  memberId: string;
  name: string;
  balance: number;
}

export interface DrinkingDebtsData {
  netBalances: NetBalanceItem[];
  simplifiedTransfers: SimplifiedTransfer[];
  unpaidAttendances: Attendance[];
  recentSettlements: Settlement[];
  unreconciledSettlements?: Settlement[];
  imbalanceAmount?: number;
  totalOutstanding: number;
}

export interface SeparatedDebtsData {
  treasurerMemberId: string;
  badminton: BadmintonDuesData;
  drinking: DrinkingDebtsData;
  manual?: ManualDebtsData;
}

export interface DashboardData {
  period: PeriodRange;
  currentMonth: string;
  badminton: {
    periodCost: number;
    monthlyBillCostInPeriod?: number;
    sessionCount: number;
    fixedSessionCount?: number;
    adhocSessionCount?: number;
    guestIncomeInMonth: number;
    carryIn: number;
    projectedCarryOut: number;
    unpaidTotal: number;
    monthlyBillIssued?: boolean;
    monthlyBillStatus?: MonthlyBillStatus;
    estimate?: number;
    billedTotal?: number;
    actualCost?: number;
    perMember?: number;
    paidMembersCount?: number;
    totalMembersCount?: number;
    reserveBalance?: number;
    operatingCashBalance?: number;
  };
  drinking: {
    periodCost: number;
    sessionCount: number;
    unpaidTotal: number;
  };
  recentSessions: Session[];
}

export interface SessionDetailData {
  session: Session;
  attendances: Attendance[];
  items: SessionItem[];
}

export interface MonthlyBillData {
  month: string;
  bill: MonthlyBill;
  dues: BadmintonMonthlyDueItem[];
  sessions: Session[];
  guestIncomeDetail: {
    paidCount: number;
    paidAmount: number;
    unpaidAmount: number;
  };
  suggestedEstimateFromSchedule: number;
  suggestedPrevOvertime?: number;
  prevMonthMemberIds?: string[];
  contributions?: ShuttleContributionItem[];
  prevMonthContributions?: ShuttleContributionItem[];
  fundTransactions?: ClubFundTransaction[];
  refundCredits?: ShuttleContributionItem[];
  fundSummary?: ClubFundSummary;
  reserveLedgerEntries?: FundLedgerEntry[];
}

export interface GuestStatSessionItem {
  attendanceId: string;
  sessionId: string;
  date: string;
  sessionType: SessionType;
  feeAmount: number;
  isPaid: boolean;
}

export interface GuestStatItem {
  memberId: string;
  name: string;
  sessionCount: number;
  dates: string[];
  totalFee: number;
  totalPaid: number;
  totalUnpaid: number;
  sessions: GuestStatSessionItem[];
}

export interface GuestStatsData {
  month: string;
  summary: {
    totalGuests: number;
    totalVisits: number;
    totalFee: number;
    totalPaid: number;
    totalUnpaid: number;
    collectedInMonthAmount?: number;
  };
  guests: GuestStatItem[];
}

export interface ScheduleData {
  month: string;
  days: ScheduleDay[];
}

export interface ScheduleBundleData {
  bootstrap: BootstrapData;
  schedule: ScheduleData;
  sessions?: Session[];
}

export interface AllDataResponse {
  bootstrap: BootstrapData;
  dashboard: DashboardData;
  sessions: Session[];
  debts: SeparatedDebtsData;
  schedule: ScheduleData;
  monthlyBill: MonthlyBillData;
  guestStats: GuestStatsData;
  fundLedger?: FundLedgerEntry[];
}

// ============================================================================
// 3. CLIENT-SIDE DEBT SIMPLIFIER (CHỈ DÙNG CHO ĂN NHẬU)
// ============================================================================

export interface DebtBreakdownSession {
  attendanceId: string;
  sessionId: string;
  sessionDate: string;
  sessionTitle: string;
  sessionType: 'DRINKING';
  amount: number; // > 0 số tiền phải trả của người nợ ở buổi đó
  contributedAmount: number;
  perPersonAmount: number;
  payerName?: string;
}

export interface SimplifiedTransferDetail {
  fromMember: Member;
  toMember: Member;
  amount: number;
  transferContent: string;
  vietQrUrl: string | null;
  breakdownSessions: DebtBreakdownSession[];
  isSplitFromMultipleTransfers?: boolean;
}

export interface SimplifiedDebtResult {
  netBalances: NetBalanceItem[];
  transfers: SimplifiedTransferDetail[];
  totalOutstanding: number;
  imbalanceAmount?: number;
}

// ============================================================================
// 4. EDITOR AUTH, AI & WRITE PAYLOADS
// ============================================================================

export interface VerifyEditorResponse {
  authorized: boolean;
  isEditor?: boolean;
  isClubMember?: boolean;
  email: string;
  name: string;
  role: EditorRole;
  linkedMemberId?: string;
}

export interface ParseBillAIResponse {
  receipt_drive_id: string;
  receipt_url: string;
  direct_url?: string;
  thumbnail_url?: string;
  folder_name?: string;
  total_amount: number;
  items_summary: string;
  suggested_title: string;
}

export interface QuickNewGuestInput {
  name: string;
  aliases?: string;
  paidImmediately?: boolean;
}

export interface SessionItemInput {
  member_id: string;
  kind: SessionItemKind;
  item_name: string;
  amount: number;
}

export interface CreateSessionPayload {
  date: string;
  type: SessionType;
  title: string;
  totalAmount: number;
  guestFee?: number;
  payerId?: string;
  receiptDriveId?: string;
  receiptUrl?: string;
  receiptSummary?: string;
  note?: string;
  attendeeIds: string[];
  paidImmediatelyMemberIds?: string[];
  new_guests?: Array<string | QuickNewGuestInput>;
  // Chi phí cầu lông
  courtAmount?: number;
  shuttleQty?: number;
  shuttleAmount?: number;
  otherAmount?: number;
  costDetail?: BadmintonCostDetail;
  planId?: string;
  billingMode?: BadmintonBillingMode;
  shuttleSource?: ShuttleSource;
  // Ăn nhậu góp món
  venueType?: DrinkingVenueType;
  items?: SessionItemInput[];
}

export interface UpdateSessionPayload extends CreateSessionPayload {
  sessionId: string;
}

export interface CreateSessionResponse {
  session: Session;
  createdMembers: Member[];
  attendances: Attendance[];
  items?: SessionItem[];
}

export interface ConfirmPaymentPayload {
  category: SessionType;
  mode?: 'SIMPLIFIED_TRANSFER' | 'ITEMS';
  fromMemberId: string;
  toMemberId: string;
  amount?: number;
  attendanceIds?: string[];
  method: PaymentMethod;
  transferContent?: string;
  note?: string;
}

export interface ConfirmPaymentResponse {
  settlement: Settlement;
  updatedDebts: SeparatedDebtsData;
}

export interface GenerateSchedulePayload {
  month: string; // YYYY-MM
  weekdays: number[]; // 1=T2 .. 6=T7, 0=CN
  startTime: string;
  endTime: string;
  courts: number;
  plannedMemberIds: string[];
  fromDate?: string;
  note?: string;
}

export interface UpdateScheduleDayPayload {
  operation: 'UPSERT' | 'DELETE';
  planId?: string;
  date: string;
  startTime?: string;
  endTime?: string;
  courts?: number;
  plannedMemberIds?: string[];
  status?: ScheduleStatus;
  note?: string;
}

export interface IssueMonthlyBillScheduleConfig {
  weekdays: number[];
  startTime: string;
  endTime: string;
  courts: number;
  fromDate?: string;
}

export interface IssueMonthlyBillPayload {
  month: string;
  estimate: number;
  memberIds: string[];
  newMemberIds?: string[];
  courtFee?: number;
  shuttleTubeQty?: number;
  shuttleTubePrice?: number;
  shuttleTubeAmount?: number;
  prevOvertimeFee?: number;
  carryIn?: number;
  appliedCredits?: ShuttleContributionItem[];
  billDetail?: MonthlyBillDetail;
  syncMemberTypes?: boolean;
  scheduleConfig?: IssueMonthlyBillScheduleConfig;
}

export interface SaveMonthlyContributionsPayload {
  month: string;
  contributions: Array<{
    id?: string;
    member_id: string;
    member_name?: string;
    tube_qty: number;
    unit_price: number;
    amount?: number;
    contribution_timing?: ShuttleContributionTiming;
    settlement_mode?: ShuttleContributionSettlementMode;
    note?: string;
    created_at?: string;
  }>;
}

export interface SaveMonthlyFundTransactionsPayload {
  month: string;
  transactions: Array<{
    id?: string;
    date: string;
    type: FundTransactionType;
    category: FundTransactionCategory;
    amount: number;
    note: string;
    fund_id?: FundAccountId;
    entry_type?: FundLedgerEntryType;
    shuttle_qty_delta?: number;
    shuttle_unit_price?: number;
    member_id?: string;
    created_at?: string;
  }>;
}

export interface TransferFundsPayload {
  date: string;
  month?: string;
  fromFundId: FundAccountId;
  toFundId: FundAccountId;
  amount: number;
  note: string;
}

export interface MarkDuePaidPayload {
  dueId: string;
  isPaid?: boolean;
}

export interface CloseMonthPayload {
  month: string;
  actualCostOverride?: number | null;
  carryOutOverride?: number | null;
  transferToReserve?: number;
}

export interface UpdateMonthlyBillChecklistPayload {
  month: string;
  venuePaid?: boolean;
  venuePaidAmount?: number;
  shuttleStockPurchased?: boolean;
  shuttleTubeQty?: number;
  shuttlesPerTube?: number;
  shuttleStockAmount?: number;
  date?: string;
  note?: string;
}

export interface UpsertMemberPayload {
  memberId?: string | null;
  name: string;
  aliases?: string;
  type: MemberType;
  phone?: string;
  bankBin?: string;
  bankName?: string;
  accountNo?: string;
  accountName?: string;
  billingPayerId?: string;
  isActive?: boolean;
}

export interface UpdateSettingsPayload {
  settings: Partial<Record<string, string | number>>;
}

export interface ManageEditorsPayload {
  operation: 'UPSERT' | 'TOGGLE_ACTIVE' | 'DELETE';
  email: string;
  name?: string;
  role?: EditorRole;
  isActive?: boolean;
}

export interface EditorSessionState {
  idToken: string;
  editor: VerifyEditorResponse;
  exp: number;
}

export type ResetAccountingMode = 'BY_PERIOD' | 'FULL_GOLIVE';

export interface ResetAccountingPayload {
  mode: ResetAccountingMode;
  startDate?: string | null; // YYYY-MM-DD (dùng cho BY_PERIOD)
  endDate?: string | null;   // YYYY-MM-DD (dùng cho BY_PERIOD)
  includeSchedule?: boolean;
  openingDate?: string;      // YYYY-MM-DD (dùng cho FULL_GOLIVE, VD '2027-01-01')
  openingOperatingCash?: number;
  openingReserveBalance?: number;
  openingDrinkingBalance?: number;
  openingShuttleTubes?: number;
  openingShuttlePieces?: number;
  openingShuttleTubePrice?: number;
  openingShuttleDeductCash?: boolean;
}

export interface ResetAccountingResult {
  deletedCounts: Record<string, number>;
  createdOpeningEntries: number;
  openingMonth?: string;
}

export interface UpsertManualDebtPayload {
  debtId?: string;
  date: string;
  memberId: string;
  title: string;
  targetType: ManualDebtTargetType;
  fundId?: FundAccountId | '';
  creditorId?: string;
  direction?: ManualDebtDirection;
  amount: number;
  note?: string;
}

export interface MarkManualDebtPaidPayload {
  debtId: string;
  isPaid?: boolean;
  method?: PaymentMethod;
  paidDate?: string;
}

export interface UpdateMonthlyDuePayload {
  dueId: string;
  amount: number;
  issuedAt?: string;
  creditNote?: string;
  isPaid?: boolean;
  paidAt?: string;
}

export interface UpdateAttendanceDebtPayload {
  attendanceId: string;
  feeAmount?: number;
  contributedAmount?: number;
  netAmount?: number;
  sessionDate?: string;
  creditorId?: string;
  note?: string;
  autoBalanceCreditor?: boolean;
  isPaid?: boolean;
}
