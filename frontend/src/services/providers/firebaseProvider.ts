import {
  collection,
  deleteDoc,
  doc,
  documentId,
  getDoc,
  getDocs,
  onSnapshot,
  query,
  runTransaction,
  setDoc,
  where,
  writeBatch,
  type DocumentData,
  type QuerySnapshot,
} from 'firebase/firestore';
import { assertOptimisticRevision } from '../../utils/optimisticLock';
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
  EditorRole,
  FundLedgerEntry,
  GenerateSchedulePayload,
  GuestStatsData,
  IssueMonthlyBillPayload,
  ManageEditorsPayload,
  ManualDebt,
  MarkDuePaidPayload,
  MarkManualDebtPaidPayload,
  Member,
  MemberPrivateRecord,
  MonthlyBill,
  MonthlyBillData,
  MonthlyDue,
  ParseBillAIResponse,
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
  SettingRow,
  SettingsMap,
  Settlement,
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
import { getPeriodRange, getTodayDateStr } from '../../utils/dateFilters';
import { trackWrite } from '../../utils/writeTracker';
import {
  buildAllData,
  buildDebtsData,
  buildGuestStatsData,
  buildMonthlyBillData,
  buildScheduleBundleData,
  buildScheduleData,
  buildSessionDetail,
  buildSettingsMapFromRows,
  getCutoffDateSixMonthsAgo,
  nowIsoVN,
  planCloseMonth,
  planConfirmPayment,
  planCreateSession,
  planDeleteFundLedgerEntry,
  planDeleteManualDebt,
  planDeleteMonthlyDue,
  planDeleteSession,
  planGenerateSchedule,
  planIssueMonthlyBill,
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
  prevMonthStr,
  settingsMapToRows,
} from '../domainEngine';
import {
  ApiClientError,
  type BatchMutationPlan,
  type ClubDataset,
  type CollectionKey,
  type DataProvider,
  type RawClubTables,
  type SyncMetaState,
} from './types';
import {
  getFirebaseAuth,
  getFirebaseDb,
  getFreshFirebaseIdToken,
  isFirebaseConfigured,
} from '../firebase/config';
import { gasProvider, isGasConfigured } from './gasProvider';

const BATCH_CHUNK_SIZE = 450;

function stripUndefined<T extends Record<string, unknown>>(obj: T): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v !== undefined) out[k] = v;
  }
  return out;
}

function snapToDocs<T>(snap: QuerySnapshot<DocumentData>): T[] {
  return snap.docs.map((d) => d.data() as T);
}

function dedupeById<T>(items: T[], getId: (item: T) => string): T[] {
  const map = new Map<string, T>();
  for (const item of items) {
    const id = getId(item);
    if (id) map.set(id, item);
  }
  return Array.from(map.values());
}

function decodeEmailAndNameFromJwt(idToken: string): { email: string; name: string } | null {
  try {
    const parts = idToken.split('.');
    if (parts.length < 2) return null;
    const base64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const json = decodeURIComponent(
      atob(base64)
        .split('')
        .map((c) => `%${(`00${c.charCodeAt(0).toString(16)}`).slice(-2)}`)
        .join('')
    );
    const parsed = JSON.parse(json) as { email?: string; name?: string };
    const email = String(parsed.email || '').trim().toLowerCase();
    if (!email) return null;
    return { email, name: String(parsed.name || email).trim() };
  } catch {
    return null;
  }
}

function resolveCurrentActor(idToken: string): { email: string; name: string } {
  if (isFirebaseConfigured()) {
    const user = getFirebaseAuth().currentUser;
    if (user?.email) {
      return {
        email: user.email.trim().toLowerCase(),
        name: String(user.displayName || user.email).trim(),
      };
    }
  }
  const fromJwt = decodeEmailAndNameFromJwt(idToken);
  if (fromJwt) return fromJwt;
  throw new ApiClientError('UNAUTHORIZED', 'Phiên đăng nhập Firebase không hợp lệ.', 401);
}

async function fetchSettingsDoc(): Promise<SettingsMap> {
  const db = getFirebaseDb();
  const snap = await getDoc(doc(db, 'settings', 'club'));
  if (!snap.exists()) {
    return buildSettingsMapFromRows([]);
  }
  const data = snap.data() as Partial<SettingsMap>;
  if (Array.isArray(data.raw) && data.raw.length > 0 && !data.club_name) {
    return buildSettingsMapFromRows(data.raw);
  }
  return {
    ...buildSettingsMapFromRows(Array.isArray(data.raw) ? data.raw : []),
    ...data,
  };
}

async function fetchSessionsByIds(ids: string[]): Promise<Session[]> {
  if (ids.length === 0) return [];
  const db = getFirebaseDb();
  const chunks: string[][] = [];
  for (let i = 0; i < ids.length; i += 30) {
    chunks.push(ids.slice(i, i + 30));
  }
  const snaps = await Promise.all(
    chunks.map((c) => getDocs(query(collection(db, 'sessions'), where(documentId(), 'in', c))))
  );
  return snaps.flatMap((s) => snapToDocs<Session>(s));
}

let lastSelfWrittenRevision = 0;
const inflightScopedFetches = new Map<string, Promise<ClubDataset>>();

async function fetchScopedDataset(options: {
  activeMonth: string;
  refDate?: string;
  periodType?: PeriodType;
  includeAllSessions?: boolean;
}): Promise<ClubDataset> {
  const rDate = options.refDate || getTodayDateStr();
  const targetMonth = options.activeMonth || rDate.slice(0, 7);
  const loadAllSessions = options.includeAllSessions || options.periodType === 'ALL';
  const dedupKey = `${targetMonth}|${rDate}|${options.periodType || ''}|${loadAllSessions ? '1' : '0'}`;
  const existing = inflightScopedFetches.get(dedupKey);
  if (existing) return existing;

  const promise = (async (): Promise<ClubDataset> => {
    const db = getFirebaseDb();
    const prevMonth = prevMonthStr(targetMonth);
    const monthStart = `${targetMonth}-01`;
    const prevMonthStart = `${prevMonth}-01`;
    const sixMonthsCutoff = getCutoffDateSixMonthsAgo(rDate);
    const periodRange = options.periodType ? getPeriodRange(options.periodType, rDate) : null;

    let sessionCutoff = sixMonthsCutoff < prevMonthStart ? sixMonthsCutoff : prevMonthStart;
    if (periodRange?.startDate && periodRange.startDate < sessionCutoff) {
      sessionCutoff = periodRange.startDate;
    }

    const [
      settings,
      membersSnap,
      billsSnap,
      scheduleSnap,
      allDuesSnap,
      unpaidAttSnap,
      monthAttSnap,
      paidInMonthAttSnap,
      sessionsSnap,
      allSettlementsSnap,
      fundLedgerSnap,
      manualDebtsSnap,
    ] = await Promise.all([
      fetchSettingsDoc(),
      getDocs(collection(db, 'members')),
      getDocs(collection(db, 'monthly_bills')),
      getDocs(query(collection(db, 'schedule'), where('month', '==', targetMonth))),
      getDocs(collection(db, 'monthly_dues')),
      getDocs(query(collection(db, 'attendance'), where('is_paid', '==', false))),
      getDocs(query(collection(db, 'attendance'), where('session_date', '>=', monthStart))),
      getDocs(query(collection(db, 'attendance'), where('paid_at', '>=', monthStart))),
      loadAllSessions
        ? getDocs(collection(db, 'sessions'))
        : getDocs(query(collection(db, 'sessions'), where('date', '>=', sessionCutoff))),
      getDocs(collection(db, 'settlements')),
      getDocs(collection(db, 'fund_ledger')).catch((err) => {
        console.warn(
          '[Firestore] Không đọc được fund_ledger (hãy Publish firebase/firestore.rules mới nhất):',
          err
        );
        return null;
      }),
      getDocs(collection(db, 'manual_debts')).catch((err) => {
        console.warn(
          '[Firestore] Không đọc được manual_debts (hãy Publish firebase/firestore.rules mới nhất):',
          err
        );
        return null;
      }),
    ]);

    const attendance = dedupeById(
      [
        ...snapToDocs<Attendance>(unpaidAttSnap),
        ...snapToDocs<Attendance>(monthAttSnap),
        ...snapToDocs<Attendance>(paidInMonthAttSnap),
      ],
      (a) => a.attendance_id
    );

    let sessions = snapToDocs<Session>(sessionsSnap);
    if (!loadAllSessions) {
      const loadedSessionIds = new Set(sessions.map((s) => s.session_id));
      const missingIds = Array.from(
        new Set(
          attendance
            .filter((a) => !a.is_paid && a.session_id && !loadedSessionIds.has(a.session_id))
            .map((a) => a.session_id)
        )
      );
      if (missingIds.length > 0) {
        const extraSessions = await fetchSessionsByIds(missingIds);
        sessions = dedupeById([...sessions, ...extraSessions], (s) => s.session_id);
      }
    }

    return {
      settings,
      members: snapToDocs<Member>(membersSnap),
      monthly_bills: snapToDocs<MonthlyBill>(billsSnap),
      schedule: snapToDocs<ScheduleDay>(scheduleSnap),
      monthly_dues: snapToDocs<MonthlyDue>(allDuesSnap),
      attendance,
      sessions,
      settlements: snapToDocs<Settlement>(allSettlementsSnap),
      fund_ledger: fundLedgerSnap ? snapToDocs<FundLedgerEntry>(fundLedgerSnap) : [],
      manual_debts: manualDebtsSnap ? snapToDocs<ManualDebt>(manualDebtsSnap) : [],
      session_items: [],
      editors: [],
    };
  })();

  inflightScopedFetches.set(dedupKey, promise);
  try {
    return await promise;
  } finally {
    inflightScopedFetches.delete(dedupKey);
  }
}

