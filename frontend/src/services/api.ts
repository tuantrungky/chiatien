/**
 * api.ts
 * Facade điều phối các API Đọc/Ghi tới đúng DataProvider đang hoạt động
 * (Firebase Firestore | Google Sheets GAS | Mock Demo), giữ nguyên 100% chữ ký hàm cho toàn bộ UI.
 * Tải động (dynamic import) firebaseProvider & mockProvider để giảm kích thước bundle khởi đầu.
 */

import type {
  AllDataResponse,
  AllowedEmailRecord,
  Attendance,
  BootstrapData,
  CloseMonthPayload,
  ClubInviteConfig,
  ConfirmPaymentPayload,
  ConfirmPaymentResponse,
  CreateSessionPayload,
  CreateSessionResponse,
  Editor,
  GenerateSchedulePayload,
  GuestStatsData,
  IssueMonthlyBillPayload,
  ManageEditorsPayload,
  ManualDebt,
  MarkDuePaidPayload,
  MarkManualDebtPaidPayload,
  Member,
  MemberPrivateRecord,
  MonthlyBillData,
  ParseBillAIResponse,
  PeriodType,
  ResetAccountingPayload,
  ResetAccountingResult,
  SaveMonthlyContributionsPayload,
  SaveMonthlyFundTransactionsPayload,
  ScheduleBundleData,
  ScheduleData,
  SeparatedDebtsData,
  Session,
  SessionDetailData,
  SettingsMap,
  TransferFundsPayload,
  UpdateAttendanceDebtPayload,
  UpdateMonthlyBillChecklistPayload,
  UpdateMonthlyDuePayload,
  UpdateScheduleDayPayload,
  UpdateSessionPayload,
  UpdateSettingsPayload,
  UpsertManualDebtPayload,
  UpsertMemberPayload,
  VerifyEditorResponse,
} from '../types';
import { getActiveProviderMode } from './providerRegistry';
import { gasProvider } from './providers/gasProvider';
import {
  ApiClientError,
  type ClubDataset,
  type DataProvider,
  type DbProviderMode,
} from './providers/types';

export { ApiClientError };
export type { DbProviderMode };

export const IS_MOCK_MODE = getActiveProviderMode() === 'mock';

export function isMockMode(): boolean {
  return getActiveProviderMode() === 'mock';
}

let firebaseProviderPromise: Promise<DataProvider> | null = null;
let mockProviderPromise: Promise<DataProvider> | null = null;

async function resolveProvider(
  mode: DbProviderMode = getActiveProviderMode()
): Promise<DataProvider> {
  if (mode === 'firebase') {
    if (!firebaseProviderPromise) {
      firebaseProviderPromise = import('./providers/firebaseProvider').then(
        (m) => m.firebaseProvider
      );
    }
    return firebaseProviderPromise;
  }
  if (mode === 'mock') {
    if (!mockProviderPromise) {
      mockProviderPromise = import('./providers/mockProvider').then((m) => m.mockProvider);
    }
    return mockProviderPromise;
  }
  return gasProvider;
}

export function getActiveProvider(
  mode: DbProviderMode = getActiveProviderMode()
): Promise<DataProvider> {
  return resolveProvider(mode);
}

export function subscribeClubChanges(onRevision: (rev: number) => void): () => void {
  if (getActiveProviderMode() !== 'firebase') return () => {};
  let disposed = false;
  let unsubscribeInner: (() => void) | null = null;

  void resolveProvider('firebase')
    .then((provider) => {
      if (disposed || !provider.subscribeChanges) return;
      unsubscribeInner = provider.subscribeChanges(onRevision);
    })
    .catch(() => {
      // Ignore lazy-load failure for optional realtime listener
    });

  return () => {
    disposed = true;
    if (unsubscribeInner) {
      unsubscribeInner();
      unsubscribeInner = null;
    }
  };
}

// ============================================================================
// PUBLIC READ APIs (Viewer)
// ============================================================================

export async function fetchAllData(
  periodType: PeriodType = 'MONTH',
  refDate?: string,
  month?: string
): Promise<AllDataResponse> {
  return (await resolveProvider()).fetchAllData(periodType, refDate, month);
}

export async function fetchBootstrap(): Promise<BootstrapData> {
  return (await resolveProvider()).fetchBootstrap();
}

export async function fetchScheduleBundle(
  month: string,
  options?: { includeSessions?: boolean }
): Promise<ScheduleBundleData> {
  return (await resolveProvider()).fetchScheduleBundle(month, options);
}

export async function fetchSessionDetail(sessionId: string): Promise<SessionDetailData> {
  return (await resolveProvider()).fetchSessionDetail(sessionId);
}

