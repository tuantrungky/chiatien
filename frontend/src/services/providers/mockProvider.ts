import type {
  AllDataResponse,
  Attendance,
  BootstrapData,
  CloseMonthPayload,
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
} from '../../types';
import { trackWrite } from '../../utils/writeTracker';
import {
  applyMutationPlanToDataset,
  buildAllData,
  buildDebtsData,
  buildGuestStatsData,
  buildMonthlyBillData,
  buildScheduleBundleData,
  buildScheduleData,
  buildSessionDetail,
  planCloseMonth,
  planConfirmPayment,
  planCreateSession,
  planDeleteFundLedgerEntry,
  planDeleteManualDebt,
  planDeleteMonthlyDue,
  planDeleteSession,
  planGenerateSchedule,
  planIssueMonthlyBill,
  planLinkMemberEmail,
  planManageEditors,
  planMarkDuePaid,
  planMarkManualDebtPaid,
  planResetAccounting,
  planSaveMonthlyContributions,
  planSaveMonthlyFundTransactions,
  planTransferBetweenFunds,
  planUndoSettlement,
  planUpdateAttendanceDebt,
  planUpdateMonthlyBillChecklist,
  planUpdateMonthlyDue,
  planUpdateScheduleDay,
  planUpdateSession,
  planUpdateSettings,
  planUpsertManualDebt,
  planUpsertMember,
} from '../domainEngine';
import {
  initialMockAttendances,
  initialMockEditors,
  initialMockFundLedger,
  initialMockMembers,
  initialMockMonthlyBills,
  initialMockMonthlyDues,
  initialMockSchedule,
  initialMockSessionItems,
  initialMockSessions,
  initialMockSettings,
  initialMockSettlements,
} from '../mockData';
import type { ClubDataset, DataProvider } from './types';

function toPublicMembers(members: Member[], membersPrivate?: MemberPrivateRecord[]): Member[] {
  const privById = new Map((membersPrivate || []).map((p) => [p.member_id, p]));
  return members.map((m) => {
    const priv = privById.get(m.member_id);
    const { phone: _p, email: _e, ...rest } = m;
    return {
      ...rest,
      has_email: Boolean(priv?.email || m.email || m.has_email),
    };
  });
}

function buildInitialMockDataset(): ClubDataset {
  const membersRaw = structuredClone(initialMockMembers);
  return {
    settings: { ...initialMockSettings },
    members: toPublicMembers(membersRaw),
    members_private: membersRaw.map((m) => ({
      member_id: m.member_id,
      phone: m.phone || '',
      email: (m.email || '').toLowerCase(),
      updated_at: m.updated_at,
    })),
    schedule: structuredClone(initialMockSchedule),
    sessions: structuredClone(initialMockSessions),
    session_items: structuredClone(initialMockSessionItems),
    attendance: structuredClone(initialMockAttendances),
    monthly_bills: structuredClone(initialMockMonthlyBills),
    monthly_dues: structuredClone(initialMockMonthlyDues),
    settlements: structuredClone(initialMockSettlements),
    fund_ledger: structuredClone(initialMockFundLedger),
    manual_debts: [],
    editors: structuredClone(initialMockEditors),
  };
}

let mockDataset: ClubDataset = buildInitialMockDataset();

export function resetMockDatasetForTest(): void {
  mockDataset = buildInitialMockDataset();
}

function mockDelay<T>(value: T, ms = 120): Promise<T> {
  return new Promise((resolve) => setTimeout(() => resolve(value), ms));
}

function mockWriteDelay<T>(action: string, value: T, ms = 260): Promise<T> {
  return trackWrite(action, () => mockDelay(value, ms));
}

function resolveMockActor(idToken: string): { email: string; role: 'ADMIN' | 'EDITOR' | 'MEMBER' } {
  if (idToken === 'MOCK_MEMBER_ID_TOKEN') {
    return { email: 'member.demo@example.com', role: 'MEMBER' };
  }
  if (idToken === 'MOCK_EDITOR_ID_TOKEN') {
    return { email: 'editor.demo@example.com', role: 'EDITOR' };
  }
  return { email: 'admin.demo@example.com', role: 'ADMIN' };
}