async function fetchScheduleOnlyDataset(
  month: string,
  includeMonthSessions = false
): Promise<ClubDataset> {
  const db = getFirebaseDb();
  const targetMonth = month && /^\d{4}-\d{2}$/.test(month.trim())
    ? month.trim()
    : getTodayDateStr().slice(0, 7);
  const sessionsStart = `${prevMonthStr(targetMonth)}-22`;
  const [settings, membersSnap, scheduleSnap, sessionsSnap] = await Promise.all([
    fetchSettingsDoc(),
    getDocs(collection(db, 'members')),
    getDocs(query(collection(db, 'schedule'), where('month', '==', targetMonth))),
    includeMonthSessions
      ? getDocs(query(collection(db, 'sessions'), where('date', '>=', sessionsStart))).catch(() => null)
      : Promise.resolve(null),
  ]);

  return {
    settings,
    members: snapToDocs<Member>(membersSnap),
    schedule: snapToDocs<ScheduleDay>(scheduleSnap),
    sessions: sessionsSnap ? snapToDocs<Session>(sessionsSnap) : [],
    attendance: [],
    session_items: [],
    monthly_bills: [],
    monthly_dues: [],
    settlements: [],
    fund_ledger: [],
    manual_debts: [],
    editors: [],
  };
}

interface BatchOp {
  type: 'set' | 'delete';
  col: string;
  id: string;
  data?: Record<string, unknown>;
  merge?: boolean;
}

async function commitOpsInChunks(ops: BatchOp[]): Promise<void> {
  if (ops.length === 0) return;
  const db = getFirebaseDb();
  for (let i = 0; i < ops.length; i += BATCH_CHUNK_SIZE) {
    const chunk = ops.slice(i, i + BATCH_CHUNK_SIZE);
    const batch = writeBatch(db);
    for (const op of chunk) {
      const ref = doc(db, op.col, op.id);
      if (op.type === 'delete') {
        batch.delete(ref);
      } else {
        const cleanData = stripUndefined(op.data || {});
        if (op.merge) batch.set(ref, cleanData, { merge: true });
        else batch.set(ref, cleanData);
      }
    }
    await batch.commit();
  }
}

function collectPlanOps(
  plan: BatchMutationPlan<unknown>,
  actorEmail: string,
  nextRevision?: number
): BatchOp[] {
  const ops: BatchOp[] = [];

  for (const [col, ids] of Object.entries(plan.deletes) as Array<[CollectionKey, string[] | undefined]>) {
    if (!ids) continue;
    for (const id of ids) {
      ops.push({ type: 'delete', col, id });
    }
  }

  for (const [col, items] of Object.entries(plan.upserts) as Array<
    [CollectionKey, Array<{ id: string; data: Record<string, unknown> }> | undefined]
  >) {
    if (!items) continue;
    for (const item of items) {
      ops.push({ type: 'set', col, id: item.id, data: item.data });
    }
  }

  ops.push({
    type: 'set',
    col: '_meta',
    id: 'sync_state',
    data: {
      dataRevision: nextRevision ?? Date.now(),
      updatedAt: nowIsoVN(),
      updatedBy: actorEmail,
      schemaVersion: 1,
    },
    merge: true,
  });

  return ops;
}

async function commitMutationPlan(
  plan: BatchMutationPlan<unknown>,
  actorEmail: string
): Promise<void> {
  const nextRevision = Date.now();
  lastSelfWrittenRevision = nextRevision;
  await commitOpsInChunks(collectPlanOps(plan, actorEmail, nextRevision));
}

async function readCurrentDataRevision(): Promise<number> {
  const db = getFirebaseDb();
  const snap = await getDoc(doc(db, '_meta', 'sync_state'));
  return snap.exists() ? Number(snap.data()?.dataRevision || 0) : 0;
}

async function commitMutationPlanWithRevisionGuard(
  plan: BatchMutationPlan<unknown>,
  actorEmail: string,
  expectedRevision: number
): Promise<void> {
  const db = getFirebaseDb();
  const baseOps = collectPlanOps(plan, actorEmail);
  const domainOps = baseOps.slice(0, -1);

  if (baseOps.length <= BATCH_CHUNK_SIZE) {
    await runTransaction(db, async (tx) => {
      const metaRef = doc(db, '_meta', 'sync_state');
      const metaSnap = await tx.get(metaRef);
      const liveRevision = metaSnap.exists() ? Number(metaSnap.data()?.dataRevision || 0) : 0;
      assertOptimisticRevision(expectedRevision, liveRevision);

      for (const op of domainOps) {
        const ref = doc(db, op.col, op.id);
        if (op.type === 'delete') {
          tx.delete(ref);
        } else {
          const cleanData = stripUndefined(op.data || {});
          if (op.merge) tx.set(ref, cleanData, { merge: true });
          else tx.set(ref, cleanData);
        }
      }

      const nextRev = Math.max(Date.now(), liveRevision + 1);
      lastSelfWrittenRevision = nextRev;
      tx.set(
        metaRef,
        {
          dataRevision: nextRev,
          updatedAt: nowIsoVN(),
          updatedBy: actorEmail,
          schemaVersion: 1,
        },
        { merge: true }
      );
    });
    return;
  }

  await runTransaction(db, async (tx) => {
    const metaRef = doc(db, '_meta', 'sync_state');
    const metaSnap = await tx.get(metaRef);
    const liveRevision = metaSnap.exists() ? Number(metaSnap.data()?.dataRevision || 0) : 0;
    assertOptimisticRevision(expectedRevision, liveRevision);
    const nextRev = Math.max(Date.now(), liveRevision + 1);
    lastSelfWrittenRevision = nextRev;
    tx.set(
      metaRef,
      {
        dataRevision: nextRev,
        updatedAt: nowIsoVN(),
        updatedBy: actorEmail,
        schemaVersion: 1,
      },
      { merge: true }
    );
  });
  await commitOpsInChunks(domainOps);
}

async function verifyActorEditorRole(idToken: string): Promise<{
  email: string;
  name: string;
  role: EditorRole;
  isEditor: boolean;
  isClubMember: boolean;
  linkedMemberId: string;
}> {
  const db = getFirebaseDb();
  const actor = resolveCurrentActor(idToken);
  const [editorSnap, allowedSnap] = await Promise.all([
    getDoc(doc(db, 'editors', actor.email)).catch(() => null),
    getDoc(doc(db, 'allowed_emails', actor.email)).catch(() => null),
  ]);

  let isEditor = false;
  let editorRole: EditorRole = 'MEMBER';
  let editorDisplayName = '';

  if (editorSnap?.exists()) {
    const ed = editorSnap.data() as Editor;
    if (ed.is_active === true) {
      isEditor = true;
      editorRole = String(ed.role || 'EDITOR').toUpperCase() === 'ADMIN' ? 'ADMIN' : 'EDITOR';
      editorDisplayName = String(ed.name || '').trim();
    }
  }

  const allowedActive = Boolean(
    allowedSnap?.exists() && (allowedSnap.data() as AllowedEmailRecord | undefined)?.is_active === true
  );
  const isClubMember = isEditor || allowedActive;

  let linkedMemberId = '';
  let linkedMemberName = '';

  if (isClubMember) {
    const [linkSnap, privSnap] = await Promise.all([
      getDoc(doc(db, 'member_links', actor.email)).catch(() => null),
      getDocs(query(collection(db, 'members_private'), where('email', '==', actor.email))).catch(
        () => null
      ),
    ]);

    const linkedDocId = linkSnap?.exists()
      ? String((linkSnap.data() as { member_id?: string }).member_id || '').trim()
      : '';
    const privDoc = privSnap?.docs[0]?.data() as MemberPrivateRecord | undefined;

    if (linkedDocId) {
      linkedMemberId = linkedDocId;
      const mSnap = await getDoc(doc(db, 'members', linkedMemberId)).catch(() => null);
      if (mSnap?.exists()) {
        linkedMemberName = String((mSnap.data() as Member).name || '').trim();
      }
    } else if (privDoc?.member_id) {
      linkedMemberId = privDoc.member_id;
      const mSnap = await getDoc(doc(db, 'members', linkedMemberId)).catch(() => null);
      if (mSnap?.exists()) {
        linkedMemberName = String((mSnap.data() as Member).name || '').trim();
      }
    } else {
      // Fallback nhẹ trong thời gian chuyển đổi trước khi chạy migrate members_private
      try {
        const legacySnap = await getDocs(
          query(collection(db, 'members'), where('email', '==', actor.email))
        );
        const legacyMember = legacySnap.docs[0]?.data() as Member | undefined;
        if (legacyMember) {
          linkedMemberId = legacyMember.member_id || '';
          linkedMemberName = legacyMember.name || '';
        }
      } catch {
        // Ignore if legacy fallback fails
      }
    }
  }

  if (isEditor) {
    return {
      email: actor.email,
      name: editorDisplayName || actor.name || actor.email,
      role: editorRole,
      isEditor: true,
      isClubMember: true,
      linkedMemberId,
    };
  }

  return {
    email: actor.email,
    name: linkedMemberName || actor.name || actor.email,
    role: 'MEMBER',
    isEditor: false,
    isClubMember,
    linkedMemberId,
  };
}

async function assertEditorActor(idToken: string): Promise<{ email: string; role: EditorRole }> {
  const info = await verifyActorEditorRole(idToken);
  if (!info.isEditor) {
    throw new ApiClientError(
      'FORBIDDEN',
      `Tài khoản ${info.email} chỉ có quyền xem lịch, không thể chỉnh sửa dữ liệu.`,
      403
    );
  }
  return { email: info.email, role: info.role };
}

async function assertAdminActor(idToken: string): Promise<{ email: string; role: EditorRole }> {
  const info = await verifyActorEditorRole(idToken);
  if (!info.isEditor || info.role !== 'ADMIN') {
    throw new ApiClientError(
      'FORBIDDEN',
      `Tài khoản ${info.email} không có quyền ADMIN để thao tác module này.`,
      403
    );
  }
  return { email: info.email, role: info.role };
}

function mapFirebaseError(err: unknown): never {
  if (err instanceof ApiClientError) throw err;
  console.error('[Firestore Error]', err);
  const code = typeof err === 'object' && err && 'code' in err ? String((err as { code: unknown }).code) : '';
  const message = err instanceof Error ? err.message : 'Lỗi thao tác Firebase Firestore.';
  if (code === 'permission-denied' || message.includes('Missing or insufficient permissions')) {
    throw new ApiClientError(
      'FORBIDDEN',
      'Bạn không có quyền thực hiện thao tác này trên Firestore (kiểm tra danh sách Editors và đảm bảo đã Publish file firebase/firestore.rules mới nhất có collection members_private).',
      403
    );
  }
  if (code === 'unauthenticated') {
    throw new ApiClientError('UNAUTHORIZED', 'Phiên đăng nhập Firebase đã hết hạn.', 401);
  }
  throw new ApiClientError('INTERNAL_ERROR', message, 500);
}