export async function fetchSchedule(month: string): Promise<ScheduleData> {
  return (await resolveProvider()).fetchSchedule(month);
}

export async function fetchMonthlyBill(month: string): Promise<MonthlyBillData> {
  return (await resolveProvider()).fetchMonthlyBill(month);
}

export async function fetchGuestStats(month: string): Promise<GuestStatsData> {
  return (await resolveProvider()).fetchGuestStats(month);
}

export async function fetchDebts(): Promise<SeparatedDebtsData> {
  return (await resolveProvider()).fetchDebts();
}

// ============================================================================
// EDITOR AUTH, AI & WRITE APIs
// ============================================================================

export async function verifyEditor(idToken: string): Promise<VerifyEditorResponse> {
  return (await resolveProvider()).verifyEditor(idToken);
}

export async function linkMemberEmail(
  idToken: string,
  memberId: string
): Promise<{ linkedMemberId: string; email: string }> {
  return (await resolveProvider()).linkMemberEmail(idToken, memberId);
}

export async function undoSettlement(
  idToken: string,
  settlementId: string
): Promise<{ undoneSettlementId: string; updatedDebts: SeparatedDebtsData }> {
  return (await resolveProvider()).undoSettlement(idToken, settlementId);
}

export async function upsertManualDebt(
  idToken: string,
  payload: UpsertManualDebtPayload
): Promise<{ debt: ManualDebt; debts: SeparatedDebtsData }> {
  return (await resolveProvider()).upsertManualDebt(idToken, payload);
}

export async function deleteManualDebt(
  idToken: string,
  debtId: string
): Promise<{ deletedDebtId: string; debts: SeparatedDebtsData }> {
  return (await resolveProvider()).deleteManualDebt(idToken, debtId);
}

export async function markManualDebtPaid(
  idToken: string,
  payload: MarkManualDebtPaidPayload
): Promise<{ debt: ManualDebt; debts: SeparatedDebtsData }> {
  return (await resolveProvider()).markManualDebtPaid(idToken, payload);
}

export async function updateMonthlyDue(
  idToken: string,
  payload: UpdateMonthlyDuePayload
): Promise<{ monthlyBill: MonthlyBillData; debts: SeparatedDebtsData }> {
  return (await resolveProvider()).updateMonthlyDue(idToken, payload);
}

export async function deleteMonthlyDue(
  idToken: string,
  dueId: string
): Promise<{ deletedDueId: string; monthlyBill: MonthlyBillData; debts: SeparatedDebtsData }> {
  return (await resolveProvider()).deleteMonthlyDue(idToken, dueId);
}

export async function updateAttendanceDebt(
  idToken: string,
  payload: UpdateAttendanceDebtPayload
): Promise<{ attendance: Attendance; debts: SeparatedDebtsData }> {
  return (await resolveProvider()).updateAttendanceDebt(idToken, payload);
}

export async function parseBillAI(
  idToken: string,
  payload: { base64Image: string; mimeType: string; sessionDate?: string }
): Promise<ParseBillAIResponse> {
  return (await resolveProvider()).parseBillAI(idToken, payload);
}

export async function createSession(
  idToken: string,
  payload: CreateSessionPayload
): Promise<CreateSessionResponse> {
  return (await resolveProvider()).createSession(idToken, payload);
}

export async function updateSession(
  idToken: string,
  payload: UpdateSessionPayload
): Promise<{ session: Session }> {
  return (await resolveProvider()).updateSession(idToken, payload);
}

export async function deleteSession(
  idToken: string,
  sessionId: string
): Promise<{ deletedSessionId: string }> {
  return (await resolveProvider()).deleteSession(idToken, sessionId);
}

export async function confirmPayment(
  idToken: string,
  payload: ConfirmPaymentPayload
): Promise<ConfirmPaymentResponse> {
  return (await resolveProvider()).confirmPayment(idToken, payload);
}

export async function generateSchedule(
  idToken: string,
  payload: GenerateSchedulePayload
): Promise<ScheduleData> {
  return (await resolveProvider()).generateSchedule(idToken, payload);
}

export async function updateScheduleDay(
  idToken: string,
  payload: UpdateScheduleDayPayload
): Promise<{ schedule?: ScheduleData; deletedPlanId?: string }> {
  return (await resolveProvider()).updateScheduleDay(idToken, payload);
}

export async function issueMonthlyBill(
  idToken: string,
  payload: IssueMonthlyBillPayload
): Promise<MonthlyBillData> {
  return (await resolveProvider()).issueMonthlyBill(idToken, payload);
}