function assertMockAdmin(idToken: string): { email: string; role: 'ADMIN' } {
  const actor = resolveMockActor(idToken);
  if (actor.role !== 'ADMIN') {
    throw new Error('FORBIDDEN: Chỉ ADMIN mới có quyền thao tác module này.');
  }
  return { email: actor.email, role: 'ADMIN' };
}

function assertMockScheduleEditor(idToken: string): { email: string; role: 'ADMIN' | 'EDITOR' } {
  const actor = resolveMockActor(idToken);
  if (actor.role !== 'ADMIN' && actor.role !== 'EDITOR') {
    throw new Error('FORBIDDEN: Chỉ Editor hoặc Admin mới được chỉnh sửa lịch.');
  }
  return { email: actor.email, role: actor.role };
}

export const mockProvider: DataProvider = {
  mode: 'mock',

  fetchAllData(periodType: PeriodType = 'MONTH', refDate?: string, month?: string): Promise<AllDataResponse> {
    const res = buildAllData(mockDataset, periodType, refDate, month);
    return mockDelay({
      ...res,
      bootstrap: {
        ...res.bootstrap,
        members: toPublicMembers(res.bootstrap.members, mockDataset.members_private),
      },
    });
  },

  fetchBootstrap(): Promise<BootstrapData> {
    return mockDelay({
      settings: { ...mockDataset.settings },
      members: toPublicMembers(mockDataset.members, mockDataset.members_private),
    });
  },

  fetchScheduleBundle(
    month: string,
    options?: { includeSessions?: boolean }
  ): Promise<ScheduleBundleData> {
    const res = buildScheduleBundleData(mockDataset, month, Boolean(options?.includeSessions));
    return mockDelay({
      ...res,
      bootstrap: {
        ...res.bootstrap,
        members: toPublicMembers(res.bootstrap.members, mockDataset.members_private),
      },
    });
  },

  fetchSessionDetail(sessionId: string): Promise<SessionDetailData> {
    return mockDelay(buildSessionDetail(mockDataset, sessionId));
  },

  fetchSchedule(month: string): Promise<ScheduleData> {
    return mockDelay(buildScheduleData(mockDataset, month));
  },

  fetchMonthlyBill(month: string): Promise<MonthlyBillData> {
    return mockDelay(buildMonthlyBillData(mockDataset, month));
  },

  fetchGuestStats(month: string): Promise<GuestStatsData> {
    return mockDelay(buildGuestStatsData(mockDataset, month));
  },

  fetchDebts(): Promise<SeparatedDebtsData> {
    return mockDelay(buildDebtsData(mockDataset));
  },

  verifyEditor(idToken: string): Promise<VerifyEditorResponse> {
    if (idToken === 'MOCK_MEMBER_ID_TOKEN') {
      const priv = (mockDataset.members_private || []).find(
        (p) => p.email === 'member.demo@example.com'
      );
      const linked = priv
        ? mockDataset.members.find((m) => m.member_id === priv.member_id)
        : mockDataset.members.find((m) => m.email === 'member.demo@example.com');
      return mockDelay({
        authorized: true,
        isEditor: false,
        isClubMember: true,
        email: 'member.demo@example.com',
        name: linked?.name || 'Thành viên Demo',
        role: 'MEMBER',
        linkedMemberId: linked?.member_id,
      });
    }
    if (idToken === 'MOCK_EDITOR_ID_TOKEN') {
      return mockDelay({
        authorized: true,
        isEditor: true,
        isClubMember: true,
        email: 'editor.demo@example.com',
        name: 'Biên tập Lịch (Mock)',
        role: 'EDITOR',
        linkedMemberId: 'MEM_003',
      });
    }
    return mockDelay({
      authorized: true,
      isEditor: true,
      isClubMember: true,
      email: 'admin.demo@example.com',
      name: 'Tuấn (Mock)',
      role: 'ADMIN',
      linkedMemberId: 'MEM_002',
    });
  },

  linkMemberEmail(idToken: string, memberId: string): Promise<{ linkedMemberId: string; email: string }> {
    const actor = resolveMockActor(idToken);
    const plan = planLinkMemberEmail(mockDataset, memberId, actor.email);
    mockDataset = applyMutationPlanToDataset(mockDataset, plan);
    return mockWriteDelay('linkMemberEmail', plan.result);
  },

  parseBillAI(
    _idToken: string,
    _payload: { base64Image: string; mimeType: string; sessionDate?: string }
  ): Promise<ParseBillAIResponse> {
    return mockWriteDelay(
      'parseBillAI',
      {
        receipt_drive_id: 'MOCK_FILE_ID',
        receipt_url: 'https://drive.google.com',
        total_amount: 640000,
        items_summary: 'Lẩu gà lá é (1), Gà nướng (1), Bia Tiger (10)',
        suggested_title: 'Nhậu Quán Lẩu Gà',
      },
      350
    );
  },

  createSession(idToken: string, payload: CreateSessionPayload): Promise<CreateSessionResponse> {
    const actor = assertMockScheduleEditor(idToken);
    const plan = planCreateSession(mockDataset, payload, actor.email);
    mockDataset = applyMutationPlanToDataset(mockDataset, plan);
    return mockWriteDelay('createSession', plan.result);
  },

  updateSession(idToken: string, payload: UpdateSessionPayload): Promise<{ session: Session }> {
    assertMockScheduleEditor(idToken);
    const plan = planUpdateSession(mockDataset, payload);
    mockDataset = applyMutationPlanToDataset(mockDataset, plan);
    return mockWriteDelay('updateSession', plan.result);
  },

  deleteSession(idToken: string, sessionId: string): Promise<{ deletedSessionId: string }> {
    assertMockAdmin(idToken);
    const plan = planDeleteSession(mockDataset, sessionId);
    mockDataset = applyMutationPlanToDataset(mockDataset, plan);
    return mockWriteDelay('deleteSession', plan.result);
  },

  confirmPayment(idToken: string, payload: ConfirmPaymentPayload): Promise<ConfirmPaymentResponse> {
    const actor = assertMockAdmin(idToken);
    const plan = planConfirmPayment(mockDataset, payload, actor.email);
    mockDataset = applyMutationPlanToDataset(mockDataset, plan);
    return mockWriteDelay('confirmPayment', plan.result);
  },

  undoSettlement(
    idToken: string,
    settlementId: string
  ): Promise<{ undoneSettlementId: string; updatedDebts: SeparatedDebtsData }> {
    assertMockAdmin(idToken);
    const plan = planUndoSettlement(mockDataset, settlementId);
    mockDataset = applyMutationPlanToDataset(mockDataset, plan);
    return mockWriteDelay('undoSettlement', plan.result);
  },

  upsertManualDebt(
    idToken: string,
    payload: UpsertManualDebtPayload
  ): Promise<{ debt: ManualDebt; debts: SeparatedDebtsData }> {
    const actor = assertMockAdmin(idToken);
    const plan = planUpsertManualDebt(mockDataset, payload, actor.email);
    mockDataset = applyMutationPlanToDataset(mockDataset, plan);
    return mockWriteDelay('upsertManualDebt', plan.result);
  },

  deleteManualDebt(
    idToken: string,
    debtId: string
  ): Promise<{ deletedDebtId: string; debts: SeparatedDebtsData }> {
    assertMockAdmin(idToken);
    const plan = planDeleteManualDebt(mockDataset, debtId);
    mockDataset = applyMutationPlanToDataset(mockDataset, plan);
    return mockWriteDelay('deleteManualDebt', plan.result);
  },

  markManualDebtPaid(
    idToken: string,
    payload: MarkManualDebtPaidPayload
  ): Promise<{ debt: ManualDebt; debts: SeparatedDebtsData }> {
    const actor = assertMockAdmin(idToken);
    const plan = planMarkManualDebtPaid(mockDataset, payload, actor.email);
    mockDataset = applyMutationPlanToDataset(mockDataset, plan);
    return mockWriteDelay('markManualDebtPaid', plan.result);
  },

  updateMonthlyDue(
    idToken: string,
    payload: UpdateMonthlyDuePayload
  ): Promise<{ monthlyBill: MonthlyBillData; debts: SeparatedDebtsData }> {
    const actor = assertMockAdmin(idToken);
    const plan = planUpdateMonthlyDue(mockDataset, payload, actor.email);
    mockDataset = applyMutationPlanToDataset(mockDataset, plan);
    return mockWriteDelay('updateMonthlyDue', plan.result);
  },

  deleteMonthlyDue(
    idToken: string,
    dueId: string
  ): Promise<{ deletedDueId: string; monthlyBill: MonthlyBillData; debts: SeparatedDebtsData }> {
    assertMockAdmin(idToken);
    const plan = planDeleteMonthlyDue(mockDataset, dueId);
    mockDataset = applyMutationPlanToDataset(mockDataset, plan);
    return mockWriteDelay('deleteMonthlyDue', plan.result);
  },

  updateAttendanceDebt(
    idToken: string,
    payload: UpdateAttendanceDebtPayload
  ): Promise<{ attendance: Attendance; debts: SeparatedDebtsData }> {
    assertMockAdmin(idToken);
    const plan = planUpdateAttendanceDebt(mockDataset, payload);
    mockDataset = applyMutationPlanToDataset(mockDataset, plan);
    return mockWriteDelay('updateAttendanceDebt', plan.result);
  },

  generateSchedule(idToken: string, payload: GenerateSchedulePayload): Promise<ScheduleData> {
    assertMockScheduleEditor(idToken);
    const plan = planGenerateSchedule(mockDataset, payload);
    mockDataset = applyMutationPlanToDataset(mockDataset, plan);
    return mockWriteDelay('generateSchedule', plan.result);
  },

  updateScheduleDay(
    idToken: string,
    payload: UpdateScheduleDayPayload
  ): Promise<{ schedule?: ScheduleData; deletedPlanId?: string }> {
    assertMockScheduleEditor(idToken);
    const plan = planUpdateScheduleDay(mockDataset, payload);
    mockDataset = applyMutationPlanToDataset(mockDataset, plan);
    return mockWriteDelay('updateScheduleDay', plan.result);
  },

  issueMonthlyBill(idToken: string, payload: IssueMonthlyBillPayload): Promise<MonthlyBillData> {
    const actor = assertMockAdmin(idToken);
    const plan = planIssueMonthlyBill(mockDataset, payload, actor.email);
    mockDataset = applyMutationPlanToDataset(mockDataset, plan);
    return mockWriteDelay('issueMonthlyBill', plan.result);
  },

  saveMonthlyContributions(
    idToken: string,
    payload: SaveMonthlyContributionsPayload
  ): Promise<MonthlyBillData> {
    const actor = assertMockAdmin(idToken);
    const plan = planSaveMonthlyContributions(mockDataset, payload, actor.email);
    mockDataset = applyMutationPlanToDataset(mockDataset, plan);
    return mockWriteDelay('saveMonthlyContributions', plan.result);
  },

  saveMonthlyFundTransactions(
    idToken: string,
    payload: SaveMonthlyFundTransactionsPayload
  ): Promise<MonthlyBillData> {
    const actor = assertMockAdmin(idToken);
    const plan = planSaveMonthlyFundTransactions(mockDataset, payload, actor.email);
    mockDataset = applyMutationPlanToDataset(mockDataset, plan);
    return mockWriteDelay('saveMonthlyFundTransactions', plan.result);
  },

  transferBetweenFunds(
    idToken: string,
    payload: TransferFundsPayload
  ): Promise<MonthlyBillData> {
    const actor = assertMockAdmin(idToken);
    const plan = planTransferBetweenFunds(mockDataset, payload, actor.email);
    mockDataset = applyMutationPlanToDataset(mockDataset, plan);
    return mockWriteDelay('transferBetweenFunds', plan.result);
  },

  deleteFundLedgerEntry(
    idToken: string,
    entryId: string,
    month?: string
  ): Promise<MonthlyBillData> {
    assertMockAdmin(idToken);
    const plan = planDeleteFundLedgerEntry(mockDataset, entryId, month);
    mockDataset = applyMutationPlanToDataset(mockDataset, plan);
    return mockWriteDelay('deleteFundLedgerEntry', plan.result);
  },

  markDuePaid(
    idToken: string,
    payload: MarkDuePaidPayload
  ): Promise<{ monthlyBill: MonthlyBillData; debts: SeparatedDebtsData }> {
    const actor = assertMockAdmin(idToken);
    const plan = planMarkDuePaid(mockDataset, payload, actor.email);
    mockDataset = applyMutationPlanToDataset(mockDataset, plan);
    return mockWriteDelay('markDuePaid', plan.result);
  },

  closeMonth(idToken: string, payload: CloseMonthPayload): Promise<MonthlyBillData> {
    const actor = assertMockAdmin(idToken);
    const plan = planCloseMonth(mockDataset, payload, actor.email);
    mockDataset = applyMutationPlanToDataset(mockDataset, plan);
    return mockWriteDelay('closeMonth', plan.result);
  },

  updateMonthlyBillChecklist(
    idToken: string,
    payload: UpdateMonthlyBillChecklistPayload
  ): Promise<MonthlyBillData> {
    const actor = assertMockAdmin(idToken);
    const plan = planUpdateMonthlyBillChecklist(mockDataset, payload, actor.email);
    mockDataset = applyMutationPlanToDataset(mockDataset, plan);
    return mockWriteDelay('updateMonthlyBillChecklist', plan.result);
  },

  upsertMember(idToken: string, payload: UpsertMemberPayload): Promise<{ member: Member }> {
    assertMockAdmin(idToken);
    const plan = planUpsertMember(mockDataset, payload);
    mockDataset = applyMutationPlanToDataset(mockDataset, plan);
    return mockWriteDelay('upsertMember', plan.result);
  },

  fetchMembersPrivate(idToken: string): Promise<MemberPrivateRecord[]> {
    assertMockAdmin(idToken);
    return mockDelay(structuredClone(mockDataset.members_private || []));
  },

  updateSettings(idToken: string, payload: UpdateSettingsPayload): Promise<{ settings: SettingsMap }> {
    const actor = assertMockAdmin(idToken);
    const plan = planUpdateSettings(mockDataset, payload, actor.email);
    mockDataset = applyMutationPlanToDataset(mockDataset, plan);
    return mockWriteDelay('updateSettings', plan.result);
  },

  fetchEditors(idToken: string): Promise<Editor[]> {
    assertMockAdmin(idToken);
    return mockDelay([...mockDataset.editors]);
  },

  manageEditors(idToken: string, payload: ManageEditorsPayload): Promise<Editor[]> {
    const actor = resolveMockActor(idToken);
    const plan = planManageEditors(mockDataset, payload, actor.email, actor.role);
    mockDataset = applyMutationPlanToDataset(mockDataset, plan);
    return mockWriteDelay('manageEditors', plan.result);
  },
};

export function fetchMockExportDataset(): Promise<ClubDataset> {
  return mockDelay({
    ...structuredClone(mockDataset),
    members: toPublicMembers(mockDataset.members, mockDataset.members_private),
    editors: [],
    members_private: undefined,
  });
}

export function resetMockAccountingData(
  idToken: string,
  payload: ResetAccountingPayload
): Promise<ResetAccountingResult> {
  const actor = resolveMockActor(idToken);
  const plan = planResetAccounting(mockDataset, payload, actor.email, actor.role);
  mockDataset = applyMutationPlanToDataset(mockDataset, plan);
  return mockWriteDelay('resetAccountingData', plan.result);
}