// ============================================================================
// SYNC HELPERS (Dùng cho services/sync/manualSync.ts)
// ============================================================================

export async function getFirestoreSyncMeta(): Promise<SyncMetaState | null> {
  if (!isFirebaseConfigured()) return null;
  const db = getFirebaseDb();
  const snap = await getDoc(doc(db, '_meta', 'sync_state'));
  return snap.exists() ? (snap.data() as SyncMetaState) : null;
}

export async function markFirestorePushToSheet(actorEmail: string): Promise<void> {
  await commitOpsInChunks([
    {
      type: 'set',
      col: '_meta',
      id: 'sync_state',
      data: {
        lastPushToSheetAt: nowIsoVN(),
        updatedBy: actorEmail,
      },
      merge: true,
    },
  ]);
}

export async function exportAllRawTablesFromFirestore(): Promise<RawClubTables> {
  const db = getFirebaseDb();
  const [
    membersSnap,
    membersPrivateSnap,
    sessionsSnap,
    attendanceSnap,
    itemsSnap,
    scheduleSnap,
    billsSnap,
    duesSnap,
    settlementsSnap,
    fundLedgerSnap,
    manualDebtsSnap,
    settingsMap,
    editorsSnap,
  ] = await Promise.all([
    getDocs(collection(db, 'members')),
    getDocs(collection(db, 'members_private')),
    getDocs(collection(db, 'sessions')),
    getDocs(collection(db, 'attendance')),
    getDocs(collection(db, 'session_items')),
    getDocs(collection(db, 'schedule')),
    getDocs(collection(db, 'monthly_bills')),
    getDocs(collection(db, 'monthly_dues')),
    getDocs(collection(db, 'settlements')),
    getDocs(collection(db, 'fund_ledger')).catch(() => null),
    getDocs(collection(db, 'manual_debts')).catch(() => null),
    fetchSettingsDoc(),
    getDocs(collection(db, 'editors')),
  ]);

  const privByMemberId = new Map<string, MemberPrivateRecord>(
    snapToDocs<MemberPrivateRecord>(membersPrivateSnap).map((p) => [p.member_id, p])
  );
  const membersMerged: Member[] = snapToDocs<Member>(membersSnap).map((m) => {
    const priv = privByMemberId.get(m.member_id);
    const { has_email: _he, ...rest } = m;
    return {
      ...rest,
      phone: String(priv?.phone ?? m.phone ?? '').trim(),
      email: String(priv?.email ?? m.email ?? '').trim().toLowerCase(),
    };
  });

  const schedule = snapToDocs<ScheduleDay & { month?: string }>(scheduleSnap).map((row) => {
    const clean = { ...row };
    delete clean.month;
    return clean as ScheduleDay;
  });

  return {
    members: membersMerged,
    sessions: snapToDocs<Session>(sessionsSnap),
    attendance: snapToDocs<Attendance>(attendanceSnap),
    session_items: snapToDocs<SessionItem>(itemsSnap),
    schedule,
    monthly_bills: snapToDocs<MonthlyBill>(billsSnap),
    monthly_dues: snapToDocs<MonthlyDue>(duesSnap),
    settlements: snapToDocs<Settlement>(settlementsSnap),
    fund_ledger: fundLedgerSnap ? snapToDocs<FundLedgerEntry>(fundLedgerSnap) : [],
    manual_debts: manualDebtsSnap ? snapToDocs<ManualDebt>(manualDebtsSnap) : [],
    settings: settingsMapToRows(settingsMap),
    editors: snapToDocs<Editor>(editorsSnap),
  };
}

export async function migrateMembersPrivateOnFirestore(
  actorEmail: string
): Promise<{ migrated: number; cleaned: number }> {
  try {
    const db = getFirebaseDb();
    const [membersSnap, privSnap] = await Promise.all([
      getDocs(collection(db, 'members')),
      getDocs(collection(db, 'members_private')),
    ]);

    const existingPriv = new Map<string, MemberPrivateRecord>(
      snapToDocs<MemberPrivateRecord>(privSnap).map((p) => [p.member_id, p])
    );
    const now = nowIsoVN();
    const ops: BatchOp[] = [];
    let migrated = 0;
    let cleaned = 0;

    for (const mDoc of membersSnap.docs) {
      const raw = mDoc.data() as Member & Record<string, unknown>;
      const memberId = String(raw.member_id || mDoc.id).trim();
      if (!memberId) continue;

      const prevPriv = existingPriv.get(memberId);
      const phone = String(raw.phone ?? prevPriv?.phone ?? '').trim();
      const email = String(raw.email ?? prevPriv?.email ?? '').trim().toLowerCase();
      const hasEmail = Boolean(email || raw.has_email);

      if (
        !prevPriv ||
        (raw.phone !== undefined && raw.phone !== prevPriv.phone) ||
        (raw.email !== undefined && String(raw.email).toLowerCase() !== prevPriv.email)
      ) {
        ops.push({
          type: 'set',
          col: 'members_private',
          id: memberId,
          data: {
            member_id: memberId,
            phone,
            email,
            updated_at: prevPriv?.updated_at || raw.updated_at || now,
          },
        });
        migrated++;
      }

      if ('phone' in raw || 'email' in raw || raw.has_email !== hasEmail) {
        const { phone: _p, email: _e, ...publicFields } = raw;
        ops.push({
          type: 'set',
          col: 'members',
          id: memberId,
          data: {
            ...publicFields,
            member_id: memberId,
            has_email: hasEmail,
            updated_at: raw.updated_at || now,
          },
        });
        cleaned++;
      }
    }

    if (ops.length > 0) {
      ops.push({
        type: 'set',
        col: '_meta',
        id: 'sync_state',
        data: {
          dataRevision: Date.now(),
          updatedAt: now,
          updatedBy: actorEmail,
          schemaVersion: 1,
        },
        merge: true,
      });
      await commitOpsInChunks(ops);
    }

    return { migrated, cleaned };
  } catch (err) {
    mapFirebaseError(err);
  }
}

export async function importAllRawTablesToFirestore(
  tables: RawClubTables,
  actorEmail: string,
  onProgress?: (message: string, percent: number) => void
): Promise<Record<keyof RawClubTables, number>> {
  const db = getFirebaseDb();
  const ops: BatchOp[] = [];
  onProgress?.('Đang đối chiếu dữ liệu cũ trên Firestore...', 20);

  const str = (v: unknown): string => String(v ?? '').trim();

  const syncCollection = async <T extends object>(
    colName: CollectionKey,
    rows: T[],
    getId: (row: T) => string,
    transform?: (row: T) => Record<string, unknown>
  ) => {
    const existingSnap = await getDocs(collection(db, colName));
    const nextIds = new Set<string>();
    for (const row of rows) {
      const id = getId(row);
      if (!id) continue;
      nextIds.add(id);
      ops.push({
        type: 'set',
        col: colName,
        id,
        data: transform ? transform(row) : (row as unknown as Record<string, unknown>),
      });
    }
    for (const oldDoc of existingSnap.docs) {
      if (!nextIds.has(oldDoc.id)) {
        ops.push({ type: 'delete', col: colName, id: oldDoc.id });
      }
    }
  };

  const now = nowIsoVN();
  const membersList = tables.members || [];

  await Promise.all([
    syncCollection(
      'members',
      membersList,
      (r) => str(r.member_id),
      (r) => {
        const email = str(r.email).toLowerCase();
        const { phone: _p, email: _e, ...rest } = r;
        return {
          ...rest,
          member_id: str(r.member_id),
          bank_bin: str(r.bank_bin),
          account_no: str(r.account_no),
          has_email: Boolean(email || r.has_email),
        };
      }
    ),
    syncCollection(
      'members_private',
      membersList,
      (r) => str(r.member_id),
      (r) => ({
        member_id: str(r.member_id),
        phone: str(r.phone),
        email: str(r.email).toLowerCase(),
        updated_at: r.updated_at || now,
      })
    ),
    syncCollection(
      'sessions',
      tables.sessions || [],
      (r) => str(r.session_id),
      (r) => ({
        ...r,
        session_id: str(r.session_id),
        date: str(r.date),
      }) as unknown as Record<string, unknown>
    ),
    syncCollection(
      'attendance',
      tables.attendance || [],
      (r) => str(r.attendance_id),
      (r) => ({
        ...r,
        attendance_id: str(r.attendance_id),
        session_date: str(r.session_date),
      }) as unknown as Record<string, unknown>
    ),
    syncCollection('session_items', tables.session_items || [], (r) => str(r.item_id)),
    syncCollection(
      'schedule',
      tables.schedule || [],
      (r) => str(r.plan_id),
      (r) => ({
        ...r,
        plan_id: str(r.plan_id),
        date: str(r.date),
        month: str(r.date).slice(0, 7),
        start_time: str(r.start_time || '20:00'),
        end_time: str(r.end_time || '21:30'),
      }) as unknown as Record<string, unknown>
    ),
    syncCollection(
      'monthly_bills',
      tables.monthly_bills || [],
      (r) => str(r.month),
      (r) => ({ ...r, month: str(r.month) }) as unknown as Record<string, unknown>
    ),
    syncCollection(
      'monthly_dues',
      tables.monthly_dues || [],
      (r) => str(r.due_id),
      (r) => ({
        ...r,
        due_id: str(r.due_id),
        month: str(r.month),
        issued_at: str(r.issued_at),
      }) as unknown as Record<string, unknown>
    ),
    syncCollection('settlements', tables.settlements || [], (r) => str(r.settlement_id)),
    syncCollection(
      'fund_ledger',
      tables.fund_ledger || [],
      (r) => str(r.entry_id),
      (r) =>
        ({
          ...r,
          entry_id: str(r.entry_id),
          date: str(r.date),
          month: str(r.month || str(r.date).slice(0, 7)),
        }) as unknown as Record<string, unknown>
    ),
    syncCollection(
      'manual_debts',
      tables.manual_debts || [],
      (r) => str(r.debt_id),
      (r) =>
        ({
          ...r,
          debt_id: str(r.debt_id),
          date: str(r.date),
        }) as unknown as Record<string, unknown>
    ),
    syncCollection(
      'editors',
      tables.editors || [],
      (r) => str(r.email).toLowerCase(),
      (r) => ({ ...r, email: str(r.email).toLowerCase() }) as unknown as Record<string, unknown>
    ),
  ]);

  const settingsRows = (tables.settings || []) as SettingRow[];
  const settingsMap = buildSettingsMapFromRows(settingsRows);
  ops.push({
    type: 'set',
    col: 'settings',
    id: 'club',
    data: settingsMap as unknown as Record<string, unknown>,
  });

  ops.push({
    type: 'set',
    col: '_meta',
    id: 'sync_state',
    data: {
      dataRevision: Date.now(),
      updatedAt: now,
      updatedBy: actorEmail,
      lastPullFromSheetAt: now,
      schemaVersion: 1,
    },
    merge: true,
  });

  onProgress?.(`Đang ghi ${ops.length} thao tác lên Cloud Firestore...`, 65);
  await commitOpsInChunks(ops);
  onProgress?.('Hoàn tất đồng bộ về Firebase!', 100);

  return {
    members: membersList.length,
    sessions: (tables.sessions || []).length,
    attendance: (tables.attendance || []).length,
    session_items: (tables.session_items || []).length,
    schedule: (tables.schedule || []).length,
    monthly_bills: (tables.monthly_bills || []).length,
    monthly_dues: (tables.monthly_dues || []).length,
    settlements: (tables.settlements || []).length,
    fund_ledger: (tables.fund_ledger || []).length,
    manual_debts: (tables.manual_debts || []).length,
    settings: settingsRows.length,
    editors: (tables.editors || []).length,
  };
}