export async function saveMonthlyContributions(
  idToken: string,
  payload: SaveMonthlyContributionsPayload
): Promise<MonthlyBillData> {
  return (await resolveProvider()).saveMonthlyContributions(idToken, payload);
}

export async function saveMonthlyFundTransactions(
  idToken: string,
  payload: SaveMonthlyFundTransactionsPayload
): Promise<MonthlyBillData> {
  return (await resolveProvider()).saveMonthlyFundTransactions(idToken, payload);
}

export async function transferBetweenFunds(
  idToken: string,
  payload: TransferFundsPayload
): Promise<MonthlyBillData> {
  return (await resolveProvider()).transferBetweenFunds(idToken, payload);
}

export async function deleteFundLedgerEntry(
  idToken: string,
  entryId: string,
  month?: string
): Promise<MonthlyBillData> {
  return (await resolveProvider()).deleteFundLedgerEntry(idToken, entryId, month);
}

export async function markDuePaid(
  idToken: string,
  payload: MarkDuePaidPayload
): Promise<{ monthlyBill: MonthlyBillData; debts: SeparatedDebtsData }> {
  return (await resolveProvider()).markDuePaid(idToken, payload);
}

export async function closeMonth(
  idToken: string,
  payload: CloseMonthPayload
): Promise<MonthlyBillData> {
  return (await resolveProvider()).closeMonth(idToken, payload);
}

export async function updateMonthlyBillChecklist(
  idToken: string,
  payload: UpdateMonthlyBillChecklistPayload
): Promise<MonthlyBillData> {
  return (await resolveProvider()).updateMonthlyBillChecklist(idToken, payload);
}

export async function upsertMember(
  idToken: string,
  payload: UpsertMemberPayload
): Promise<{ member: Member }> {
  return (await resolveProvider()).upsertMember(idToken, payload);
}

export async function fetchMembersPrivate(idToken: string): Promise<MemberPrivateRecord[]> {
  return (await resolveProvider()).fetchMembersPrivate(idToken);
}

export async function updateSettings(
  idToken: string,
  payload: UpdateSettingsPayload
): Promise<{ settings: SettingsMap }> {
  return (await resolveProvider()).updateSettings(idToken, payload);
}

export async function fetchEditors(idToken: string): Promise<Editor[]> {
  return (await resolveProvider()).fetchEditors(idToken);
}

export async function manageEditors(
  idToken: string,
  payload: ManageEditorsPayload
): Promise<Editor[]> {
  return (await resolveProvider()).manageEditors(idToken, payload);
}

// ============================================================================
// CLUB SECURITY (WHITELIST + INVITE CODE — FIREBASE & MOCK)
// ============================================================================

let mockAllowedEmailsState: AllowedEmailRecord[] = [
  {
    email: 'admin.demo@example.com',
    name: 'Tuấn (Mock)',
    is_active: true,
    joined_via: 'ADMIN',
    added_by: 'admin.demo@example.com',
    added_at: '2026-01-01T00:00:00+07:00',
  },
  {
    email: 'member.demo@example.com',
    name: 'Thành viên Demo',
    is_active: true,
    joined_via: 'INVITE_CODE',
    added_at: '2026-01-02T00:00:00+07:00',
  },
];

let mockInviteConfigState: ClubInviteConfig = {
  code: 'CAULONG2026',
  enabled: true,
  updated_at: '2026-01-01T00:00:00+07:00',
  updated_by: 'admin.demo@example.com',
};

async function loadFirebaseSecurityModule() {
  if (getActiveProviderMode() !== 'firebase') {
    throw new ApiClientError(
      'BAD_REQUEST',
      'Quản lý Whitelist và Mã mời CLB chỉ hỗ trợ trên backend Firebase.',
      400
    );
  }
  return import('./providers/firebaseProvider');
}

export async function redeemClubInviteCode(
  idToken: string,
  code: string
): Promise<VerifyEditorResponse> {
  if (getActiveProviderMode() === 'mock') {
    if (!mockInviteConfigState.enabled || code.trim() !== mockInviteConfigState.code) {
      throw new ApiClientError('FORBIDDEN', 'Mã mời CLB không đúng hoặc đang bị tắt.', 403);
    }
    return {
      authorized: true,
      isEditor: false,
      isClubMember: true,
      email: 'member.demo@example.com',
      name: 'Thành viên Demo',
      role: 'MEMBER',
    };
  }
  const mod = await loadFirebaseSecurityModule();
  return mod.redeemClubInviteCode(idToken, code);
}