// ============================================================================
// FIREBASE DATA PROVIDER
// ============================================================================

export const firebaseProvider: DataProvider = {
  mode: 'firebase',

  async fetchAllData(
    periodType: PeriodType = 'MONTH',
    refDate?: string,
    month?: string
  ): Promise<AllDataResponse> {
    try {
      const rDate = refDate || getTodayDateStr();
      const targetMonth = month || rDate.slice(0, 7);
      const dataset = await fetchScopedDataset({
        activeMonth: targetMonth,
        refDate: rDate,
        periodType,
      });
      return buildAllData(dataset, periodType, rDate, targetMonth);
    } catch (err) {
      mapFirebaseError(err);
    }
  },

  async fetchBootstrap(): Promise<BootstrapData> {
    try {
      const db = getFirebaseDb();
      const [settings, membersSnap] = await Promise.all([
        fetchSettingsDoc(),
        getDocs(collection(db, 'members')),
      ]);
      return {
        settings,
        members: snapToDocs<Member>(membersSnap),
        closedMonths: [],
      };
    } catch (err) {
      mapFirebaseError(err);
    }
  },

  async fetchScheduleBundle(
    month: string,
    options?: { includeSessions?: boolean }
  ): Promise<ScheduleBundleData> {
    try {
      const includeSessions = Boolean(options?.includeSessions);
      const dataset = await fetchScheduleOnlyDataset(month, includeSessions);
      return buildScheduleBundleData(dataset, month, includeSessions);
    } catch (err) {
      mapFirebaseError(err);
    }
  },

  async fetchSessionDetail(sessionId: string): Promise<SessionDetailData> {
    try {
      const db = getFirebaseDb();
      const [sessSnap, attSnap, itemsSnap, membersSnap, settings] = await Promise.all([
        getDoc(doc(db, 'sessions', sessionId)),
        getDocs(query(collection(db, 'attendance'), where('session_id', '==', sessionId))),
        getDocs(query(collection(db, 'session_items'), where('session_id', '==', sessionId))),
        getDocs(collection(db, 'members')),
        fetchSettingsDoc(),
      ]);
      if (!sessSnap.exists()) {
        throw new ApiClientError('NOT_FOUND', `Không tìm thấy buổi ${sessionId}`, 404);
      }
      const dataset: ClubDataset = {
        settings,
        members: snapToDocs<Member>(membersSnap),
        sessions: [sessSnap.data() as Session],
        attendance: snapToDocs<Attendance>(attSnap),
        session_items: snapToDocs<SessionItem>(itemsSnap),
        schedule: [],
        monthly_bills: [],
        monthly_dues: [],
        settlements: [],
        editors: [],
      };
      return buildSessionDetail(dataset, sessionId);
    } catch (err) {
      mapFirebaseError(err);
    }
  },

  async fetchSchedule(month: string): Promise<ScheduleData> {
    try {
      const dataset = await fetchScheduleOnlyDataset(month);
      return buildScheduleData(dataset, month);
    } catch (err) {
      mapFirebaseError(err);
    }
  },

  async fetchMonthlyBill(month: string): Promise<MonthlyBillData> {
    try {
      const dataset = await fetchScopedDataset({ activeMonth: month });
      return buildMonthlyBillData(dataset, month);
    } catch (err) {
      mapFirebaseError(err);
    }
  },

  async fetchGuestStats(month: string): Promise<GuestStatsData> {
    try {
      const dataset = await fetchScopedDataset({ activeMonth: month });
      return buildGuestStatsData(dataset, month);
    } catch (err) {
      mapFirebaseError(err);
    }
  },

  async fetchDebts(): Promise<SeparatedDebtsData> {
    try {
      const dataset = await fetchScopedDataset({ activeMonth: getTodayDateStr().slice(0, 7) });
      return buildDebtsData(dataset);
    } catch (err) {
      mapFirebaseError(err);
    }
  },

  async verifyEditor(idToken: string): Promise<VerifyEditorResponse> {
    try {
      const info = await verifyActorEditorRole(idToken);
      return {
        authorized: true,
        isEditor: info.isEditor,
        isClubMember: info.isClubMember,
        email: info.email,
        name: info.name,
        role: info.role,
        linkedMemberId: info.linkedMemberId,
      };
    } catch (err) {
      mapFirebaseError(err);
    }
  },

  async linkMemberEmail(
    idToken: string,
    memberId: string
  ): Promise<{ linkedMemberId: string; email: string }> {
    return trackWrite('linkMemberEmail', async () => {
      try {
        const actor = resolveCurrentActor(idToken);
        const cleanId = String(memberId || '').trim();
        if (!cleanId) {
          throw new ApiClientError('BAD_REQUEST', 'Thiếu memberId cần liên kết.', 400);
        }
        const db = getFirebaseDb();
        const targetSnap = await getDoc(doc(db, 'members', cleanId));
        if (!targetSnap.exists()) {
          throw new ApiClientError('NOT_FOUND', `Không tìm thấy thành viên ${cleanId}`, 404);
        }

        await setDoc(doc(db, 'member_links', actor.email), {
          email: actor.email,
          member_id: cleanId,
          updated_at: nowIsoVN(),
        });
        return { linkedMemberId: cleanId, email: actor.email };
      } catch (err) {
        mapFirebaseError(err);
      }
    });
  },

  async parseBillAI(
    idToken: string,
    payload: { base64Image: string; mimeType: string; sessionDate?: string }
  ): Promise<ParseBillAIResponse> {
    if (!isGasConfigured()) {
      throw new ApiClientError(
        'BAD_REQUEST',
        'Chưa cấu hình VITE_GAS_API_URL để quét hóa đơn AI và lưu ảnh lên Google Drive.',
        400
      );
    }
    const freshToken = (await getFreshFirebaseIdToken()) || idToken;
    return gasProvider.parseBillAI(freshToken, payload);
  },

  async createSession(
    idToken: string,
    payload: CreateSessionPayload
  ): Promise<CreateSessionResponse> {
    return trackWrite('createSession', async () => {
      try {
        const actor = await assertEditorActor(idToken);
        const db = getFirebaseDb();
        const targetMonth = String(payload.date || getTodayDateStr()).slice(0, 7);
        const cleanPlanId = String(payload.planId || '').trim();
        const [settings, membersSnap, scheduleSnap, extraPlanSnap] = await Promise.all([
          fetchSettingsDoc(),
          getDocs(collection(db, 'members')),
          getDocs(query(collection(db, 'schedule'), where('month', '==', targetMonth))),
          cleanPlanId ? getDoc(doc(db, 'schedule', cleanPlanId)) : Promise.resolve(null),
        ]);
        const scheduleRows = dedupeById(
          [
            ...snapToDocs<ScheduleDay>(scheduleSnap),
            ...(extraPlanSnap && extraPlanSnap.exists()
              ? [extraPlanSnap.data() as ScheduleDay]
              : []),
          ],
          (d) => d.plan_id
        );
        const dataset: ClubDataset = {
          settings,
          members: snapToDocs<Member>(membersSnap),
          schedule: scheduleRows,
          sessions: [],
          attendance: [],
          session_items: [],
          monthly_bills: [],
          monthly_dues: [],
          settlements: [],
          editors: [],
        };
        const plan = planCreateSession(dataset, payload, actor.email);
        await commitMutationPlan(plan, actor.email);
        return plan.result;
      } catch (err) {
        mapFirebaseError(err);
      }
    });
  },

  async updateSession(
    idToken: string,
    payload: UpdateSessionPayload
  ): Promise<{ session: Session }> {
    return trackWrite('updateSession', async () => {
      try {
        const actor = await assertEditorActor(idToken);
        const db = getFirebaseDb();
        const targetMonth = String(payload.date || getTodayDateStr()).slice(0, 7);
        const cleanPlanId = String(payload.planId || '').trim();
        const [settings, membersSnap, sessSnap, attSnap, itemsSnap, scheduleSnap, newPlanSnap] =
          await Promise.all([
            fetchSettingsDoc(),
            getDocs(collection(db, 'members')),
            getDoc(doc(db, 'sessions', payload.sessionId)),
            getDocs(query(collection(db, 'attendance'), where('session_id', '==', payload.sessionId))),
            getDocs(query(collection(db, 'session_items'), where('session_id', '==', payload.sessionId))),
            getDocs(query(collection(db, 'schedule'), where('month', '==', targetMonth))),
            cleanPlanId ? getDoc(doc(db, 'schedule', cleanPlanId)) : Promise.resolve(null),
          ]);
        const oldSess = sessSnap.exists() ? (sessSnap.data() as Session) : null;
        const extraSchedules: ScheduleDay[] = [];
        if (newPlanSnap && newPlanSnap.exists()) {
          extraSchedules.push(newPlanSnap.data() as ScheduleDay);
        }
        if (oldSess?.plan_id && oldSess.plan_id !== cleanPlanId) {
          const oldPlanSnap = await getDoc(doc(db, 'schedule', oldSess.plan_id));
          if (oldPlanSnap.exists()) {
            extraSchedules.push(oldPlanSnap.data() as ScheduleDay);
          }
        }
        const dataset: ClubDataset = {
          settings,
          members: snapToDocs<Member>(membersSnap),
          sessions: oldSess ? [oldSess] : [],
          attendance: snapToDocs<Attendance>(attSnap),
          session_items: snapToDocs<SessionItem>(itemsSnap),
          schedule: dedupeById(
            [...snapToDocs<ScheduleDay>(scheduleSnap), ...extraSchedules],
            (d) => d.plan_id
          ),
          monthly_bills: [],
          monthly_dues: [],
          settlements: [],
          editors: [],
        };
        const plan = planUpdateSession(dataset, payload);
        await commitMutationPlan(plan, actor.email);
        return plan.result;
      } catch (err) {
        mapFirebaseError(err);
      }
    });
  },

  async deleteSession(idToken: string, sessionId: string): Promise<{ deletedSessionId: string }> {
    return trackWrite('deleteSession', async () => {
      try {
        const actor = await assertAdminActor(idToken);
        const db = getFirebaseDb();
        const [settings, sessSnap, attSnap, itemsSnap] = await Promise.all([
          fetchSettingsDoc(),
          getDoc(doc(db, 'sessions', sessionId)),
          getDocs(query(collection(db, 'attendance'), where('session_id', '==', sessionId))),
          getDocs(query(collection(db, 'session_items'), where('session_id', '==', sessionId))),
        ]);
        const sessData = sessSnap.exists() ? (sessSnap.data() as Session) : null;
        let scheduleRows: ScheduleDay[] = [];
        if (sessData?.plan_id) {
          const planSnap = await getDoc(doc(db, 'schedule', sessData.plan_id));
          if (planSnap.exists()) scheduleRows = [planSnap.data() as ScheduleDay];
        }
        const dataset: ClubDataset = {
          settings,
          members: [],
          sessions: sessData ? [sessData] : [],
          attendance: snapToDocs<Attendance>(attSnap),
          session_items: snapToDocs<SessionItem>(itemsSnap),
          schedule: scheduleRows,
          monthly_bills: [],
          monthly_dues: [],
          settlements: [],
          editors: [],
        };
        const plan = planDeleteSession(dataset, sessionId);
        await commitMutationPlan(plan, actor.email);
        return plan.result;
      } catch (err) {
        mapFirebaseError(err);
      }
    });
  },

  async confirmPayment(
    idToken: string,
    payload: ConfirmPaymentPayload
  ): Promise<ConfirmPaymentResponse> {
    return trackWrite('confirmPayment', async () => {
      try {
        const actor = await assertAdminActor(idToken);
        const [dataset, expectedRevision] = await Promise.all([
          fetchScopedDataset({
            activeMonth: getTodayDateStr().slice(0, 7),
          }),
          readCurrentDataRevision(),
        ]);
        const plan = planConfirmPayment(dataset, payload, actor.email);
        await commitMutationPlanWithRevisionGuard(plan, actor.email, expectedRevision);
        return plan.result;
      } catch (err) {
        mapFirebaseError(err);
      }
    });
  },

  async undoSettlement(
    idToken: string,
    settlementId: string
  ): Promise<{ undoneSettlementId: string; updatedDebts: SeparatedDebtsData }> {
    return trackWrite('undoSettlement', async () => {
      try {
        const actor = await assertAdminActor(idToken);
        const db = getFirebaseDb();
        const [dataset, targetSetSnap, bySettlementAttSnap, allDrinkingSetSnap, expectedRevision] =
          await Promise.all([
            fetchScopedDataset({ activeMonth: getTodayDateStr().slice(0, 7) }),
            getDoc(doc(db, 'settlements', settlementId)),
            getDocs(query(collection(db, 'attendance'), where('settlement_id', '==', settlementId))),
            getDocs(query(collection(db, 'settlements'), where('category', '==', 'DRINKING'))),
            readCurrentDataRevision(),
          ]);

        const targetSet = targetSetSnap.exists() ? (targetSetSnap.data() as Settlement) : null;
        if (targetSet && String(targetSet.source_ledger_ids || '').startsWith('MDB:')) {
          const debtId = String(targetSet.source_ledger_ids).slice(4).trim();
          if (debtId && !(dataset.manual_debts || []).some((d) => d.debt_id === debtId)) {
            const mdbSnap = await getDoc(doc(db, 'manual_debts', debtId)).catch(() => null);
            if (mdbSnap?.exists()) {
              dataset.manual_debts = [...(dataset.manual_debts || []), mdbSnap.data() as ManualDebt];
            }
          }
        }
        const drinkingSets = snapToDocs<Settlement>(allDrinkingSetSnap);
        dataset.settlements = dedupeById(
          [...dataset.settlements, ...drinkingSets, ...(targetSet ? [targetSet] : [])],
          (s) => s.settlement_id
        );

        const extraAtts = snapToDocs<Attendance>(bySettlementAttSnap);
        const sourceAttIds = String(targetSet?.source_attendance_ids || '')
          .split(',')
          .map((x) => x.trim())
          .filter(Boolean);

        // Nếu targetSet nằm trong một đợt chốt SIMPLIFIED_TRANSFER, tải thêm các attendance của giao dịch chốt đợt
        if (targetSet && targetSet.is_reconciled && sourceAttIds.length === 0) {
          const closingSt = dataset.settlements.find((s) => {
            const raw = String(s.source_ledger_ids || '').trim();
            if (!raw.startsWith('REC:')) return false;
            const ids = raw.slice(4).split(',').map((x) => x.trim());
            return ids.includes(settlementId);
          });
          if (closingSt && closingSt.settlement_id !== settlementId) {
            const closingAttSnap = await getDocs(
              query(collection(db, 'attendance'), where('settlement_id', '==', closingSt.settlement_id))
            );
            extraAtts.push(...snapToDocs<Attendance>(closingAttSnap));
          }
        }
        if (sourceAttIds.length > 0) {
          const existingAttIds = new Set([...dataset.attendance, ...extraAtts].map((a) => a.attendance_id));
          const missingAttIds = sourceAttIds.filter((id) => !existingAttIds.has(id));
          for (let i = 0; i < missingAttIds.length; i += 30) {
            const snap = await getDocs(
              query(collection(db, 'attendance'), where(documentId(), 'in', missingAttIds.slice(i, i + 30)))
            );
            extraAtts.push(...snapToDocs<Attendance>(snap));
          }
        }
        dataset.attendance = dedupeById([...dataset.attendance, ...extraAtts], (a) => a.attendance_id);

        if ((targetSet?.category || 'DRINKING').toUpperCase() === 'DRINKING') {
          const affectedSessionIds = Array.from(
            new Set(
              dataset.attendance
                .filter(
                  (a) => a.settlement_id === settlementId || sourceAttIds.includes(a.attendance_id)
                )
                .map((a) => a.session_id)
                .filter(Boolean)
            )
          );
          if (affectedSessionIds.length > 0) {
            const loadedSessIds = new Set(dataset.sessions.map((s) => s.session_id));
            const missingSessIds = affectedSessionIds.filter((id) => !loadedSessIds.has(id));
            if (missingSessIds.length > 0) {
              const extraSessions = await fetchSessionsByIds(missingSessIds);
              dataset.sessions = dedupeById([...dataset.sessions, ...extraSessions], (s) => s.session_id);
            }
            for (let i = 0; i < affectedSessionIds.length; i += 30) {
              const chunk = affectedSessionIds.slice(i, i + 30);
              const [sessAttsSnap, sessItemsSnap] = await Promise.all([
                getDocs(query(collection(db, 'attendance'), where('session_id', 'in', chunk))),
                getDocs(query(collection(db, 'session_items'), where('session_id', 'in', chunk))),
              ]);
              dataset.attendance = dedupeById(
                [...dataset.attendance, ...snapToDocs<Attendance>(sessAttsSnap)],
                (a) => a.attendance_id
              );
              dataset.session_items = dedupeById(
                [...dataset.session_items, ...snapToDocs<SessionItem>(sessItemsSnap)],
                (it) => it.item_id
              );
            }
          }
        }

        const plan = planUndoSettlement(dataset, settlementId);
        await commitMutationPlanWithRevisionGuard(plan, actor.email, expectedRevision);
        return plan.result;
      } catch (err) {
        mapFirebaseError(err);
      }
    });
  },

  async upsertManualDebt(
    idToken: string,
    payload: UpsertManualDebtPayload
  ): Promise<{ debt: ManualDebt; debts: SeparatedDebtsData }> {
    return trackWrite('upsertManualDebt', async () => {
      try {
        const actor = await assertAdminActor(idToken);
        const [dataset, expectedRevision] = await Promise.all([
          fetchScopedDataset({ activeMonth: getTodayDateStr().slice(0, 7) }),
          readCurrentDataRevision(),
        ]);
        const plan = planUpsertManualDebt(dataset, payload, actor.email);
        await commitMutationPlanWithRevisionGuard(plan, actor.email, expectedRevision);
        return plan.result;
      } catch (err) {
        mapFirebaseError(err);
      }
    });
  },

  async deleteManualDebt(
    idToken: string,
    debtId: string
  ): Promise<{ deletedDebtId: string; debts: SeparatedDebtsData }> {
    return trackWrite('deleteManualDebt', async () => {
      try {
        const actor = await assertAdminActor(idToken);
        const [dataset, expectedRevision] = await Promise.all([
          fetchScopedDataset({ activeMonth: getTodayDateStr().slice(0, 7) }),
          readCurrentDataRevision(),
        ]);
        const plan = planDeleteManualDebt(dataset, debtId);
        await commitMutationPlanWithRevisionGuard(plan, actor.email, expectedRevision);
        return plan.result;
      } catch (err) {
        mapFirebaseError(err);
      }
    });
  },

  async markManualDebtPaid(
    idToken: string,
    payload: MarkManualDebtPaidPayload
  ): Promise<{ debt: ManualDebt; debts: SeparatedDebtsData }> {
    return trackWrite('markManualDebtPaid', async () => {
      try {
        const actor = await assertAdminActor(idToken);
        const [dataset, expectedRevision] = await Promise.all([
          fetchScopedDataset({ activeMonth: getTodayDateStr().slice(0, 7) }),
          readCurrentDataRevision(),
        ]);
        const plan = planMarkManualDebtPaid(dataset, payload, actor.email);
        await commitMutationPlanWithRevisionGuard(plan, actor.email, expectedRevision);
        return plan.result;
      } catch (err) {
        mapFirebaseError(err);
      }
    });
  },

  async updateMonthlyDue(
    idToken: string,
    payload: UpdateMonthlyDuePayload
  ): Promise<{ monthlyBill: MonthlyBillData; debts: SeparatedDebtsData }> {
    return trackWrite('updateMonthlyDue', async () => {
      try {
        const actor = await assertAdminActor(idToken);
        const db = getFirebaseDb();
        const [targetDueSnap, expectedRevision] = await Promise.all([
          getDoc(doc(db, 'monthly_dues', payload.dueId)),
          readCurrentDataRevision(),
        ]);
        if (!targetDueSnap.exists()) {
          throw new ApiClientError('NOT_FOUND', `Không tìm thấy khoản thu ${payload.dueId}.`, 404);
        }
        const targetDue = targetDueSnap.data() as MonthlyDue;
        const dataset = await fetchScopedDataset({ activeMonth: targetDue.month });
        dataset.monthly_dues = dedupeById([...dataset.monthly_dues, targetDue], (d) => d.due_id);
        const plan = planUpdateMonthlyDue(dataset, payload, actor.email);
        await commitMutationPlanWithRevisionGuard(plan, actor.email, expectedRevision);
        return plan.result;
      } catch (err) {
        mapFirebaseError(err);
      }
    });
  },

  async deleteMonthlyDue(
    idToken: string,
    dueId: string
  ): Promise<{ deletedDueId: string; monthlyBill: MonthlyBillData; debts: SeparatedDebtsData }> {
    return trackWrite('deleteMonthlyDue', async () => {
      try {
        const actor = await assertAdminActor(idToken);
        const db = getFirebaseDb();
        const [targetDueSnap, expectedRevision] = await Promise.all([
          getDoc(doc(db, 'monthly_dues', dueId)),
          readCurrentDataRevision(),
        ]);
        if (!targetDueSnap.exists()) {
          throw new ApiClientError('NOT_FOUND', `Không tìm thấy khoản thu ${dueId}.`, 404);
        }
        const targetDue = targetDueSnap.data() as MonthlyDue;
        const dataset = await fetchScopedDataset({ activeMonth: targetDue.month });
        dataset.monthly_dues = dedupeById([...dataset.monthly_dues, targetDue], (d) => d.due_id);
        const plan = planDeleteMonthlyDue(dataset, dueId);
        await commitMutationPlanWithRevisionGuard(plan, actor.email, expectedRevision);
        return plan.result;
      } catch (err) {
        mapFirebaseError(err);
      }
    });
  },

  async updateAttendanceDebt(
    idToken: string,
    payload: UpdateAttendanceDebtPayload
  ): Promise<{ attendance: Attendance; debts: SeparatedDebtsData }> {
    return trackWrite('updateAttendanceDebt', async () => {
      try {
        const actor = await assertAdminActor(idToken);
        const db = getFirebaseDb();
        const [targetAttSnap, expectedRevision] = await Promise.all([
          getDoc(doc(db, 'attendance', payload.attendanceId)),
          readCurrentDataRevision(),
        ]);
        if (!targetAttSnap.exists()) {
          throw new ApiClientError(
            'NOT_FOUND',
            `Không tìm thấy dòng công nợ ${payload.attendanceId}.`,
            404
          );
        }
        const targetAtt = targetAttSnap.data() as Attendance;
        const dataset = await fetchScopedDataset({
          activeMonth: String(targetAtt.session_date || getTodayDateStr()).slice(0, 7),
        });
        if (targetAtt.session_id) {
          const [sessAttSnap, sessSnap] = await Promise.all([
            getDocs(query(collection(db, 'attendance'), where('session_id', '==', targetAtt.session_id))),
            getDoc(doc(db, 'sessions', targetAtt.session_id)),
          ]);
          dataset.attendance = dedupeById(
            [...dataset.attendance, targetAtt, ...snapToDocs<Attendance>(sessAttSnap)],
            (a) => a.attendance_id
          );
          if (sessSnap.exists()) {
            dataset.sessions = dedupeById(
              [...dataset.sessions, sessSnap.data() as Session],
              (s) => s.session_id
            );
          }
        } else {
          dataset.attendance = dedupeById([...dataset.attendance, targetAtt], (a) => a.attendance_id);
        }
        const plan = planUpdateAttendanceDebt(dataset, payload);
        await commitMutationPlanWithRevisionGuard(plan, actor.email, expectedRevision);
        return plan.result;
      } catch (err) {
        mapFirebaseError(err);
      }
    });
  },

  async generateSchedule(idToken: string, payload: GenerateSchedulePayload): Promise<ScheduleData> {
    return trackWrite('generateSchedule', async () => {
      try {
        const actor = await assertEditorActor(idToken);
        const dataset = await fetchScheduleOnlyDataset(payload.month, actor.role === 'ADMIN');
        const plan = planGenerateSchedule(dataset, payload);
        await commitMutationPlan(plan, actor.email);
        return plan.result;
      } catch (err) {
        mapFirebaseError(err);
      }
    });
  },

  async updateScheduleDay(
    idToken: string,
    payload: UpdateScheduleDayPayload
  ): Promise<{ schedule?: ScheduleData; deletedPlanId?: string }> {
    return trackWrite('updateScheduleDay', async () => {
      try {
        const actor = await assertEditorActor(idToken);
        const month = (payload.date || getTodayDateStr()).slice(0, 7);
        const dataset = await fetchScheduleOnlyDataset(month, actor.role === 'ADMIN');
        const plan = planUpdateScheduleDay(dataset, payload);
        await commitMutationPlan(plan, actor.email);
        return plan.result;
      } catch (err) {
        mapFirebaseError(err);
      }
    });
  },

  async issueMonthlyBill(
    idToken: string,
    payload: IssueMonthlyBillPayload
  ): Promise<MonthlyBillData> {
    return trackWrite('issueMonthlyBill', async () => {
      try {
        const actor = await assertAdminActor(idToken);
        const [dataset, expectedRevision] = await Promise.all([
          fetchScopedDataset({ activeMonth: payload.month }),
          readCurrentDataRevision(),
        ]);
        const plan = planIssueMonthlyBill(dataset, payload, actor.email);
        await commitMutationPlanWithRevisionGuard(plan, actor.email, expectedRevision);
        return plan.result;
      } catch (err) {
        mapFirebaseError(err);
      }
    });
  },

  async saveMonthlyContributions(
    idToken: string,
    payload: SaveMonthlyContributionsPayload
  ): Promise<MonthlyBillData> {
    return trackWrite('saveMonthlyContributions', async () => {
      try {
        const actor = await assertAdminActor(idToken);
        const dataset = await fetchScopedDataset({ activeMonth: payload.month });
        const plan = planSaveMonthlyContributions(dataset, payload, actor.email);
        await commitMutationPlan(plan, actor.email);
        return plan.result;
      } catch (err) {
        mapFirebaseError(err);
      }
    });
  },

  async saveMonthlyFundTransactions(
    idToken: string,
    payload: SaveMonthlyFundTransactionsPayload
  ): Promise<MonthlyBillData> {
    return trackWrite('saveMonthlyFundTransactions', async () => {
      try {
        const actor = await assertAdminActor(idToken);
        const [dataset, expectedRevision] = await Promise.all([
          fetchScopedDataset({ activeMonth: payload.month }),
          readCurrentDataRevision(),
        ]);
        const plan = planSaveMonthlyFundTransactions(dataset, payload, actor.email);
        await commitMutationPlanWithRevisionGuard(plan, actor.email, expectedRevision);
        return plan.result;
      } catch (err) {
        mapFirebaseError(err);
      }
    });
  },

  async transferBetweenFunds(
    idToken: string,
    payload: TransferFundsPayload
  ): Promise<MonthlyBillData> {
    return trackWrite('transferBetweenFunds', async () => {
      try {
        const actor = await assertAdminActor(idToken);
        const targetMonth =
          payload.month && /^\d{4}-\d{2}$/.test(payload.month.trim())
            ? payload.month.trim()
            : String(payload.date || getTodayDateStr()).slice(0, 7);
        const [dataset, expectedRevision] = await Promise.all([
          fetchScopedDataset({ activeMonth: targetMonth }),
          readCurrentDataRevision(),
        ]);
        const plan = planTransferBetweenFunds(dataset, payload, actor.email);
        await commitMutationPlanWithRevisionGuard(plan, actor.email, expectedRevision);
        return plan.result;
      } catch (err) {
        mapFirebaseError(err);
      }
    });
  },

  async deleteFundLedgerEntry(
    idToken: string,
    entryId: string,
    month?: string
  ): Promise<MonthlyBillData> {
    return trackWrite('deleteFundLedgerEntry', async () => {
      try {
        const actor = await assertAdminActor(idToken);
        const targetMonth =
          month && /^\d{4}-\d{2}$/.test(month.trim())
            ? month.trim()
            : getTodayDateStr().slice(0, 7);
        const [dataset, expectedRevision] = await Promise.all([
          fetchScopedDataset({ activeMonth: targetMonth }),
          readCurrentDataRevision(),
        ]);
        const plan = planDeleteFundLedgerEntry(dataset, entryId, targetMonth);
        await commitMutationPlanWithRevisionGuard(plan, actor.email, expectedRevision);
        return plan.result;
      } catch (err) {
        mapFirebaseError(err);
      }
    });
  },

  async markDuePaid(
    idToken: string,
    payload: MarkDuePaidPayload
  ): Promise<{ monthlyBill: MonthlyBillData; debts: SeparatedDebtsData }> {
    return trackWrite('markDuePaid', async () => {
      try {
        const actor = await assertAdminActor(idToken);
        const db = getFirebaseDb();
        const [targetDueSnap, expectedRevision] = await Promise.all([
          getDoc(doc(db, 'monthly_dues', payload.dueId)),
          readCurrentDataRevision(),
        ]);
        if (!targetDueSnap.exists()) {
          throw new ApiClientError('NOT_FOUND', `Không tìm thấy khoản thu ${payload.dueId}`, 404);
        }
        const targetDue = targetDueSnap.data() as MonthlyDue;
        const dataset = await fetchScopedDataset({ activeMonth: targetDue.month });
        dataset.monthly_dues = dedupeById([...dataset.monthly_dues, targetDue], (d) => d.due_id);
        const plan = planMarkDuePaid(dataset, payload, actor.email);
        await commitMutationPlanWithRevisionGuard(plan, actor.email, expectedRevision);
        return plan.result;
      } catch (err) {
        mapFirebaseError(err);
      }
    });
  },

  async closeMonth(idToken: string, payload: CloseMonthPayload): Promise<MonthlyBillData> {
    return trackWrite('closeMonth', async () => {
      try {
        const actor = await assertAdminActor(idToken);
        const [dataset, expectedRevision] = await Promise.all([
          fetchScopedDataset({ activeMonth: payload.month }),
          readCurrentDataRevision(),
        ]);
        const plan = planCloseMonth(dataset, payload, actor.email);
        await commitMutationPlanWithRevisionGuard(plan, actor.email, expectedRevision);
        return plan.result;
      } catch (err) {
        mapFirebaseError(err);
      }
    });
  },

  async updateMonthlyBillChecklist(
    idToken: string,
    payload: UpdateMonthlyBillChecklistPayload
  ): Promise<MonthlyBillData> {
    return trackWrite('updateMonthlyBillChecklist', async () => {
      try {
        const actor = await assertAdminActor(idToken);
        const [dataset, expectedRevision] = await Promise.all([
          fetchScopedDataset({ activeMonth: payload.month }),
          readCurrentDataRevision(),
        ]);
        const plan = planUpdateMonthlyBillChecklist(dataset, payload, actor.email);
        await commitMutationPlanWithRevisionGuard(plan, actor.email, expectedRevision);
        return plan.result;
      } catch (err) {
        mapFirebaseError(err);
      }
    });
  },

  async upsertMember(idToken: string, payload: UpsertMemberPayload): Promise<{ member: Member }> {
    return trackWrite('upsertMember', async () => {
      try {
        const actor = await assertAdminActor(idToken);
        const db = getFirebaseDb();
        const [settings, membersSnap, privSnap] = await Promise.all([
          fetchSettingsDoc(),
          getDocs(collection(db, 'members')),
          getDocs(collection(db, 'members_private')),
        ]);
        const dataset: ClubDataset = {
          settings,
          members: snapToDocs<Member>(membersSnap),
          members_private: snapToDocs<MemberPrivateRecord>(privSnap),
          sessions: [],
          attendance: [],
          session_items: [],
          schedule: [],
          monthly_bills: [],
          monthly_dues: [],
          settlements: [],
          editors: [],
        };
        const plan = planUpsertMember(dataset, payload);
        await commitMutationPlan(plan, actor.email);
        return plan.result;
      } catch (err) {
        mapFirebaseError(err);
      }
    });
  },

  async fetchMembersPrivate(idToken: string): Promise<MemberPrivateRecord[]> {
    try {
      await assertAdminActor(idToken);
      const db = getFirebaseDb();
      const [privSnap, membersSnap] = await Promise.all([
        getDocs(collection(db, 'members_private')).catch((err) => {
          console.warn(
            '[Firestore] Không đọc được members_private (hãy Publish firebase/firestore.rules mới nhất):',
            err
          );
          return null;
        }),
        getDocs(collection(db, 'members')),
      ]);
      const privById = new Map<string, MemberPrivateRecord>(
        (privSnap ? snapToDocs<MemberPrivateRecord>(privSnap) : []).map((p) => [p.member_id, p])
      );
      return snapToDocs<Member>(membersSnap).map((m) => {
        const p = privById.get(m.member_id);
        return {
          member_id: m.member_id,
          phone: String(p?.phone ?? m.phone ?? '').trim(),
          email: String(p?.email ?? m.email ?? '').trim().toLowerCase(),
          updated_at: p?.updated_at || m.updated_at,
        };
      });
    } catch (err) {
      mapFirebaseError(err);
    }
  },

  async updateSettings(
    idToken: string,
    payload: UpdateSettingsPayload
  ): Promise<{ settings: SettingsMap }> {
    return trackWrite('updateSettings', async () => {
      try {
        const actor = await assertAdminActor(idToken);
        const settings = await fetchSettingsDoc();
        const dataset: ClubDataset = {
          settings,
          members: [],
          sessions: [],
          attendance: [],
          session_items: [],
          schedule: [],
          monthly_bills: [],
          monthly_dues: [],
          settlements: [],
          editors: [],
        };
        const plan = planUpdateSettings(dataset, payload, actor.email);
        await commitMutationPlan(plan, actor.email);
        return plan.result;
      } catch (err) {
        mapFirebaseError(err);
      }
    });
  },

  async fetchEditors(idToken: string): Promise<Editor[]> {
    try {
      await assertAdminActor(idToken);
      const db = getFirebaseDb();
      const snap = await getDocs(collection(db, 'editors'));
      return snapToDocs<Editor>(snap);
    } catch (err) {
      mapFirebaseError(err);
    }
  },

  async manageEditors(idToken: string, payload: ManageEditorsPayload): Promise<Editor[]> {
    return trackWrite('manageEditors', async () => {
      try {
        const actor = await assertAdminActor(idToken);
        const db = getFirebaseDb();
        const [settings, editorsSnap] = await Promise.all([
          fetchSettingsDoc(),
          getDocs(collection(db, 'editors')),
        ]);
        const dataset: ClubDataset = {
          settings,
          editors: snapToDocs<Editor>(editorsSnap),
          members: [],
          sessions: [],
          attendance: [],
          session_items: [],
          schedule: [],
          monthly_bills: [],
          monthly_dues: [],
          settlements: [],
        };
        const plan = planManageEditors(dataset, payload, actor.email, actor.role);
        await commitMutationPlan(plan, actor.email);
        return plan.result;
      } catch (err) {
        mapFirebaseError(err);
      }
    });
  },

  subscribeChanges(onRevision: (rev: number) => void): () => void {
    if (!isFirebaseConfigured()) return () => {};
    const db = getFirebaseDb();
    let isFirst = true;
    return onSnapshot(
      doc(db, '_meta', 'sync_state'),
      (snap) => {
        if (isFirst) {
          isFirst = false;
          return;
        }
        const rev = Number(snap.data()?.dataRevision || 0);
        if (rev > 0 && rev !== lastSelfWrittenRevision) onRevision(rev);
      },
      () => {
        // Ignore transient offline snapshot listener error
      }
    );
  },
};

// ============================================================================
// CLUB SECURITY HELPERS (WHITELIST + INVITE CODE)
// ============================================================================

function normalizeAllowedEmailRecord(raw: Record<string, unknown>, docId: string): AllowedEmailRecord {
  const email = String(raw.email || docId || '').trim().toLowerCase();
  const joinedRaw = String(raw.joined_via || 'ADMIN').toUpperCase();
  const joined_via: AllowedEmailRecord['joined_via'] =
    joinedRaw === 'INVITE_CODE' ? 'INVITE_CODE' : joinedRaw === 'SYNC' ? 'SYNC' : 'ADMIN';
  return {
    email,
    name: String(raw.name || email.split('@')[0] || '').trim(),
    is_active: raw.is_active !== false,
    joined_via,
    added_by: raw.added_by ? String(raw.added_by) : undefined,
    added_at: String(raw.added_at || ''),
  };
}

export async function redeemClubInviteCode(
  idToken: string,
  code: string
): Promise<VerifyEditorResponse> {
  try {
    const actor = resolveCurrentActor(idToken);
    const trimmedCode = String(code || '').trim();
    if (!trimmedCode) {
      throw new ApiClientError('BAD_REQUEST', 'Vui lòng nhập mã mời CLB.', 400);
    }
    const db = getFirebaseDb();
    try {
      await setDoc(doc(db, 'allowed_emails', actor.email), {
        email: actor.email,
        name: actor.name || actor.email.split('@')[0],
        invite_code: trimmedCode,
        joined_via: 'INVITE_CODE',
        is_active: true,
        added_at: nowIsoVN(),
      });
    } catch (err) {
      const codeStr =
        typeof err === 'object' && err && 'code' in err ? String((err as { code: unknown }).code) : '';
      const msg = err instanceof Error ? err.message : '';
      if (codeStr === 'permission-denied' || msg.includes('Missing or insufficient permissions')) {
        throw new ApiClientError(
          'FORBIDDEN',
          'Mã mời CLB không đúng hoặc đang bị tắt. Hãy hỏi Thủ quỹ / Admin mã mời mới nhất.',
          403
        );
      }
      throw err;
    }
    const info = await verifyActorEditorRole(idToken);
    return {
      authorized: true,
      isEditor: info.isEditor,
      isClubMember: info.isClubMember,
      email: info.email,
      name: info.name,
      role: info.role,
      linkedMemberId: info.linkedMemberId,
    };
  } catch (err) {
    mapFirebaseError(err);
  }
}