export async function fetchAllowedEmails(idToken: string): Promise<AllowedEmailRecord[]> {
  if (getActiveProviderMode() === 'mock') {
    return [...mockAllowedEmailsState].sort((a, b) => a.email.localeCompare(b.email));
  }
  const mod = await loadFirebaseSecurityModule();
  return mod.fetchAllowedEmails(idToken);
}

export async function upsertAllowedEmail(
  idToken: string,
  payload: { email: string; name?: string; isActive?: boolean }
): Promise<AllowedEmailRecord[]> {
  if (getActiveProviderMode() === 'mock') {
    const email = payload.email.trim().toLowerCase();
    const idx = mockAllowedEmailsState.findIndex((x) => x.email === email);
    const next: AllowedEmailRecord = {
      email,
      name: (payload.name || mockAllowedEmailsState[idx]?.name || email.split('@')[0]).trim(),
      is_active: payload.isActive ?? true,
      joined_via: mockAllowedEmailsState[idx]?.joined_via || 'ADMIN',
      added_by: 'admin.demo@example.com',
      added_at: mockAllowedEmailsState[idx]?.added_at || new Date().toISOString(),
    };
    if (idx >= 0) mockAllowedEmailsState[idx] = next;
    else mockAllowedEmailsState.push(next);
    return [...mockAllowedEmailsState].sort((a, b) => a.email.localeCompare(b.email));
  }
  const mod = await loadFirebaseSecurityModule();
  return mod.upsertAllowedEmail(idToken, payload);
}

export async function deleteAllowedEmail(
  idToken: string,
  email: string
): Promise<AllowedEmailRecord[]> {
  if (getActiveProviderMode() === 'mock') {
    const clean = email.trim().toLowerCase();
    mockAllowedEmailsState = mockAllowedEmailsState.filter((x) => x.email !== clean);
    return [...mockAllowedEmailsState].sort((a, b) => a.email.localeCompare(b.email));
  }
  const mod = await loadFirebaseSecurityModule();
  return mod.deleteAllowedEmail(idToken, email);
}

export async function syncAllowedEmailsFromMembersAndEditors(
  idToken: string
): Promise<{ added: number; total: number; list: AllowedEmailRecord[] }> {
  if (getActiveProviderMode() === 'mock') {
    return {
      added: 0,
      total: mockAllowedEmailsState.length,
      list: [...mockAllowedEmailsState].sort((a, b) => a.email.localeCompare(b.email)),
    };
  }
  const mod = await loadFirebaseSecurityModule();
  return mod.syncAllowedEmailsFromMembersAndEditors(idToken);
}

export async function fetchClubInviteConfig(idToken: string): Promise<ClubInviteConfig | null> {
  if (getActiveProviderMode() === 'mock') {
    return { ...mockInviteConfigState };
  }
  const mod = await loadFirebaseSecurityModule();
  return mod.fetchClubInviteConfig(idToken);
}

export async function saveClubInviteConfig(
  idToken: string,
  payload: { code: string; enabled: boolean }
): Promise<ClubInviteConfig> {
  if (getActiveProviderMode() === 'mock') {
    mockInviteConfigState = {
      code: payload.code.trim(),
      enabled: payload.enabled,
      updated_at: new Date().toISOString(),
      updated_by: 'admin.demo@example.com',
    };
    return { ...mockInviteConfigState };
  }
  const mod = await loadFirebaseSecurityModule();
  return mod.saveClubInviteConfig(idToken, payload);
}

export async function fetchExportDataset(): Promise<ClubDataset> {
  const mode = getActiveProviderMode();
  if (mode === 'firebase') {
    const mod = await import('./providers/firebaseProvider');
    return mod.fetchFullExportDataset();
  }
  if (mode === 'mock') {
    const mod = await import('./providers/mockProvider');
    return mod.fetchMockExportDataset();
  }
  throw new ApiClientError(
    'BAD_REQUEST',
    'Xuất Excel toàn bộ dữ liệu chỉ hỗ trợ trên backend Firebase hoặc Mock.',
    400
  );
}

export async function resetAccountingData(
  idToken: string,
  payload: ResetAccountingPayload
): Promise<ResetAccountingResult> {
  const mode = getActiveProviderMode();
  if (mode === 'firebase') {
    const mod = await import('./providers/firebaseProvider');
    return mod.resetAccountingDataOnFirestore(idToken, payload);
  }
  if (mode === 'mock') {
    const mod = await import('./providers/mockProvider');
    return mod.resetMockAccountingData(idToken, payload);
  }
  throw new ApiClientError(
    'BAD_REQUEST',
    'Chức năng Reset dữ liệu kế toán chỉ hỗ trợ trên backend Firebase hoặc Mock.',
    400
  );
}