export async function fetchAllowedEmails(idToken: string): Promise<AllowedEmailRecord[]> {
  try {
    await assertAdminActor(idToken);
    const db = getFirebaseDb();
    const snap = await getDocs(collection(db, 'allowed_emails'));
    return snap.docs
      .map((d) => normalizeAllowedEmailRecord(d.data() as Record<string, unknown>, d.id))
      .sort((a, b) => a.email.localeCompare(b.email));
  } catch (err) {
    mapFirebaseError(err);
  }
}

export async function upsertAllowedEmail(
  idToken: string,
  payload: { email: string; name?: string; isActive?: boolean }
): Promise<AllowedEmailRecord[]> {
  return trackWrite('upsertAllowedEmail', async () => {
    try {
      const actor = await assertAdminActor(idToken);
      const email = String(payload.email || '').trim().toLowerCase();
      if (!email || !email.includes('@')) {
        throw new ApiClientError('BAD_REQUEST', 'Email không hợp lệ.', 400);
      }
      const db = getFirebaseDb();
      const ref = doc(db, 'allowed_emails', email);
      const existing = await getDoc(ref);
      const existingData = existing.exists()
        ? (existing.data() as Record<string, unknown>)
        : undefined;
      await setDoc(ref, {
        email,
        name: String(payload.name ?? existingData?.name ?? email.split('@')[0]).trim(),
        is_active: payload.isActive ?? true,
        joined_via: existingData?.joined_via === 'INVITE_CODE' ? 'INVITE_CODE' : 'ADMIN',
        added_by: actor.email,
        added_at: String(existingData?.added_at || nowIsoVN()),
      });
      return fetchAllowedEmails(idToken);
    } catch (err) {
      mapFirebaseError(err);
    }
  });
}

export async function deleteAllowedEmail(
  idToken: string,
  email: string
): Promise<AllowedEmailRecord[]> {
  return trackWrite('deleteAllowedEmail', async () => {
    try {
      await assertAdminActor(idToken);
      const cleanEmail = String(email || '').trim().toLowerCase();
      if (!cleanEmail) {
        throw new ApiClientError('BAD_REQUEST', 'Thiếu email cần xóa.', 400);
      }
      const db = getFirebaseDb();
      await deleteDoc(doc(db, 'allowed_emails', cleanEmail));
      return fetchAllowedEmails(idToken);
    } catch (err) {
      mapFirebaseError(err);
    }
  });
}

export async function syncAllowedEmailsFromMembersAndEditors(
  idToken: string
): Promise<{ added: number; total: number; list: AllowedEmailRecord[] }> {
  return trackWrite('syncAllowedEmails', async () => {
    try {
      const actor = await assertAdminActor(idToken);
      const db = getFirebaseDb();
      const [editorsSnap, membersSnap, privSnap, existingSnap] = await Promise.all([
        getDocs(collection(db, 'editors')),
        getDocs(collection(db, 'members')),
        getDocs(collection(db, 'members_private')).catch(() => null),
        getDocs(collection(db, 'allowed_emails')),
      ]);

      const memberNameById = new Map<string, string>(
        snapToDocs<Member>(membersSnap).map((m) => [m.member_id, m.name])
      );
      const existingEmails = new Set<string>(
        existingSnap.docs.map((d) => String(d.data()?.email || d.id).trim().toLowerCase())
      );

      const candidates = new Map<string, string>();
      for (const ed of snapToDocs<Editor>(editorsSnap)) {
        const e = String(ed.email || '').trim().toLowerCase();
        if (e && ed.is_active !== false) {
          candidates.set(e, String(ed.name || e.split('@')[0]).trim());
        }
      }
      if (privSnap) {
        for (const priv of snapToDocs<MemberPrivateRecord>(privSnap)) {
          const e = String(priv.email || '').trim().toLowerCase();
          if (e && e.includes('@') && !candidates.has(e)) {
            const name = memberNameById.get(priv.member_id) || e.split('@')[0];
            candidates.set(e, name);
          }
        }
      }
      for (const m of snapToDocs<Member>(membersSnap)) {
        const e = String(m.email || '').trim().toLowerCase();
        if (e && e.includes('@') && !candidates.has(e)) {
          candidates.set(e, String(m.name || e.split('@')[0]).trim());
        }
      }

      const toAdd = Array.from(candidates.entries()).filter(([e]) => !existingEmails.has(e));
      const now = nowIsoVN();
      for (let i = 0; i < toAdd.length; i += BATCH_CHUNK_SIZE) {
        const batch = writeBatch(db);
        for (const [email, name] of toAdd.slice(i, i + BATCH_CHUNK_SIZE)) {
          batch.set(doc(db, 'allowed_emails', email), {
            email,
            name,
            is_active: true,
            joined_via: 'SYNC',
            added_by: actor.email,
            added_at: now,
          });
        }
        await batch.commit();
      }

      const list = await fetchAllowedEmails(idToken);
      return { added: toAdd.length, total: list.length, list };
    } catch (err) {
      mapFirebaseError(err);
    }
  });
}

export async function fetchClubInviteConfig(idToken: string): Promise<ClubInviteConfig | null> {
  try {
    await assertAdminActor(idToken);
    const db = getFirebaseDb();
    const snap = await getDoc(doc(db, 'club_security', 'invite'));
    if (!snap.exists()) return null;
    const data = snap.data() as Record<string, unknown>;
    return {
      code: String(data.code || ''),
      enabled: data.enabled === true,
      updated_at: String(data.updated_at || ''),
      updated_by: String(data.updated_by || ''),
    };
  } catch (err) {
    mapFirebaseError(err);
  }
}

export async function saveClubInviteConfig(
  idToken: string,
  payload: { code: string; enabled: boolean }
): Promise<ClubInviteConfig> {
  return trackWrite('saveClubInviteConfig', async () => {
    try {
      const actor = await assertAdminActor(idToken);
      const trimmedCode = String(payload.code || '').trim();
      if (payload.enabled && trimmedCode.length < 8) {
        throw new ApiClientError(
          'BAD_REQUEST',
          'Mã mời CLB phải có ít nhất 8 ký tự khi đang bật để tránh bị dò mã.',
          400
        );
      }
      const next: ClubInviteConfig = {
        code: trimmedCode,
        enabled: Boolean(payload.enabled),
        updated_at: nowIsoVN(),
        updated_by: actor.email,
      };
      const db = getFirebaseDb();
      await setDoc(doc(db, 'club_security', 'invite'), next);
      return next;
    } catch (err) {
      mapFirebaseError(err);
    }
  });
}

export async function fetchFullExportDataset(): Promise<ClubDataset> {
  try {
    const db = getFirebaseDb();
    const [
      settings,
      membersSnap,
      sessionsSnap,
      attendanceSnap,
      sessionItemsSnap,
      scheduleSnap,
      billsSnap,
      duesSnap,
      settlementsSnap,
      fundLedgerSnap,
      manualDebtsSnap,
    ] = await Promise.all([
      fetchSettingsDoc(),
      getDocs(collection(db, 'members')),
      getDocs(collection(db, 'sessions')),
      getDocs(collection(db, 'attendance')),
      getDocs(collection(db, 'session_items')).catch(() => null),
      getDocs(collection(db, 'schedule')).catch(() => null),
      getDocs(collection(db, 'monthly_bills')),
      getDocs(collection(db, 'monthly_dues')),
      getDocs(collection(db, 'settlements')),
      getDocs(collection(db, 'fund_ledger')).catch(() => null),
      getDocs(collection(db, 'manual_debts')).catch(() => null),
    ]);

    return {
      settings,
      members: snapToDocs<Member>(membersSnap),
      sessions: snapToDocs<Session>(sessionsSnap),
      attendance: snapToDocs<Attendance>(attendanceSnap),
      session_items: sessionItemsSnap ? snapToDocs<SessionItem>(sessionItemsSnap) : [],
      schedule: scheduleSnap ? snapToDocs<ScheduleDay>(scheduleSnap) : [],
      monthly_bills: snapToDocs<MonthlyBill>(billsSnap),
      monthly_dues: snapToDocs<MonthlyDue>(duesSnap),
      settlements: snapToDocs<Settlement>(settlementsSnap),
      fund_ledger: fundLedgerSnap ? snapToDocs<FundLedgerEntry>(fundLedgerSnap) : [],
      manual_debts: manualDebtsSnap ? snapToDocs<ManualDebt>(manualDebtsSnap) : [],
      editors: [],
    };
  } catch (err) {
    mapFirebaseError(err);
  }
}

export async function resetAccountingDataOnFirestore(
  idToken: string,
  payload: ResetAccountingPayload
): Promise<ResetAccountingResult> {
  try {
    const actor = await assertEditorActor(idToken);
    if (actor.role !== 'ADMIN') {
      throw new ApiClientError('FORBIDDEN', 'Chỉ ADMIN mới được Reset dữ liệu kế toán.', 403);
    }

    return trackWrite('resetAccountingData', async () => {
      const db = getFirebaseDb();
      const [
        settings,
        sessionsSnap,
        attendanceSnap,
        sessionItemsSnap,
        billsSnap,
        duesSnap,
        settlementsSnap,
        fundLedgerSnap,
        manualDebtsSnap,
        scheduleSnap,
      ] = await Promise.all([
        fetchSettingsDoc(),
        getDocs(collection(db, 'sessions')),
        getDocs(collection(db, 'attendance')),
        getDocs(collection(db, 'session_items')).catch(() => null),
        getDocs(collection(db, 'monthly_bills')),
        getDocs(collection(db, 'monthly_dues')),
        getDocs(collection(db, 'settlements')),
        getDocs(collection(db, 'fund_ledger')).catch(() => null),
        getDocs(collection(db, 'manual_debts')).catch(() => null),
        payload.includeSchedule
          ? getDocs(collection(db, 'schedule')).catch(() => null)
          : Promise.resolve(null),
      ]);

      const dataset: ClubDataset = {
        settings,
        members: [],
        sessions: snapToDocs<Session>(sessionsSnap),
        attendance: snapToDocs<Attendance>(attendanceSnap),
        session_items: sessionItemsSnap ? snapToDocs<SessionItem>(sessionItemsSnap) : [],
        schedule: scheduleSnap ? snapToDocs<ScheduleDay>(scheduleSnap) : [],
        monthly_bills: snapToDocs<MonthlyBill>(billsSnap),
        monthly_dues: snapToDocs<MonthlyDue>(duesSnap),
        settlements: snapToDocs<Settlement>(settlementsSnap),
        fund_ledger: fundLedgerSnap ? snapToDocs<FundLedgerEntry>(fundLedgerSnap) : [],
        manual_debts: manualDebtsSnap ? snapToDocs<ManualDebt>(manualDebtsSnap) : [],
        editors: [],
      };

      const plan = planResetAccounting(dataset, payload, actor.email, actor.role);
      await commitMutationPlan(plan, actor.email);
      return plan.result;
    });
  } catch (err) {
    if (err instanceof ApiClientError) throw err;
    mapFirebaseError(err);
  }
}
