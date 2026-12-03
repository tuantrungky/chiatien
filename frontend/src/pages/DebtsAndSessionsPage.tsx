import { useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  AlertCircle,
  ArrowRight,
  Calendar,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  Edit3,
  ExternalLink,
  FileSpreadsheet,
  History,
  Home,
  Loader2,
  Plus,
  QrCode,
  Receipt,
  RotateCcw,
  Scale,
  Search,
  Sparkles,
  Trash2,
  Trophy,
  UserCheck,
  UserCog,
  Users,
  Utensils,
  Wallet,
  X,
} from 'lucide-react';
import { CombinedReconciliationTab } from '../components/debts/CombinedReconciliationTab';
import MemberDebtManagerModal, { FUND_LABELS } from '../components/debts/MemberDebtManagerModal';
import { PaymentHistoryTab } from '../components/debts/PaymentHistoryTab';
import { DebtFilterBar } from '../components/DebtFilterBar';
import { MyDebtFilterBar } from '../components/MyDebtFilterBar';
import { OverdueBadge } from '../components/OverdueBadge';
import type { VietQRModalData } from '../components/VietQRModal';
import { useAuth } from '../contexts/AuthContext';
import { useToast } from '../contexts/ToastContext';
import {
  confirmPayment,
  deleteManualDebt,
  deleteSession,
  fetchSessionDetail,
  markDuePaid,
  markManualDebtPaid,
  undoSettlement,
} from '../services/api';
import type {
  Attendance,
  BadmintonCostDetail,
  BootstrapData,
  FundAccountId,
  ManualDebtItem,
  SeparatedDebtsData,
  Session,
  SessionDetailData,
  SimplifiedDebtResult,
} from '../types';
import { formatDateVN, formatShortDateVN, getTodayDateStr } from '../utils/dateFilters';
import {
  DEFAULT_DEBT_FILTER,
  countActiveDebtFilters,
  extractCollectorOptions,
  extractDateOptions,
  filterDebts,
  normalizeViText,
  type DebtFilterState,
} from '../utils/debtFilters';
import { getOverdueInfo } from '../utils/overdue';
import { formatVND } from '../utils/vietqr';
import { buildDebtsZaloMessage } from '../utils/zaloShare';

interface DebtsAndSessionsPageProps {
  bootstrap: BootstrapData | null;
  debts: SeparatedDebtsData | null;
  simplifiedDrinkingDebts: SimplifiedDebtResult;
  sessions: Session[];
  onOpenQr: (data: VietQRModalData) => void;
  onRefreshAll: () => Promise<boolean>;
  onEditSession: (session: Session) => void;
  onCreateNewSession: (type: 'BADMINTON' | 'DRINKING') => void;
  onOpenExport?: () => void;
}

type SessionTypeFilter = 'ALL' | 'BADMINTON' | 'BADMINTON_FIXED' | 'BADMINTON_ADHOC' | 'DRINKING';

function parseSessionFilterParam(raw: string | null): SessionTypeFilter {
  if (
    raw === 'BADMINTON' ||
    raw === 'BADMINTON_FIXED' ||
    raw === 'BADMINTON_ADHOC' ||
    raw === 'DRINKING'
  ) {
    return raw;
  }
  return 'ALL';
}

export function DebtsAndSessionsPage({
  bootstrap,
  debts,
  simplifiedDrinkingDebts,
  sessions,
  onOpenQr,
  onRefreshAll,
  onEditSession,
  onCreateNewSession,
  onOpenExport,
}: DebtsAndSessionsPageProps) {
  const { isAdmin, idToken, myMemberId, setMyMemberId, handleApiError } = useAuth();
  const toast = useToast();
  const [searchParams, setSearchParams] = useSearchParams();
  const todayStr = getTodayDateStr();
  const [debtManagerOpen, setDebtManagerOpen] = useState(false);
  const [debtManagerMemberId, setDebtManagerMemberId] = useState<string | undefined>(undefined);
  const [debtManagerTab, setDebtManagerTab] = useState<'OVERVIEW' | 'CREATE_MANUAL'>('OVERVIEW');
  const [editingManualDebt, setEditingManualDebt] = useState<ManualDebtItem | null>(null);
  const [subTab, setSubTab] = useState<'DEBTS' | 'RECONCILE' | 'HISTORY' | 'SESSIONS'>(() => {
    const tab = searchParams.get('tab');
    if (tab === 'sessions') return 'SESSIONS';
    if (tab === 'reconcile') return 'RECONCILE';
    if (tab === 'history') return 'HISTORY';
    return 'DEBTS';
  });
  const reconcileMonthParam = searchParams.get('month') || undefined;
  const [debtViewMode, setDebtViewMode] = useState<'ALL' | 'MINE'>('ALL');
  const [debtFilters, setDebtFilters] = useState<DebtFilterState>(DEFAULT_DEBT_FILTER);
  const [showAllBadminton, setShowAllBadminton] = useState<boolean>(false);
  const [showAllDrinking, setShowAllDrinking] = useState<boolean>(false);
  const [expandedTransferKey, setExpandedTransferKey] = useState<string | null>(null);
  const [sessionFilter, setSessionFilter] = useState<SessionTypeFilter>(() =>
    parseSessionFilterParam(searchParams.get('type'))
  );
  const [sessionSearch, setSessionSearch] = useState<string>('');
  const [sessionPayerId, setSessionPayerId] = useState<string>('');
  const [sessionDateFilter, setSessionDateFilter] = useState<string>('');
  const [expandedSessionId, setExpandedSessionId] = useState<string | null>(null);
  const [sessionDetailCache, setSessionDetailCache] = useState<Record<string, SessionDetailData>>({});
  const [loadingSessionId, setLoadingSessionId] = useState<string | null>(null);
  const pendingScrollSessionIdRef = useRef<string | null>(null);

  useEffect(() => {
    const tabParam = searchParams.get('tab');
    const typeParam = searchParams.get('type');
    const sessionIdParam = searchParams.get('sessionId');
    const dateParam = searchParams.get('date');
    const sourceParam = searchParams.get('source');

    setSubTab(
      tabParam === 'sessions'
        ? 'SESSIONS'
        : tabParam === 'reconcile'
        ? 'RECONCILE'
        : tabParam === 'history'
        ? 'HISTORY'
        : 'DEBTS'
    );

    if (tabParam === 'sessions') {
      if (typeParam !== null) {
        setSessionFilter(parseSessionFilterParam(typeParam));
      } else if (sessionIdParam) {
        setSessionFilter('ALL');
      }
      if (sessionIdParam) {
        setSessionSearch('');
        setSessionPayerId('');
        setSessionDateFilter('');
        setExpandedSessionId(sessionIdParam);
        pendingScrollSessionIdRef.current = sessionIdParam;
      }
    } else if (!tabParam) {
      if (typeParam !== null) {
        setSessionFilter(parseSessionFilterParam(typeParam));
      }
      if (dateParam || sourceParam) {
        const validSource =
          sourceParam === 'FIXED' ||
          sourceParam === 'ADHOC' ||
          sourceParam === 'GUEST' ||
          sourceParam === 'DRINKING'
            ? sourceParam
            : 'ALL';
        setDebtFilters((prev) => ({
          ...prev,
          ...(dateParam && /^\d{4}-\d{2}-\d{2}$/.test(dateParam) ? { dateFilter: dateParam } : {}),
          ...(sourceParam ? { sourceFilter: validSource } : {}),
        }));
        setShowAllBadminton(true);
        setShowAllDrinking(true);
      }
    }
  }, [searchParams]);

  useEffect(() => {
    if (subTab !== 'SESSIONS' || !expandedSessionId) return;
    if (!sessionDetailCache[expandedSessionId]) {
      setLoadingSessionId(expandedSessionId);
      void fetchSessionDetail(expandedSessionId)
        .then((detail) => {
          setSessionDetailCache((prev) => ({ ...prev, [expandedSessionId]: detail }));
        })
        .catch(() => {
          // Ignore
        })
        .finally(() => {
          setLoadingSessionId((curr) => (curr === expandedSessionId ? null : curr));
        });
    }
    if (pendingScrollSessionIdRef.current === expandedSessionId) {
      pendingScrollSessionIdRef.current = null;
      const targetId = `session-card-${expandedSessionId}`;
      const timer = setTimeout(() => {
        document.getElementById(targetId)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }, 100);
      return () => clearTimeout(timer);
    }
  }, [subTab, expandedSessionId, sessionDetailCache]);

  const handleSelectSubTab = (nextTab: 'DEBTS' | 'RECONCILE' | 'HISTORY' | 'SESSIONS') => {
    setSubTab(nextTab);
    if (nextTab === 'DEBTS') {
      setSearchParams({}, { replace: true });
    } else if (nextTab === 'RECONCILE') {
      const nextParams: Record<string, string> = { tab: 'reconcile' };
      if (reconcileMonthParam) nextParams.month = reconcileMonthParam;
      setSearchParams(nextParams, { replace: true });
    } else if (nextTab === 'HISTORY') {
      setSearchParams({ tab: 'history' }, { replace: true });
    } else {
      const nextParams: Record<string, string> = { tab: 'sessions' };
      if (sessionFilter !== 'ALL') {
        nextParams.type = sessionFilter;
      }
      setSearchParams(nextParams, { replace: true });
    }
  };

  const handleSelectSessionFilter = (nextFilter: SessionTypeFilter) => {
    setSessionFilter(nextFilter);
    const nextParams: Record<string, string> = { tab: 'sessions' };
    if (nextFilter !== 'ALL') {
      nextParams.type = nextFilter;
    }
    setSearchParams(nextParams, { replace: true });
  };
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [lastMarkedMonthlyDue, setLastMarkedMonthlyDue] = useState<{
    dueId: string;
    memberName: string;
  } | null>(null);

  const treasurer = useMemo(
    () =>
      bootstrap?.members.find(
        (m) => m.member_id === (debts?.treasurerMemberId || bootstrap.settings.treasurer_member_id)
      ),
    [bootstrap, debts]
  );

  const unpaidDrinkingBySession = useMemo(() => {
    const map = new Map<string, Attendance[]>();
    for (const att of debts?.drinking.unpaidAttendances || []) {
      if (!map.has(att.session_id)) map.set(att.session_id, []);
      map.get(att.session_id)!.push(att);
    }
    return map;
  }, [debts]);

  const unpaidBadmintonGuestBySession = useMemo(() => {
    const map = new Map<string, number>();
    for (const g of debts?.badminton.guestDues || []) {
      map.set(g.session_id, (map.get(g.session_id) || 0) + 1);
    }
    for (const a of debts?.badminton.adhocDues || []) {
      map.set(a.session_id, (map.get(a.session_id) || 0) + 1);
    }
    return map;
  }, [debts]);

  const memberNameById = useMemo(
    () => new Map((bootstrap?.members || []).map((m) => [m.member_id, m.name])),
    [bootstrap?.members]
  );

  const sessionPayerOptions = useMemo(() => {
    const map = new Map<string, { id: string; name: string; count: number }>();
    for (const s of sessions) {
      if (!s.payer_id) continue;
      const existing = map.get(s.payer_id);
      if (existing) {
        existing.count += 1;
      } else {
        map.set(s.payer_id, {
          id: s.payer_id,
          name: s.payer_name || memberNameById.get(s.payer_id) || s.payer_id,
          count: 1,
        });
      }
    }
    return Array.from(map.values()).sort((a, b) => a.name.localeCompare(b.name, 'vi'));
  }, [sessions, memberNameById]);

  const sessionDateOptions = useMemo(() => {
    const dayMap = new Map<string, number>();
    const monthMap = new Map<string, number>();
    for (const s of sessions) {
      const day = String(s.date || '').slice(0, 10);
      if (!day) continue;
      dayMap.set(day, (dayMap.get(day) || 0) + 1);
      const monthKey = `MONTH:${day.slice(0, 7)}`;
      monthMap.set(monthKey, (monthMap.get(monthKey) || 0) + 1);
    }
    const dayOpts = Array.from(dayMap.entries())
      .sort((a, b) => b[0].localeCompare(a[0]))
      .map(([value, count]) => ({ value, label: formatDateVN(value), count }));
    const monthOpts = Array.from(monthMap.entries())
      .sort((a, b) => b[0].localeCompare(a[0]))
      .map(([value, count]) => {
        const m = value.slice(6);
        const [yyyy, mm] = m.split('-');
        return { value, label: mm && yyyy ? `Tháng ${mm}/${yyyy}` : `Tháng ${m}`, count };
      });
    return [...dayOpts, ...monthOpts];
  }, [sessions]);

  const filteredSessions = useMemo(() => {
    const qNorm = normalizeViText(sessionSearch);
    const isMonth = sessionDateFilter.startsWith('MONTH:');
    const monthVal = isMonth ? sessionDateFilter.slice(6) : '';
    return sessions.filter((s) => {
      if (sessionFilter === 'BADMINTON' && s.type !== 'BADMINTON') return false;
      if (
        sessionFilter === 'BADMINTON_FIXED' &&
        !(s.type === 'BADMINTON' && s.billing_mode !== 'AD_HOC')
      ) {
        return false;
      }
      if (
        sessionFilter === 'BADMINTON_ADHOC' &&
        !(s.type === 'BADMINTON' && s.billing_mode === 'AD_HOC')
      ) {
        return false;
      }
      if (sessionFilter === 'DRINKING' && s.type !== 'DRINKING') return false;
      if (sessionPayerId && s.payer_id !== sessionPayerId) return false;
      if (sessionDateFilter) {
        const day = String(s.date || '').slice(0, 10);
        if (isMonth) {
          if (day.slice(0, 7) !== monthVal) return false;
        } else if (day !== sessionDateFilter) {
          return false;
        }
      }
      if (qNorm) {
        const haystack = normalizeViText(
          `${s.title} ${s.receipt_summary || ''} ${s.note || ''} ${s.payer_name || ''}`
        );
        if (!haystack.includes(qNorm)) return false;
      }
      return true;
    });
  }, [sessions, sessionFilter, sessionPayerId, sessionDateFilter, sessionSearch]);

  const handleToggleSessionDetail = async (sessionId: string, forceReload = false) => {
    if (!forceReload && expandedSessionId === sessionId) {
      setExpandedSessionId(null);
      return;
    }
    setExpandedSessionId(sessionId);
    if (forceReload || !sessionDetailCache[sessionId]) {
      setLoadingSessionId(sessionId);
      try {
        const detail = await fetchSessionDetail(sessionId);
        setSessionDetailCache((prev) => ({ ...prev, [sessionId]: detail }));
      } catch {
        // Ignore
      } finally {
        setLoadingSessionId(null);
      }
    }
  };

  const openDebtManager = (
    memberId?: string,
    tab: 'OVERVIEW' | 'CREATE_MANUAL' = 'OVERVIEW',
    manualDebt: ManualDebtItem | null = null
  ) => {
    setDebtManagerMemberId(memberId);
    setDebtManagerTab(tab);
    setEditingManualDebt(manualDebt);
    setDebtManagerOpen(true);
  };

  const handleMarkMonthlyDuePaid = async (dueId: string, memberName: string) => {
    if (!isAdmin || !idToken || busyKey) return;
    setBusyKey(dueId);
    setActionError(null);
    try {
      await markDuePaid(idToken, { dueId, isPaid: true });
      await onRefreshAll();
      setLastMarkedMonthlyDue({ dueId, memberName });
      toast.success(`Đã thu tiền cầu tháng của ${memberName}.`);
    } catch (err) {
      setActionError(handleApiError(err));
    } finally {
      setBusyKey(null);
    }
  };

  const handleUndoLastMonthlyDue = async () => {
    if (!isAdmin || !idToken || busyKey || !lastMarkedMonthlyDue) return;
    setBusyKey(`undo-${lastMarkedMonthlyDue.dueId}`);
    setActionError(null);
    try {
      await markDuePaid(idToken, { dueId: lastMarkedMonthlyDue.dueId, isPaid: false });
      await onRefreshAll();
      toast.success(`Đã hoàn tác thu tiền cầu tháng của ${lastMarkedMonthlyDue.memberName}.`);
      setLastMarkedMonthlyDue(null);
    } catch (err) {
      setActionError(handleApiError(err));
    } finally {
      setBusyKey(null);
    }
  };

  const handleMarkGuestDuePaid = async (
    attendanceId: string,
    memberId: string,
    amount: number,
    memberName: string,
    sessionId: string,
    creditorId?: string
  ) => {
    if (!isAdmin || !idToken || busyKey) return;
    setBusyKey(attendanceId);
    setActionError(null);
    try {
      await confirmPayment(idToken, {
        category: 'BADMINTON',
        mode: 'ITEMS',
        fromMemberId: memberId,
        toMemberId: creditorId || debts?.treasurerMemberId || treasurer?.member_id || '',
        attendanceIds: [attendanceId],
        amount,
        method: 'CASH',
      });
      if (expandedSessionId === sessionId) {
        await handleToggleSessionDetail(sessionId, true);
      }
      await onRefreshAll();
      toast.success(`Đã thu ${formatVND(amount)} của ${memberName}.`);
    } catch (err) {
      setActionError(handleApiError(err));
    } finally {
      setBusyKey(null);
    }
  };

  const handleConfirmDrinkingTransfer = async (
    tr: SimplifiedDebtResult['transfers'][number]
  ) => {
    if (!isAdmin || !idToken || busyKey) return;
    const key = `${tr.fromMember.member_id}-${tr.toMember.member_id}`;
    setBusyKey(key);
    setActionError(null);
    try {
      await confirmPayment(idToken, {
        category: 'DRINKING',
        mode: 'SIMPLIFIED_TRANSFER',
        fromMemberId: tr.fromMember.member_id,
        toMemberId: tr.toMember.member_id,
        amount: tr.amount,
        method: 'VIETQR',
        transferContent: tr.transferContent,
      });
      setSessionDetailCache({});
      await onRefreshAll();
      toast.success(
        `Đã xác nhận ${tr.fromMember.name} chuyển ${formatVND(tr.amount)} cho ${tr.toMember.name}.`
      );
    } catch (err) {
      setActionError(handleApiError(err));
    } finally {
      setBusyKey(null);
    }
  };

  const handleMarkDrinkingAttPaid = async (att: Attendance, receiverId: string) => {
    if (!isAdmin || !idToken || busyKey) return;
    setBusyKey(att.attendance_id);
    setActionError(null);
    try {
      await confirmPayment(idToken, {
        category: 'DRINKING',
        mode: 'ITEMS',
        fromMemberId: att.member_id,
        toMemberId: receiverId,
        attendanceIds: [att.attendance_id],
        amount: Math.abs(att.net_amount || att.fee_amount),
        method: 'CASH',
      });
      await handleToggleSessionDetail(att.session_id, true);
      await onRefreshAll();
      toast.success(`Đã gạch nợ nhậu cho ${att.member_name || att.member_id}.`);
    } catch (err) {
      setActionError(handleApiError(err));
    } finally {
      setBusyKey(null);
    }
  };

  const handleMarkManualDebtPaid = async (debt: ManualDebtItem) => {
    if (!isAdmin || !idToken || busyKey) return;
    setBusyKey(`man-pay-${debt.debt_id}`);
    setActionError(null);
    try {
      await markManualDebtPaid(idToken, {
        debtId: debt.debt_id,
        isPaid: true,
        method: 'CASH',
      });
      await onRefreshAll();
      toast.success(`Đã tất toán khoản "${debt.title}".`);
    } catch (err) {
      setActionError(handleApiError(err));
    } finally {
      setBusyKey(null);
    }
  };

  const handleDeleteManualDebt = async (debt: ManualDebtItem) => {
    if (!isAdmin || !idToken || busyKey) return;
    if (!window.confirm(`Xóa khoản "${debt.title}" (${formatVND(debt.amount)})?`)) return;
    setBusyKey(`man-del-${debt.debt_id}`);
    setActionError(null);
    try {
      await deleteManualDebt(idToken, debt.debt_id);
      await onRefreshAll();
      toast.success('Đã xóa khoản nợ tùy chỉnh.');
    } catch (err) {
      setActionError(handleApiError(err));
    } finally {
      setBusyKey(null);
    }
  };

  const handleDeleteSession = async (s: Session) => {
    if (!isAdmin || !idToken || busyKey) return;
    if (!window.confirm(`Bạn có chắc muốn xóa buổi "${s.title}" (${formatDateVN(s.date)})?`)) {
      return;
    }
    setBusyKey(s.session_id);
    setActionError(null);
    try {
      await deleteSession(idToken, s.session_id);
      if (expandedSessionId === s.session_id) setExpandedSessionId(null);
      await onRefreshAll();
      toast.success(`Đã xóa buổi "${s.title}".`);
    } catch (err) {
      setActionError(handleApiError(err));
    } finally {
      setBusyKey(null);
    }
  };

  const handleUndoSettlement = async (settlementId: string, label: string) => {
    if (!idToken) return;
    if (!window.confirm(`Hoàn tác gạch nợ "${label}"? Khoản nợ sẽ được khôi phục lại.`)) return;
    setBusyKey(`undo-${settlementId}`);
    setActionError(null);
    try {
      await undoSettlement(idToken, settlementId);
      await onRefreshAll();
      toast.success(`Đã hoàn tác gạch nợ: ${label}.`);
    } catch (err) {
      setActionError(handleApiError(err));
    } finally {
      setBusyKey(null);
    }
  };

  const handleCopyDebtsZalo = async () => {
    const msg = buildDebtsZaloMessage({
      clubName: bootstrap?.settings.club_name || 'Lông Ca Club',
      debts,
      simplifiedDrinkingDebts,
      treasurer,
      appUrl: window.location.origin,
      todayStr,
    });
    try {
      await navigator.clipboard.writeText(msg);
      toast.success('Đã copy tin nhắn nhắc nợ Zalo!');
    } catch {
      toast.error('Trình duyệt không cho phép copy tự động.');
    }
  };

  const collectorOptions = useMemo(
    () => extractCollectorOptions(debts, simplifiedDrinkingDebts, treasurer),
    [debts, simplifiedDrinkingDebts, treasurer]
  );
  const dateOptions = useMemo(
    () => extractDateOptions(debts, simplifiedDrinkingDebts),
    [debts, simplifiedDrinkingDebts]
  );
  const filteredDebts = useMemo(
    () =>
      filterDebts({
        debts,
        simplifiedDrinkingDebts,
        members: bootstrap?.members || [],
        treasurer,
        onlyMine: debtViewMode === 'MINE',
        myMemberId,
        filters: debtFilters,
      }),
    [debts, simplifiedDrinkingDebts, bootstrap?.members, treasurer, debtViewMode, myMemberId, debtFilters]
  );
  const activeFilterCount = countActiveDebtFilters(debtFilters);
  const onlyMine = debtViewMode === 'MINE' && Boolean(myMemberId);
  const badmintonTotal =
    activeFilterCount > 0 || onlyMine
      ? filteredDebts.filteredBadmintonTotal
      : debts?.badminton.totalOutstanding ?? 0;
  const drinkingTotal =
    activeFilterCount > 0 || onlyMine
      ? filteredDebts.filteredDrinkingTotal
      : simplifiedDrinkingDebts.totalOutstanding;
  const manualTotal =
    activeFilterCount > 0 || onlyMine
      ? filteredDebts.filteredManualTotal
      : debts?.manual?.totalMemberOwes ?? 0;

  const handleChangeDebtFilters = (next: DebtFilterState) => {
    setDebtFilters(next);
    setShowAllBadminton(false);
    setShowAllDrinking(false);
  };

  const handleChangeDebtViewMode = (mode: 'ALL' | 'MINE') => {
    setDebtViewMode(mode);
    setShowAllBadminton(false);
    setShowAllDrinking(false);
  };

  const DEBTS_LIST_LIMIT = 8;
  const visibleMonthlyDues = filteredDebts.monthlyDues;
  const visibleGuestDues = filteredDebts.guestDues;
  const visibleAdhocDues = filteredDebts.adhocDues;
  const visibleDrinkingTransfers = filteredDebts.drinkingTransfers;
  const visibleManualDebts = filteredDebts.manualDebts;

  const allBadmintonRowsCount =
    visibleMonthlyDues.length + visibleGuestDues.length + visibleAdhocDues.length;
  const badmintonHiddenCount = Math.max(0, allBadmintonRowsCount - DEBTS_LIST_LIMIT);
  const drinkingHiddenCount = Math.max(0, visibleDrinkingTransfers.length - DEBTS_LIST_LIMIT);

  // Giới hạn tối đa 8 dòng cầu lông khi chưa mở rộng (giữ đúng thứ tự monthly -> guest -> adhoc)
  const badmintonVisibleLimit = showAllBadminton ? allBadmintonRowsCount : DEBTS_LIST_LIMIT;
  const slicedMonthlyDues = visibleMonthlyDues.slice(0, badmintonVisibleLimit);
  const remainingAfterMonthly = Math.max(0, badmintonVisibleLimit - slicedMonthlyDues.length);
  const slicedGuestDues = visibleGuestDues.slice(0, remainingAfterMonthly);
  const remainingAfterGuest = Math.max(0, remainingAfterMonthly - slicedGuestDues.length);
  const slicedAdhocDues = visibleAdhocDues.slice(0, remainingAfterGuest);
  const slicedDrinkingTransfers = showAllDrinking
    ? visibleDrinkingTransfers
    : visibleDrinkingTransfers.slice(0, DEBTS_LIST_LIMIT);

  const totalHistoryCount =
    (debts?.badminton.paidMonthlyDues?.length ?? 0) +
    (debts?.badminton.recentSettlements?.length ?? 0) +
    (debts?.drinking.recentSettlements.length ?? 0) +
    (debts?.manual?.recentSettlements?.length ?? 0);

  return (
    <div className="space-y-3.5">
      {isAdmin && (
        <div className="flex items-center justify-between gap-2 bg-white rounded-2xl border border-slate-200 px-3.5 py-2.5 shadow-xs flex-wrap">
          <div className="min-w-0">
            <p className="text-xs font-bold text-slate-900">Công nợ &amp; Lịch sử buổi chơi</p>
            <p className="text-[11px] text-slate-500">
              Cầu lông nợ: <strong className="text-emerald-700">{formatVND(badmintonTotal)}</strong> · Nhậu nợ:{' '}
              <strong className="text-orange-600">{formatVND(drinkingTotal)}</strong>
              {(manualTotal > 0 || visibleManualDebts.length > 0) && (
                <>
                  {' '}
                  · Quỹ khác: <strong className="text-indigo-700">{formatVND(manualTotal)}</strong>
                </>
              )}
            </p>
          </div>
          <div className="flex items-center gap-1.5 flex-wrap shrink-0">
            <button
              type="button"
              onClick={() => openDebtManager(undefined, 'OVERVIEW')}
              className="inline-flex items-center gap-1 py-1.5 px-2.5 rounded-xl bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-200 text-xs font-bold cursor-pointer"
            >
              <UserCog className="w-3.5 h-3.5" />
              <span>Chỉnh sửa nợ user</span>
            </button>
            <button
              type="button"
              onClick={() => openDebtManager(undefined, 'CREATE_MANUAL')}
              className="inline-flex items-center gap-1 py-1.5 px-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold shadow-xs cursor-pointer"
            >
              <Wallet className="w-3.5 h-3.5" />
              <span>+ Khoản nợ / Điều chỉnh</span>
            </button>
            <button
              type="button"
              onClick={() => onCreateNewSession('BADMINTON')}
              className="inline-flex items-center gap-1 py-1.5 px-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold shadow-xs cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Cầu lông</span>
            </button>
            <button
              type="button"
              onClick={() => onCreateNewSession('DRINKING')}
              className="inline-flex items-center gap-1 py-1.5 px-3 rounded-xl bg-orange-500 hover:bg-orange-600 text-white text-xs font-bold shadow-xs cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Ăn nhậu</span>
            </button>
          </div>
        </div>
      )}

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-1 bg-slate-200/70 p-1 rounded-2xl">
        <button
          type="button"
          onClick={() => handleSelectSubTab('DEBTS')}
          className={`flex items-center justify-center gap-1.5 py-2 px-1.5 rounded-xl text-[11px] sm:text-sm font-bold transition cursor-pointer ${
            subTab === 'DEBTS'
              ? 'bg-white text-emerald-700 shadow-xs'
              : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          <Sparkles className="w-3.5 h-3.5 sm:w-4 sm:h-4 shrink-0" />
          <span className="truncate">
            Công nợ
            {allBadmintonRowsCount + visibleDrinkingTransfers.length + visibleManualDebts.length > 0
              ? ` (${allBadmintonRowsCount + visibleDrinkingTransfers.length + visibleManualDebts.length})`
              : ''}
          </span>
        </button>
        <button
          type="button"
          onClick={() => handleSelectSubTab('RECONCILE')}
          className={`flex items-center justify-center gap-1.5 py-2 px-1.5 rounded-xl text-[11px] sm:text-sm font-bold transition cursor-pointer ${
            subTab === 'RECONCILE'
              ? 'bg-white text-sky-700 shadow-xs'
              : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          <Scale className="w-3.5 h-3.5 sm:w-4 sm:h-4 shrink-0" />
          <span className="truncate">Đối soát gộp</span>
        </button>
        <button
          type="button"
          onClick={() => handleSelectSubTab('HISTORY')}
          className={`flex items-center justify-center gap-1.5 py-2 px-1.5 rounded-xl text-[11px] sm:text-sm font-bold transition cursor-pointer ${
            subTab === 'HISTORY'
              ? 'bg-white text-[#113b66] shadow-xs'
              : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          <Receipt className="w-3.5 h-3.5 sm:w-4 sm:h-4 shrink-0" />
          <span className="truncate">
            Lịch sử thu{totalHistoryCount > 0 ? ` (${totalHistoryCount})` : ''}
          </span>
        </button>
        <button
          type="button"
          onClick={() => handleSelectSubTab('SESSIONS')}
          className={`flex items-center justify-center gap-1.5 py-2 px-1.5 rounded-xl text-[11px] sm:text-sm font-bold transition cursor-pointer ${
            subTab === 'SESSIONS'
              ? 'bg-white text-emerald-700 shadow-xs'
              : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          <History className="w-3.5 h-3.5 sm:w-4 sm:h-4 shrink-0" />
          <span className="truncate">Lịch sử buổi ({sessions.length})</span>
        </button>
      </div>

      {actionError && (
        <div className="rounded-2xl bg-rose-50 border border-rose-200 p-3 flex items-start gap-2 text-xs text-rose-700">
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{actionError}</span>
        </div>
      )}

      {/* TAB 1: CÔNG NỢ TÁCH BIỆT 2 KHỐI */}
      {subTab === 'DEBTS' && (
        <div className="space-y-5">
          <div className="space-y-2.5">
            <MyDebtFilterBar
              members={bootstrap?.members || []}
              myMemberId={myMemberId}
              onSelectMemberId={setMyMemberId}
              viewMode={debtViewMode}
              onChangeViewMode={handleChangeDebtViewMode}
              debts={debts}
              simplifiedDrinkingDebts={simplifiedDrinkingDebts}
            />

            <DebtFilterBar
              filters={debtFilters}
              onChange={handleChangeDebtFilters}
              collectorOptions={collectorOptions}
              dateOptions={dateOptions}
              categoryCounts={filteredDebts.categoryCounts}
              totalFilteredCount={filteredDebts.totalFilteredCount}
              totalUnfilteredCount={filteredDebts.totalUnfilteredCount}
            />

            <div className="flex items-center justify-end gap-2 flex-wrap">
              {onOpenExport && (
                <button
                  type="button"
                  onClick={onOpenExport}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 text-xs font-bold cursor-pointer"
                >
                  <FileSpreadsheet className="w-3.5 h-3.5" />
                  <span>Xuất Excel</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => void handleCopyDebtsZalo()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-sky-50 hover:bg-sky-100 text-sky-800 border border-sky-200 text-xs font-bold cursor-pointer"
              >
                <Copy className="w-3.5 h-3.5" />
                <span>Copy tin nhắn nhắc nợ Zalo</span>
              </button>
            </div>
          </div>

          {/* THANH CHÚ THÍCH CÁC NGUỒN CÔNG NỢ KHỚP VỚI TAB ĐỐI SOÁT */}
          <div className="rounded-2xl bg-slate-50 border border-slate-200 px-3.5 py-2.5 flex items-center justify-between gap-2 flex-wrap text-[11px]">
            <div className="flex items-center gap-1.5 flex-wrap text-slate-700">
              <span className="font-bold text-slate-800">Nguồn công nợ:</span>
              <span className="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 font-bold">
                [1] Cầu tháng (Cố định)
              </span>
              <span className="text-slate-400">+</span>
              <span className="px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 font-bold">
                [2] Vãng lai &amp; Đánh lẻ
              </span>
              <span className="text-slate-400">+</span>
              <span className="px-2 py-0.5 rounded-full bg-orange-100 text-orange-800 font-bold">
                [3] Ăn nhậu
              </span>
              {((debts?.manual?.items.length ?? 0) > 0 || visibleManualDebts.length > 0) && (
                <>
                  <span className="text-slate-400">+</span>
                  <span className="px-2 py-0.5 rounded-full bg-indigo-100 text-indigo-800 font-bold">
                    [4] Quỹ khác / Nợ lẻ
                  </span>
                </>
              )}
            </div>
            <button
              type="button"
              onClick={() => handleSelectSubTab('RECONCILE')}
              className="font-bold text-sky-700 hover:text-sky-900 hover:underline cursor-pointer shrink-0"
            >
              Xem bảng gộp →
            </button>
          </div>

          {/* KHỐI 1+2: TIỀN CẦU LÔNG (THẲNG THỦ QUỸ / NGƯỜI ỨNG) */}
          {filteredDebts.showBadmintonSection && (
          <section className="bg-white rounded-2xl border border-emerald-200 shadow-xs overflow-hidden">
            <div className="px-4 py-3 bg-emerald-50/70 border-b border-emerald-100 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Trophy className="w-4 h-4 text-emerald-700" />
                <div>
                  <div className="flex items-center gap-2 flex-wrap">
                    <h2 className="text-sm font-bold text-emerald-950">[1 + 2] Tiền Cầu lông</h2>
                    <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-white/80 text-emerald-800">
                      {allBadmintonRowsCount} khoản
                    </span>
                  </div>
                  <p className="text-[11px] text-emerald-700">
                    Chuyển thẳng Thủ quỹ {treasurer?.name || ''} (riêng Đánh lẻ phát sinh trả người ứng tiền nếu không trích quỹ)
                  </p>
                </div>
              </div>
              <div className="text-right shrink-0">
                <span className="text-sm font-extrabold text-rose-600">
                  {formatVND(badmintonTotal)}
                </span>
                {(activeFilterCount > 0 || onlyMine) && (
                  <p className="text-[10px] font-semibold text-emerald-800">Đang lọc</p>
                )}
              </div>
            </div>

            {lastMarkedMonthlyDue && isAdmin && (
              <div className="mx-3 mt-3 rounded-xl bg-emerald-50 border border-emerald-200 px-3 py-2 flex items-center justify-between gap-2 text-xs text-emerald-900">
                <span>
                  Vừa xác nhận thu cầu tháng của <strong>{lastMarkedMonthlyDue.memberName}</strong>.
                </span>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => void handleUndoLastMonthlyDue()}
                    disabled={Boolean(busyKey)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white border border-emerald-300 text-emerald-800 font-bold hover:bg-emerald-100 cursor-pointer disabled:opacity-60"
                  >
                    <RotateCcw className="w-3 h-3" />
                    <span>Hoàn tác</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setLastMarkedMonthlyDue(null)}
                    className="text-emerald-700 hover:underline font-semibold cursor-pointer"
                  >
                    Ẩn
                  </button>
                </div>
              </div>
            )}

            {allBadmintonRowsCount === 0 ? (
              <div className="p-6 text-center text-xs sm:text-sm text-slate-500">
                {activeFilterCount > 0
                  ? 'Không có khoản nợ Cầu lông nào khớp bộ lọc.'
                  : onlyMine
                  ? 'Bạn không còn khoản nợ Cầu lông nào.'
                  : 'Không còn khoản nợ Cầu lông nào.'}
              </div>
            ) : (
              <>
              <div className="divide-y divide-slate-100">
                {slicedMonthlyDues.length > 0 && (
                  <div className="px-4 py-2 bg-emerald-50/50 flex items-center justify-between gap-2 text-[11px]">
                    <div className="flex items-center gap-1.5 font-bold text-emerald-900">
                      <span className="inline-flex items-center justify-center w-4 h-4 rounded-full bg-emerald-600 text-white text-[10px]">
                        1
                      </span>
                      <span>Cầu lông tháng (Cố định)</span>
                    </div>
                    <span className="font-semibold text-emerald-700">
                      {visibleMonthlyDues.length} khoản
                    </span>
                  </div>
                )}
                {slicedMonthlyDues.map((d) => {
                  const dateRef = d.issued_at || `${d.month}-01`;
                  const ov = getOverdueInfo(dateRef, todayStr);
                  const isMine = myMemberId === d.member_id;
                  return (
                    <div
                      key={d.due_id}
                      className={`p-3.5 flex items-center justify-between gap-2 flex-wrap ${
                        ov.rowClass || (isMine ? 'bg-sky-50/40' : '')
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="text-sm font-bold text-slate-900">{d.member_name}</span>
                          {isMine && (
                            <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-sky-600 text-white">
                              Bạn
                            </span>
                          )}
                          <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700">
                            Cầu T{d.month.slice(5, 7)}
                          </span>
                          {(d.credit_amount ?? 0) > 0 && (
                            <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-blue-50 text-blue-700">
                              Đã trừ {formatVND(d.credit_amount ?? 0)} góp cầu
                            </span>
                          )}
                          <OverdueBadge fromDate={dateRef} todayStr={todayStr} />
                        </div>
                        <p className="text-xs font-extrabold text-rose-600 mt-0.5">
                          {formatVND(d.amount)} → {treasurer?.name || 'Thủ quỹ'}
                        </p>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() =>
                            onOpenQr({
                              title: `${d.member_name} → Thủ quỹ (${treasurer?.name || ''})`,
                              subtitle: `Tiền cầu tháng ${d.month.slice(5, 7)}/${d.month.slice(0, 4)}`,
                              amount: d.amount,
                              transferContent: d.transferContent,
                              bankName: debts?.badminton.treasurerBank?.bankName || '',
                              bankBin: debts?.badminton.treasurerBank?.bankBin || '',
                              accountNo: debts?.badminton.treasurerBank?.accountNo || '',
                              accountName: debts?.badminton.treasurerBank?.accountName || '',
                              vietQrUrl: d.vietQrUrl,
                            })
                          }
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold cursor-pointer"
                        >
                          <QrCode className="w-3.5 h-3.5" />
                          <span>VietQR</span>
                        </button>

                        {isAdmin && (
                          <>
                            <button
                              type="button"
                              onClick={() => openDebtManager(d.member_id, 'OVERVIEW')}
                              className="inline-flex items-center gap-1 px-2 py-1.5 rounded-xl bg-amber-50 hover:bg-amber-100 text-amber-800 text-xs font-semibold cursor-pointer"
                              title="Chỉnh sửa khoản nợ của thành viên này"
                            >
                              <Edit3 className="w-3.5 h-3.5" />
                              <span>Sửa</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleMarkMonthlyDuePaid(d.due_id, d.member_name)}
                              disabled={Boolean(busyKey)}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold cursor-pointer disabled:opacity-60"
                            >
                              {busyKey === d.due_id ? (
                                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                              ) : (
                                <Check className="w-3.5 h-3.5" />
                              )}
                              <span>Đã thu</span>
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                  );
                })}

                {(slicedGuestDues.length > 0 || slicedAdhocDues.length > 0) && (
                  <div className="px-4 py-2 bg-amber-50/60 flex items-center justify-between gap-2 text-[11px]">
                    <div className="flex items-center gap-1.5 font-bold text-amber-900">
                      <span className="inline-flex items-center justify-center w-4 h-4 rounded-full bg-amber-600 text-white text-[10px]">
                        2
                      </span>
                      <span>Vãng lai &amp; Đánh lẻ phát sinh</span>
                    </div>
                    <span className="font-semibold text-amber-800">
                      {visibleGuestDues.length + visibleAdhocDues.length} khoản
                    </span>
                  </div>
                )}

                {slicedGuestDues.map((g) => {
                  const ov = getOverdueInfo(g.session_date, todayStr);
                  const isMine = myMemberId === g.member_id;
                  return (
                    <div
                      key={g.attendance_id}
                      className={`p-3.5 flex items-center justify-between gap-2 flex-wrap ${
                        ov.rowClass || (isMine ? 'bg-sky-50/40' : '')
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="text-sm font-bold text-slate-900">{g.member_name}</span>
                          {isMine && (
                            <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-sky-600 text-white">
                              Bạn
                            </span>
                          )}
                          <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-amber-100 text-amber-800">
                            Vãng lai {formatShortDateVN(g.session_date)}
                          </span>
                          <OverdueBadge fromDate={g.session_date} todayStr={todayStr} />
                        </div>
                        <p className="text-xs font-extrabold text-rose-600 mt-0.5">
                          {formatVND(g.amount)} → {treasurer?.name || 'Thủ quỹ'}
                        </p>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() =>
                            onOpenQr({
                              title: `${g.member_name} → Thủ quỹ (${treasurer?.name || ''})`,
                              subtitle: `${g.session_title} (${formatDateVN(g.session_date)})`,
                              amount: g.amount,
                              transferContent: g.transferContent,
                              bankName: debts?.badminton.treasurerBank?.bankName || '',
                              bankBin: debts?.badminton.treasurerBank?.bankBin || '',
                              accountNo: debts?.badminton.treasurerBank?.accountNo || '',
                              accountName: debts?.badminton.treasurerBank?.accountName || '',
                              vietQrUrl: g.vietQrUrl,
                            })
                          }
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold cursor-pointer"
                        >
                          <QrCode className="w-3.5 h-3.5" />
                          <span>VietQR</span>
                        </button>

                        {isAdmin && (
                          <>
                            <button
                              type="button"
                              onClick={() => openDebtManager(g.member_id, 'OVERVIEW')}
                              className="inline-flex items-center gap-1 px-2 py-1.5 rounded-xl bg-amber-50 hover:bg-amber-100 text-amber-800 text-xs font-semibold cursor-pointer"
                              title="Chỉnh sửa khoản nợ của thành viên này"
                            >
                              <Edit3 className="w-3.5 h-3.5" />
                              <span>Sửa</span>
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                void handleMarkGuestDuePaid(
                                  g.attendance_id,
                                  g.member_id,
                                  g.amount,
                                  g.member_name,
                                  g.session_id
                                )
                              }
                              disabled={Boolean(busyKey)}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold cursor-pointer disabled:opacity-60"
                            >
                              {busyKey === g.attendance_id ? (
                                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                              ) : (
                                <Check className="w-3.5 h-3.5" />
                              )}
                              <span>Đã thu</span>
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                  );
                })}

                {slicedAdhocDues.map((a) => {
                  const ov = getOverdueInfo(a.session_date, todayStr);
                  const isMine = myMemberId === a.member_id;
                  return (
                    <div
                      key={a.attendance_id}
                      className={`p-3.5 flex items-center justify-between gap-2 flex-wrap ${
                        ov.rowClass || (isMine ? 'bg-sky-50/40' : '')
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="text-sm font-bold text-slate-900">{a.member_name}</span>
                          {isMine && (
                            <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-sky-600 text-white">
                              Bạn
                            </span>
                          )}
                          <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-sky-100 text-sky-800">
                            Phát sinh {formatShortDateVN(a.session_date)}
                          </span>
                          <OverdueBadge fromDate={a.session_date} todayStr={todayStr} />
                        </div>
                        <p className="text-xs font-extrabold text-rose-600 mt-0.5">
                          {formatVND(a.amount)} → {a.creditor_name}
                        </p>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() =>
                            onOpenQr({
                              title: `${a.member_name} → ${a.creditor_name}`,
                              subtitle: `${a.session_title} (${formatDateVN(a.session_date)})`,
                              amount: a.amount,
                              transferContent: a.transferContent,
                              bankName: a.creditorBank?.bankName || '',
                              bankBin: a.creditorBank?.bankBin || '',
                              accountNo: a.creditorBank?.accountNo || '',
                              accountName: a.creditorBank?.accountName || '',
                              vietQrUrl: a.vietQrUrl,
                            })
                          }
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold cursor-pointer"
                        >
                          <QrCode className="w-3.5 h-3.5" />
                          <span>VietQR</span>
                        </button>

                        {isAdmin && (
                          <>
                            <button
                              type="button"
                              onClick={() => openDebtManager(a.member_id, 'OVERVIEW')}
                              className="inline-flex items-center gap-1 px-2 py-1.5 rounded-xl bg-amber-50 hover:bg-amber-100 text-amber-800 text-xs font-semibold cursor-pointer"
                              title="Chỉnh sửa khoản nợ của thành viên này"
                            >
                              <Edit3 className="w-3.5 h-3.5" />
                              <span>Sửa</span>
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                void handleMarkGuestDuePaid(
                                  a.attendance_id,
                                  a.member_id,
                                  a.amount,
                                  a.member_name,
                                  a.session_id,
                                  a.creditor_id
                                )
                              }
                              disabled={Boolean(busyKey)}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold cursor-pointer disabled:opacity-60"
                            >
                              {busyKey === a.attendance_id ? (
                                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                              ) : (
                                <Check className="w-3.5 h-3.5" />
                              )}
                              <span>Đã thu</span>
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
              {badmintonHiddenCount > 0 && (
                <button
                  type="button"
                  onClick={() => setShowAllBadminton((v) => !v)}
                  className="w-full py-2.5 px-4 border-t border-slate-100 bg-slate-50/70 hover:bg-slate-100 text-xs font-bold text-emerald-700 flex items-center justify-center gap-1 cursor-pointer"
                >
                  {showAllBadminton ? (
                    <>
                      <ChevronUp className="w-4 h-4" />
                      <span>Thu gọn</span>
                    </>
                  ) : (
                    <>
                      <ChevronDown className="w-4 h-4" />
                      <span>Xem thêm {badmintonHiddenCount} khoản nữa</span>
                    </>
                  )}
                </button>
              )}
              </>
            )}
          </section>
          )}

          {/* KHỐI 3: TIỀN ĂN NHẬU (TỐI ƯU NỘI BỘ NHÓM NHẬU) */}
          {filteredDebts.showDrinkingSection && (
          <section className="bg-white rounded-2xl border border-orange-200 shadow-xs overflow-hidden">
            <div className="px-4 py-3 bg-orange-50/70 border-b border-orange-100 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Utensils className="w-4 h-4 text-orange-600" />
                <div>
                  <div className="flex items-center gap-2 flex-wrap">
                    <h2 className="text-sm font-bold text-orange-950">[3] Tiền Ăn nhậu</h2>
                    <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-white/80 text-orange-800">
                      {visibleDrinkingTransfers.length} khoản
                    </span>
                  </div>
                  <p className="text-[11px] text-orange-700">
                    Tự cấn trừ món góp &amp; gộp các buổi nhậu chưa trả
                  </p>
                </div>
              </div>
              <div className="text-right shrink-0">
                <span className="text-sm font-extrabold text-rose-600">
                  {formatVND(drinkingTotal)}
                </span>
                {(activeFilterCount > 0 || onlyMine) && (
                  <p className="text-[10px] font-semibold text-orange-800">Đang lọc</p>
                )}
              </div>
            </div>

            {(simplifiedDrinkingDebts.imbalanceAmount ?? 0) !== 0 && (
              <div className="mx-4 mt-3 rounded-xl bg-amber-50 border border-amber-300 px-3 py-2 text-[11px] text-amber-900 flex items-start gap-2">
                <AlertCircle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                <span>
                  Lệch cân bằng nhậu{' '}
                  <strong>
                    {(simplifiedDrinkingDebts.imbalanceAmount ?? 0) > 0 ? '+' : ''}
                    {formatVND(simplifiedDrinkingDebts.imbalanceAmount ?? 0)}
                  </strong>{' '}
                  (do gạch nợ từng phần hoặc làm tròn). Hãy kiểm tra lịch sử gạch nợ bên dưới nếu cần hoàn tác.
                </span>
              </div>
            )}

            {visibleDrinkingTransfers.length === 0 ? (
              <div className="p-6 text-center text-xs sm:text-sm text-slate-500">
                {activeFilterCount > 0
                  ? 'Không có khoản nợ Ăn nhậu nào khớp bộ lọc.'
                  : onlyMine
                  ? 'Bạn không còn khoản nợ Ăn nhậu nào.'
                  : 'Không còn khoản nợ Ăn nhậu nào.'}
              </div>
            ) : (
              <>
              <div className="divide-y divide-slate-100">
                {slicedDrinkingTransfers.map((tr) => {
                  const key = `${tr.fromMember.member_id}-${tr.toMember.member_id}`;
                  const isExpanded = expandedTransferKey === key;
                  const isBusy = busyKey === key;
                  const oldestDate = tr.breakdownSessions.map((b) => b.sessionDate).sort()[0];
                  const ov = oldestDate ? getOverdueInfo(oldestDate, todayStr) : null;
                  const isMine = myMemberId === tr.fromMember.member_id;
                  const uniquePayers = Array.from(
                    new Set(tr.breakdownSessions.map((b) => b.payerName).filter(Boolean))
                  );
                  return (
                    <div
                      key={key}
                      className={`p-4 space-y-3 ${ov?.rowClass || (isMine ? 'bg-sky-50/40' : '')}`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="text-base font-bold text-slate-900">
                              {tr.fromMember.name}
                            </span>
                            {isMine && (
                              <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-sky-600 text-white">
                                Bạn
                              </span>
                            )}
                            <ArrowRight className="w-4 h-4 text-slate-400" />
                            <span className="text-base font-bold text-orange-700">
                              {tr.toMember.name}
                            </span>
                            {oldestDate && <OverdueBadge fromDate={oldestDate} todayStr={todayStr} />}
                            {tr.isSplitFromMultipleTransfers && (
                              <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-amber-100 text-amber-800">
                                Tổng nợ đã chia sang nhiều người nhận
                              </span>
                            )}
                          </div>
                          {tr.breakdownSessions.length === 1 ? (
                            <p className="text-xs text-slate-600 mt-0.5">
                              Bữa {formatShortDateVN(tr.breakdownSessions[0].sessionDate)} •{' '}
                              <span className="font-medium">{tr.breakdownSessions[0].sessionTitle}</span>
                              {tr.breakdownSessions[0].payerName && (
                                <span className="text-orange-700 font-semibold">
                                  {' '}
                                  • Người ứng tiền: {tr.breakdownSessions[0].payerName}
                                </span>
                              )}
                            </p>
                          ) : (
                            tr.breakdownSessions.length > 1 && (
                              <p className="text-xs text-slate-600 mt-0.5">
                                {tr.breakdownSessions.length} buổi nhậu
                                {uniquePayers.length > 0 && (
                                  <span className="text-orange-700 font-semibold">
                                    {' '}
                                    • Người ứng tiền: {uniquePayers.join(', ')}
                                  </span>
                                )}
                              </p>
                            )
                          )}
                          <p className="text-xs text-slate-500 mt-0.5 truncate">
                            Nội dung CK: <span className="font-mono">{tr.transferContent}</span>
                          </p>
                        </div>

                        <p className="text-lg font-extrabold text-rose-600 shrink-0">
                          {formatVND(tr.amount)}
                        </p>
                      </div>

                      <div className="flex items-center justify-between gap-2 flex-wrap">
                        <button
                          type="button"
                          onClick={() => setExpandedTransferKey(isExpanded ? null : key)}
                          className="inline-flex items-center gap-1 px-3 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold cursor-pointer"
                        >
                          {isExpanded ? (
                            <ChevronUp className="w-4 h-4" />
                          ) : (
                            <ChevronDown className="w-4 h-4" />
                          )}
                          <span>Chi tiết ({tr.breakdownSessions.length})</span>
                        </button>

                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() =>
                              onOpenQr({
                                title: `${tr.fromMember.name} → ${tr.toMember.name}`,
                                subtitle: `Tiền nhậu (${tr.breakdownSessions.length} buổi)`,
                                amount: tr.amount,
                                transferContent: tr.transferContent,
                                bankName: tr.toMember.bank_name,
                                bankBin: tr.toMember.bank_bin,
                                accountNo: tr.toMember.account_no,
                                accountName: tr.toMember.account_name || tr.toMember.name,
                                vietQrUrl: tr.vietQrUrl,
                              })
                            }
                            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold cursor-pointer"
                          >
                            <QrCode className="w-4 h-4" />
                            <span>VietQR</span>
                          </button>

                          {isAdmin && (
                            <button
                              type="button"
                              onClick={() => void handleConfirmDrinkingTransfer(tr)}
                              disabled={Boolean(busyKey)}
                              className="inline-flex items-center gap-1 px-3 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold cursor-pointer disabled:opacity-60"
                            >
                              {isBusy ? (
                                <Loader2 className="w-4 h-4 animate-spin" />
                              ) : (
                                <CheckCircle2 className="w-4 h-4" />
                              )}
                              <span>Xác nhận đã chuyển</span>
                            </button>
                          )}
                        </div>
                      </div>

                      {isExpanded && (
                        <div className="bg-slate-50 rounded-xl p-3 space-y-2 border border-slate-100">
                          {tr.breakdownSessions.map((b, idx) => (
                            <div
                              key={`${b.attendanceId}-${idx}`}
                              className="flex items-center justify-between gap-2 bg-white rounded-lg px-3 py-2 border border-slate-200/70 text-xs"
                            >
                              <div className="min-w-0">
                                <p className="font-semibold text-slate-800 truncate">
                                  {formatShortDateVN(b.sessionDate)} • {b.sessionTitle}
                                </p>
                                <p className="text-[11px] text-slate-400">
                                  Phần chia: {formatVND(b.perPersonAmount)} • Đã góp:{' '}
                                  {formatVND(b.contributedAmount)}
                                  {b.payerName && ` • Người ứng tiền: ${b.payerName}`}
                                </p>
                              </div>
                              <span className="font-bold text-rose-600 shrink-0">
                                {formatVND(b.amount)}
                              </span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
              {drinkingHiddenCount > 0 && (
                <button
                  type="button"
                  onClick={() => setShowAllDrinking((v) => !v)}
                  className="w-full py-2.5 px-4 border-t border-slate-100 bg-slate-50/70 hover:bg-slate-100 text-xs font-bold text-orange-600 flex items-center justify-center gap-1 cursor-pointer"
                >
                  {showAllDrinking ? (
                    <>
                      <ChevronUp className="w-4 h-4" />
                      <span>Thu gọn</span>
                    </>
                  ) : (
                    <>
                      <ChevronDown className="w-4 h-4" />
                      <span>Xem thêm {drinkingHiddenCount} khoản nữa</span>
                    </>
                  )}
                </button>
              )}
              </>
            )}
          </section>
          )}

          {/* KHỐI 4: KHOẢN NỢ TÙY CHỈNH / QUỸ KHÁC (KHỚP EXCEL THỦ QUỸ) */}
          {filteredDebts.showManualSection && visibleManualDebts.length > 0 && (
            <section className="bg-white rounded-2xl border border-indigo-200 shadow-xs overflow-hidden">
              <div className="px-4 py-3 bg-indigo-50/70 border-b border-indigo-100 flex items-center justify-between gap-2 flex-wrap">
                <div className="flex items-center gap-2">
                  <Wallet className="w-4 h-4 text-indigo-700" />
                  <div>
                    <h3 className="text-sm font-bold text-slate-900">
                      [4] Quỹ khác &amp; Khoản nợ tùy chỉnh ({visibleManualDebts.length})
                    </h3>
                    <p className="text-[11px] text-indigo-800">
                      Dư nợ Excel, quỹ CLB khác hoặc nợ cá nhân ngoài buổi
                    </p>
                  </div>
                </div>
                <span className="text-xs font-extrabold text-indigo-700">
                  {formatVND(manualTotal)}
                </span>
              </div>

              <div className="divide-y divide-slate-100">
                {visibleManualDebts.map((m) => {
                  const ov = getOverdueInfo(m.date, todayStr);
                  const isMine = myMemberId === m.member_id || myMemberId === m.creditor_id;
                  const receiverBank =
                    m.direction === 'CREDITOR_OWES' ? m.memberBank : m.creditorBank;
                  const qrTitle =
                    m.direction === 'CREDITOR_OWES'
                      ? `${m.creditor_name} → ${m.member_name}`
                      : `${m.member_name} → ${m.creditor_name}`;
                  const targetLabel =
                    m.target_type === 'CLUB_FUND'
                      ? FUND_LABELS[(m.fund_id as FundAccountId) || 'OPERATING_FUND'] || 'Quỹ CLB'
                      : m.creditor_name;

                  return (
                    <div
                      key={m.debt_id}
                      className={`p-3.5 flex items-center justify-between gap-2 flex-wrap ${
                        ov.rowClass || (isMine ? 'bg-indigo-50/35' : '')
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="text-sm font-bold text-slate-900">{m.member_name}</span>
                          {myMemberId === m.member_id && (
                            <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-sky-600 text-white">
                              Bạn
                            </span>
                          )}
                          <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-indigo-100 text-indigo-800">
                            {targetLabel}
                          </span>
                          <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-slate-100 text-slate-700">
                            {formatShortDateVN(m.date)}
                          </span>
                          <OverdueBadge fromDate={m.date} todayStr={todayStr} />
                        </div>
                        <p className="text-xs font-semibold text-slate-700 mt-0.5">
                          {m.title}
                          {m.note ? ` · ${m.note}` : ''}
                        </p>
                        <p
                          className={`text-xs font-extrabold mt-0.5 ${
                            m.direction === 'CREDITOR_OWES'
                              ? 'text-emerald-700'
                              : 'text-rose-600'
                          }`}
                        >
                          {m.direction === 'CREDITOR_OWES'
                            ? `Nhận hoàn ${formatVND(m.amount)} từ ${
                                m.target_type === 'CLUB_FUND' ? 'Quỹ CLB' : m.creditor_name
                              }`
                            : `${formatVND(m.amount)} → ${
                                m.target_type === 'CLUB_FUND' ? 'Quỹ CLB' : m.creditor_name
                              }`}
                        </p>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0 flex-wrap">
                        {m.vietQrUrl && receiverBank && (
                          <button
                            type="button"
                            onClick={() =>
                              onOpenQr({
                                title: qrTitle,
                                subtitle: `${m.title} (${formatDateVN(m.date)})`,
                                amount: m.amount,
                                transferContent: m.transferContent,
                                bankName: receiverBank.bankName,
                                bankBin: receiverBank.bankBin,
                                accountNo: receiverBank.accountNo,
                                accountName: receiverBank.accountName,
                                vietQrUrl: m.vietQrUrl,
                              })
                            }
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold cursor-pointer"
                          >
                            <QrCode className="w-3.5 h-3.5" />
                            <span>VietQR</span>
                          </button>
                        )}
                        {isAdmin && (
                          <>
                            <button
                              type="button"
                              onClick={() => openDebtManager(m.member_id, 'CREATE_MANUAL', m)}
                              className="inline-flex items-center gap-1 px-2 py-1.5 rounded-xl bg-amber-50 hover:bg-amber-100 text-amber-800 text-xs font-semibold cursor-pointer"
                              title="Chỉnh sửa khoản này"
                            >
                              <Edit3 className="w-3.5 h-3.5" />
                              <span>Sửa</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleMarkManualDebtPaid(m)}
                              disabled={Boolean(busyKey)}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold cursor-pointer disabled:opacity-60"
                            >
                              {busyKey === `man-pay-${m.debt_id}` ? (
                                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                              ) : (
                                <Check className="w-3.5 h-3.5" />
                              )}
                              <span>{m.direction === 'CREDITOR_OWES' ? 'Đã hoàn' : 'Đã thu'}</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleDeleteManualDebt(m)}
                              disabled={Boolean(busyKey)}
                              className="p-1.5 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-600 cursor-pointer disabled:opacity-50"
                              title="Xóa khoản nợ tùy chỉnh"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          )}

          {totalHistoryCount > 0 && (
            <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden shadow-xs">
              <div className="px-4 py-3 border-b border-slate-100 flex items-center justify-between gap-2 flex-wrap">
                <div>
                  <h3 className="text-sm font-bold text-slate-900">Đã thanh toán gần đây</h3>
                  <p className="text-[11px] text-slate-400">
                    {isAdmin
                      ? 'Gồm cầu cố định tháng, vãng lai, ăn nhậu & quỹ khác — Bấm Hoàn tác nếu gạch nhầm'
                      : 'Lịch sử thu gần đây'}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => handleSelectSubTab('HISTORY')}
                  className="text-xs font-bold text-[#113b66] hover:underline cursor-pointer shrink-0"
                >
                  Xem toàn bộ lịch sử ({totalHistoryCount}) →
                </button>
              </div>
              <div className="divide-y divide-slate-100">
                {[
                  ...(debts?.badminton.paidMonthlyDues || []).map((d) => ({
                    kind: 'MONTHLY_DUE' as const,
                    id: `due-${d.due_id}`,
                    sortDate: d.paid_at || `${d.month}-01`,
                    due: d,
                  })),
                  ...[
                    ...(debts?.badminton.recentSettlements || []),
                    ...(debts?.drinking.recentSettlements || []),
                    ...(debts?.manual?.recentSettlements || []),
                  ].map((st) => ({
                    kind: 'SETTLEMENT' as const,
                    id: `st-${st.settlement_id}`,
                    sortDate: st.settled_at || '',
                    st,
                  })),
                ]
                  .sort((a, b) => b.sortDate.localeCompare(a.sortDate))
                  .slice(0, 8)
                  .map((item) => {
                    if (item.kind === 'MONTHLY_DUE') {
                      const d = item.due;
                      const isUndoing = busyKey === `undo-due-${d.due_id}`;
                      return (
                        <div
                          key={item.id}
                          className="px-4 py-2.5 flex items-center justify-between gap-2 text-xs"
                        >
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span className="font-semibold text-slate-800 truncate">
                                {d.member_name} → Thủ quỹ ({treasurer?.name || 'Thủ quỹ'})
                              </span>
                              <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800">
                                Cầu cố định T{d.month.slice(5, 7)}
                              </span>
                            </div>
                            <p className="text-slate-400">
                              {d.paid_at ? formatDateVN(d.paid_at) : `Tháng ${d.month.slice(5, 7)}/${d.month.slice(0, 4)}`}
                            </p>
                          </div>
                          <div className="flex items-center gap-2 shrink-0">
                            <span className="font-bold text-emerald-700">
                              {formatVND(d.amount)}
                            </span>
                            {isAdmin && (
                              <button
                                type="button"
                                onClick={async () => {
                                  if (!idToken || busyKey) return;
                                  if (
                                    !window.confirm(
                                      `Hoàn tác đóng tiền cầu tháng ${d.month.slice(5, 7)}/${d.month.slice(0, 4)} của ${d.member_name}?`
                                    )
                                  ) {
                                    return;
                                  }
                                  setBusyKey(`undo-due-${d.due_id}`);
                                  try {
                                    await markDuePaid(idToken, { dueId: d.due_id, isPaid: false });
                                    await onRefreshAll();
                                    toast.success(`Đã hoàn tác cầu tháng của ${d.member_name}.`);
                                  } catch (err) {
                                    setActionError(handleApiError(err));
                                  } finally {
                                    setBusyKey(null);
                                  }
                                }}
                                disabled={Boolean(busyKey)}
                                title="Hoàn tác cầu cố định tháng"
                                className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-slate-100 hover:bg-rose-50 hover:text-rose-700 text-slate-600 text-[11px] font-semibold cursor-pointer disabled:opacity-50"
                              >
                                {isUndoing ? (
                                  <Loader2 className="w-3 h-3 animate-spin" />
                                ) : (
                                  <RotateCcw className="w-3 h-3" />
                                )}
                                <span>Hoàn tác</span>
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    }

                    const st = item.st;
                    const label = `${st.from_name || st.from_member_id} → ${
                      st.to_name || st.to_member_id
                    } (${formatVND(st.amount)})`;
                    const isUndoing = busyKey === `undo-${st.settlement_id}`;
                    const isManualSettlement = Boolean(
                      st.source_ledger_ids && st.source_ledger_ids.startsWith('MDB:')
                    );
                    return (
                      <div
                        key={item.id}
                        className="px-4 py-2.5 flex items-center justify-between gap-2 text-xs"
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="font-semibold text-slate-800 truncate">
                              {st.from_name || st.from_member_id} → {st.to_name || st.to_member_id}
                            </span>
                            {isManualSettlement ? (
                              <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-700">
                                Quỹ khác
                              </span>
                            ) : st.category ? (
                              <span
                                className={`text-[10px] font-bold px-1.5 py-0.5 rounded ${
                                  st.category === 'BADMINTON'
                                    ? 'bg-emerald-50 text-emerald-700'
                                    : 'bg-orange-50 text-orange-700'
                                }`}
                              >
                                {st.category === 'BADMINTON' ? 'Cầu lông' : 'Ăn nhậu'}
                              </span>
                            ) : null}
                          </div>
                          <p className="text-slate-400">
                            {formatDateVN(st.settled_at)} • {st.method}
                          </p>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <span className="font-bold text-emerald-700">
                            {formatVND(st.amount)}
                          </span>
                          {isAdmin && (
                            <button
                              type="button"
                              onClick={() => void handleUndoSettlement(st.settlement_id, label)}
                              disabled={Boolean(busyKey)}
                              title="Hoàn tác gạch nợ"
                              className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-slate-100 hover:bg-rose-50 hover:text-rose-700 text-slate-600 text-[11px] font-semibold cursor-pointer disabled:opacity-50"
                            >
                              {isUndoing ? (
                                <Loader2 className="w-3 h-3 animate-spin" />
                              ) : (
                                <RotateCcw className="w-3 h-3" />
                              )}
                              <span>Hoàn tác</span>
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
              </div>
            </div>
          )}
        </div>
      )}

      {/* TAB 2: ĐỐI SOÁT GỘP CUỐI THÁNG (1+2+3 QUA THỦ QUỸ) */}
      {subTab === 'RECONCILE' && (
        <CombinedReconciliationTab
          bootstrap={bootstrap}
          debts={debts}
          sessions={sessions}
          initialMonth={reconcileMonthParam}
          onOpenQr={onOpenQr}
          onRefreshAll={onRefreshAll}
        />
      )}

      {/* TAB 3: TOÀN BỘ LỊCH SỬ ĐÓNG TIỀN TỪNG MỤC */}
      {subTab === 'HISTORY' && (
        <PaymentHistoryTab
          debts={debts}
          members={bootstrap?.members || []}
          treasurer={treasurer}
          onRefreshAll={onRefreshAll}
          onOpenMemberDebtManager={(memberId, tab, manualDebt) =>
            openDebtManager(memberId, tab || 'OVERVIEW', manualDebt || null)
          }
        />
      )}

      {/* TAB 3: LỊCH SỬ CÁC BUỔI */}
      {subTab === 'SESSIONS' && (
        <div className="space-y-3">
          <div className="bg-white rounded-2xl border border-slate-200 p-3 space-y-2.5 shadow-xs">
            <div className="relative">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="search"
                value={sessionSearch}
                onChange={(e) => setSessionSearch(e.target.value)}
                placeholder="Tìm tên buổi, ghi chú, người ứng tiền..."
                className="w-full pl-9 pr-8 py-2 rounded-xl border border-slate-200 bg-slate-50/70 text-xs sm:text-sm font-medium text-slate-900 placeholder:text-slate-400 focus:outline-none focus:bg-white focus:ring-2 focus:ring-[#1d5fa7]"
              />
              {sessionSearch && (
                <button
                  type="button"
                  onClick={() => setSessionSearch('')}
                  aria-label="Xóa từ khóa tìm buổi"
                  className="absolute right-2 top-1/2 -translate-y-1/2 w-6 h-6 rounded-full hover:bg-slate-200/70 flex items-center justify-center text-slate-500 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
              {[
                { id: 'ALL' as const, label: 'Tất cả' },
                { id: 'BADMINTON' as const, label: 'Cầu lông' },
                { id: 'BADMINTON_FIXED' as const, label: 'Cầu cố định' },
                { id: 'BADMINTON_ADHOC' as const, label: 'Cầu phát sinh' },
                { id: 'DRINKING' as const, label: 'Ăn nhậu' },
              ].map((pill) => (
                <button
                  key={pill.id}
                  type="button"
                  onClick={() => handleSelectSessionFilter(pill.id)}
                  className={`shrink-0 px-3 py-1.5 rounded-full text-xs font-semibold transition cursor-pointer ${
                    sessionFilter === pill.id
                      ? 'bg-[#113b66] text-white shadow-xs'
                      : 'bg-slate-100 text-slate-600 hover:bg-slate-200/80'
                  }`}
                >
                  {pill.label}
                </button>
              ))}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <div className="relative">
                <UserCheck className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <select
                  aria-label="Lọc theo người ứng tiền"
                  value={sessionPayerId}
                  onChange={(e) => setSessionPayerId(e.target.value)}
                  className="w-full pl-8 pr-3 py-2 rounded-xl border border-slate-200 bg-slate-50/70 text-xs font-semibold text-slate-800 focus:outline-none focus:bg-white focus:ring-2 focus:ring-[#1d5fa7]"
                >
                  <option value="">Tất cả người ứng tiền</option>
                  {sessionPayerOptions.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} ({p.count} buổi)
                    </option>
                  ))}
                </select>
              </div>

              <div className="relative">
                <Calendar className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <select
                  aria-label="Lọc theo ngày hoặc tháng"
                  value={sessionDateFilter}
                  onChange={(e) => setSessionDateFilter(e.target.value)}
                  className="w-full pl-8 pr-3 py-2 rounded-xl border border-slate-200 bg-slate-50/70 text-xs font-semibold text-slate-800 focus:outline-none focus:bg-white focus:ring-2 focus:ring-[#1d5fa7]"
                >
                  <option value="">Tất cả ngày / tháng</option>
                  {sessionDateOptions.map((d) => (
                    <option key={d.value} value={d.value}>
                      {d.label} ({d.count} buổi)
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {(sessionFilter !== 'ALL' ||
              sessionSearch.trim() !== '' ||
              sessionPayerId !== '' ||
              sessionDateFilter !== '') && (
              <div className="flex items-center justify-between gap-2 pt-1 border-t border-slate-100 text-[11px]">
                <span className="font-semibold text-slate-600">
                  Hiển thị:{' '}
                  <strong className="text-[#113b66]">
                    {filteredSessions.length}/{sessions.length}
                  </strong>{' '}
                  buổi
                </span>
                <button
                  type="button"
                  onClick={() => {
                    handleSelectSessionFilter('ALL');
                    setSessionSearch('');
                    setSessionPayerId('');
                    setSessionDateFilter('');
                  }}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold cursor-pointer"
                >
                  <RotateCcw className="w-3 h-3" />
                  <span>Xóa lọc</span>
                </button>
              </div>
            )}
          </div>

          <div className="space-y-3">
            {filteredSessions.length === 0 ? (
              <div className="bg-white rounded-2xl border border-slate-200 p-8 text-center text-sm text-slate-500">
                Chưa có buổi chơi nào trong danh sách.
              </div>
            ) : (
              filteredSessions.map((s) => {
                const unpaidDrinkCount = (unpaidDrinkingBySession.get(s.session_id) || []).filter(
                  (a) => a.net_amount > 0
                ).length;
                const unpaidBadGuestCount = unpaidBadmintonGuestBySession.get(s.session_id) || 0;
                const unpaidCount = s.type === 'BADMINTON' ? unpaidBadGuestCount : unpaidDrinkCount;
                const isExpanded = expandedSessionId === s.session_id;
                const detail = sessionDetailCache[s.session_id];
                const isBadminton = s.type === 'BADMINTON';

                let parsedCost: BadmintonCostDetail | null = null;
                if (isBadminton && s.cost_detail) {
                  try {
                    parsedCost = JSON.parse(s.cost_detail) as BadmintonCostDetail;
                  } catch {
                    parsedCost = null;
                  }
                }

                return (
                  <div
                    key={s.session_id}
                    id={`session-card-${s.session_id}`}
                    className={`bg-white rounded-2xl border shadow-xs overflow-hidden ${
                      isExpanded ? 'border-emerald-300 ring-1 ring-emerald-200' : 'border-slate-200'
                    }`}
                  >
                    <div className="p-4 space-y-2.5">
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex items-start gap-2.5 min-w-0">
                          <div
                            className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
                              isBadminton
                                ? 'bg-emerald-50 text-emerald-600'
                                : 'bg-orange-50 text-orange-600'
                            }`}
                          >
                            {isBadminton ? (
                              <Trophy className="w-4 h-4" />
                            ) : s.venue_type === 'HOME' ? (
                              <Home className="w-4 h-4" />
                            ) : (
                              <Utensils className="w-4 h-4" />
                            )}
                          </div>
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span
                                className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                                  isBadminton
                                    ? 'bg-emerald-50 text-emerald-700'
                                    : 'bg-orange-50 text-orange-700'
                                }`}
                              >
                                {isBadminton
                                  ? 'Cầu lông'
                                  : s.venue_type === 'HOME'
                                  ? 'Nhậu ở nhà'
                                  : 'Nhậu quán'}
                              </span>
                              {isBadminton && s.billing_mode === 'AD_HOC' && (
                                <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-sky-100 text-sky-800">
                                  Phát sinh
                                </span>
                              )}
                              <span className="inline-flex items-center gap-1 text-xs text-slate-400">
                                <Calendar className="w-3 h-3" />
                                {formatDateVN(s.date)}
                              </span>
                            </div>
                            <h3 className="text-sm font-bold text-slate-900 mt-1">{s.title}</h3>
                            {(!isBadminton || s.billing_mode === 'AD_HOC') && (s.payer_name || s.payer_id) && (
                              <p
                                className={`inline-flex items-center gap-1 text-xs font-semibold mt-0.5 ${
                                  isBadminton ? 'text-sky-700' : 'text-orange-700'
                                }`}
                              >
                                <UserCheck className="w-3.5 h-3.5 shrink-0" />
                                <span>
                                  Người ứng tiền: {s.payer_name || memberNameById.get(s.payer_id) || s.payer_id}
                                </span>
                              </p>
                            )}
                            {s.receipt_summary && (
                              <p className="text-xs text-slate-500 mt-0.5 line-clamp-2">
                                {s.receipt_summary}
                              </p>
                            )}
                          </div>
                        </div>

                        <div className="text-right shrink-0">
                          <p className="text-base font-extrabold text-slate-900">
                            {formatVND(s.total_amount)}
                          </p>
                          {((!isBadminton && s.per_person_amount > 0) ||
                            (isBadminton && s.billing_mode === 'AD_HOC' && s.per_person_amount > 0)) && (
                            <p
                              className={`text-[11px] font-semibold ${
                                isBadminton ? 'text-sky-700' : 'text-orange-600'
                              }`}
                            >
                              {formatVND(s.per_person_amount)}/người
                            </p>
                          )}
                          {isBadminton && s.court_amount > 0 && (
                            <p className="text-[11px] text-slate-500">
                              Sân {formatVND(s.court_amount)} • Cầu {formatVND(s.shuttle_amount)}
                            </p>
                          )}
                        </div>
                      </div>

                      <div className="flex items-center justify-between gap-2 pt-1 flex-wrap">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="inline-flex items-center gap-1 text-xs text-slate-600 bg-slate-100 px-2.5 py-1 rounded-lg">
                            <Users className="w-3.5 h-3.5 text-slate-400" />
                            {s.attendee_count} người
                          </span>

                          {isBadminton &&
                          s.billing_mode === 'AD_HOC' &&
                          s.total_amount === 0 &&
                          s.attendee_count === 0 ? (
                            <span className="text-xs font-semibold text-sky-700 bg-sky-50 px-2.5 py-1 rounded-lg">
                              Chưa chốt / Dự kiến
                            </span>
                          ) : unpaidCount === 0 ? (
                            <span className="text-xs font-semibold text-emerald-700 bg-emerald-50 px-2.5 py-1 rounded-lg">
                              {isBadminton
                                ? s.billing_mode === 'AD_HOC'
                                  ? 'Đã thu đủ'
                                  : 'Vãng lai đã thu đủ'
                                : 'Đã tất toán'}
                            </span>
                          ) : (
                            <span className="text-xs font-semibold text-rose-700 bg-rose-50 px-2.5 py-1 rounded-lg">
                              Chưa thu {unpaidCount} người
                            </span>
                          )}
                        </div>

                        <div className="flex items-center gap-1.5 flex-wrap">
                          {s.receipt_url && (
                            <a
                              href={s.receipt_url}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-blue-50 hover:bg-blue-100 text-blue-700 text-xs font-semibold transition"
                            >
                              <Receipt className="w-3.5 h-3.5" />
                              <span>Hóa đơn</span>
                              <ExternalLink className="w-3 h-3" />
                            </a>
                          )}

                          {isAdmin && (
                            <>
                              <button
                                type="button"
                                onClick={() => onEditSession(s)}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-amber-50 hover:bg-amber-100 text-amber-800 text-xs font-semibold cursor-pointer"
                              >
                                <Edit3 className="w-3.5 h-3.5" />
                                <span>Sửa</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => void handleDeleteSession(s)}
                                disabled={busyKey === s.session_id}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-700 text-xs font-semibold cursor-pointer disabled:opacity-50"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                                <span>Xóa</span>
                              </button>
                            </>
                          )}

                          <button
                            type="button"
                            onClick={() => void handleToggleSessionDetail(s.session_id)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold cursor-pointer"
                          >
                            <span>Chi tiết</span>
                            {isExpanded ? (
                              <ChevronUp className="w-3.5 h-3.5" />
                            ) : (
                              <ChevronDown className="w-3.5 h-3.5" />
                            )}
                          </button>
                        </div>
                      </div>
                    </div>

                    {isExpanded && (
                      <div className="bg-slate-50 border-t border-slate-100 px-4 py-3 space-y-3">
                        {isBadminton && parsedCost && (
                          <div className="bg-white rounded-xl p-3 border border-slate-200/80 text-xs space-y-1">
                            <p className="font-bold text-slate-700">Chi tiết chi phí buổi cầu:</p>
                            {parsedCost.courtLines.map((cl, i) => (
                              <p key={i} className="text-slate-600">
                                • {cl.label}: {cl.courts} sân × {cl.hours}h ×{' '}
                                {formatVND(cl.pricePerHour)} ={' '}
                                <span className="font-semibold">
                                  {formatVND(cl.amount ?? cl.courts * cl.hours * cl.pricePerHour)}
                                </span>
                              </p>
                            ))}
                            <p className="text-slate-600">
                              • Cầu: {s.shuttle_qty} quả ={' '}
                              <span className="font-semibold">{formatVND(s.shuttle_amount)}</span>
                              {parsedCost.shuttleSource === 'CLUB_FUND' && s.shuttle_amount > 0 && (
                                <span className="ml-1.5 text-[10px] font-bold px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800">
                                  Cầu Quỹ nhóm
                                </span>
                              )}
                              {s.other_amount > 0 && ` • Khác: ${formatVND(s.other_amount)}`}
                            </p>
                          </div>
                        )}

                        {loadingSessionId === s.session_id ? (
                          <p className="text-xs text-slate-500">Đang tải chi tiết...</p>
                        ) : detail ? (
                          <>
                            {!isBadminton && (
                              detail.items.length > 0 ? (
                                <div className="bg-white rounded-xl p-3 border border-slate-200/80 text-xs space-y-1">
                                  <p className="font-bold text-slate-700">Người ứng tiền &amp; góp món:</p>
                                  {detail.items.map((it) => (
                                    <div
                                      key={it.item_id}
                                      className="flex items-center justify-between text-slate-600"
                                    >
                                      <span>
                                        • <span className="font-semibold text-orange-700">{it.member_name}</span>:{' '}
                                        {it.item_name}
                                      </span>
                                      <span className="font-bold text-slate-900">
                                        {formatVND(it.amount)}
                                      </span>
                                    </div>
                                  ))}
                                </div>
                              ) : (s.payer_name || s.payer_id) ? (
                                <div className="bg-white rounded-xl px-3 py-2 border border-slate-200/80 text-xs text-slate-700">
                                  Người ứng tiền bữa nhậu:{' '}
                                  <span className="font-bold text-orange-700">
                                    {s.payer_name || memberNameById.get(s.payer_id) || s.payer_id}
                                  </span>
                                </div>
                              ) : null
                            )}

                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                              {detail.attendances.map((a) => {
                                const drinkNet = a.net_amount ?? a.fee_amount;
                                return (
                                  <div
                                    key={a.attendance_id}
                                    className="flex items-center justify-between gap-2 bg-white px-3 py-2 rounded-xl border border-slate-200/70 text-xs"
                                  >
                                    <div className="flex items-center gap-1.5 min-w-0">
                                      <span className="font-semibold text-slate-800 truncate">
                                        {a.member_name || a.member_id}
                                      </span>
                                      {a.member_type_snapshot === 'GUEST' && (
                                        <span className="text-[10px] font-semibold bg-amber-100 text-amber-800 px-1.5 py-0.2 rounded shrink-0">
                                          Vãng lai
                                        </span>
                                      )}
                                    </div>

                                    {isBadminton ? (
                                      a.fee_amount === 0 ? (
                                        <span className="text-slate-400 shrink-0">Hóa đơn tháng</span>
                                      ) : a.is_paid ? (
                                        <span className="font-semibold text-emerald-700 shrink-0">
                                          {s.billing_mode === 'AD_HOC' && a.member_id === s.payer_id
                                            ? 'Người ứng tiền'
                                            : `Đã trả (${formatVND(a.fee_amount)})`}
                                        </span>
                                      ) : (
                                        <div className="flex items-center gap-1.5 shrink-0">
                                          <span className="font-semibold text-rose-600">
                                            Nợ {formatVND(a.fee_amount)}
                                          </span>
                                          {isAdmin && (
                                            <button
                                              type="button"
                                              onClick={() =>
                                                void handleMarkGuestDuePaid(
                                                  a.attendance_id,
                                                  a.member_id,
                                                  a.fee_amount,
                                                  a.member_name || a.member_id,
                                                  a.session_id,
                                                  a.creditor_id || s.payer_id
                                                )
                                              }
                                              disabled={Boolean(busyKey)}
                                              className="px-2 py-1 rounded-lg bg-emerald-600 text-white text-[11px] font-bold cursor-pointer"
                                            >
                                              Đã thu
                                            </button>
                                          )}
                                        </div>
                                      )
                                    ) : a.is_paid ? (
                                      <span className="font-semibold text-emerald-700 shrink-0">
                                        {a.settlement_id
                                          ? 'Đã tất toán'
                                          : drinkNet === 0
                                          ? 'Hòa (0đ)'
                                          : 'Đã tất toán'}
                                      </span>
                                    ) : drinkNet < 0 ? (
                                      <span className="font-bold text-emerald-700 shrink-0">
                                        Nhận {formatVND(-drinkNet)}
                                      </span>
                                    ) : (
                                      <div className="flex items-center gap-1.5 shrink-0">
                                        <span className="font-bold text-rose-600">
                                          Trả {formatVND(drinkNet)}
                                        </span>
                                        {isAdmin && (
                                          <button
                                            type="button"
                                            onClick={() => {
                                              const creditors = detail.attendances
                                                .filter((att) => (att.net_amount || 0) < 0)
                                                .sort((x, y) => (x.net_amount || 0) - (y.net_amount || 0));
                                              const preferredCreditor =
                                                creditors.find((c) => c.member_id === s.payer_id)?.member_id ||
                                                creditors[0]?.member_id ||
                                                s.payer_id ||
                                                debts?.treasurerMemberId ||
                                                '';
                                              void handleMarkDrinkingAttPaid(a, preferredCreditor);
                                            }}
                                            disabled={Boolean(busyKey)}
                                            className="px-2 py-1 rounded-lg bg-emerald-600 text-white text-[11px] font-bold cursor-pointer"
                                          >
                                            Đã thu
                                          </button>
                                        )}
                                      </div>
                                    )}
                                  </div>
                                );
                              })}
                            </div>
                          </>
                        ) : (
                          <p className="text-xs text-slate-400">Không có dữ liệu chi tiết.</p>
                        )}
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}
      {/* Modal Quản lý & chỉnh sửa nợ thành viên (khớp Excel Thủ quỹ) */}
      <MemberDebtManagerModal
        isOpen={debtManagerOpen}
        initialMemberId={debtManagerMemberId}
        initialTab={debtManagerTab}
        initialEditingManualDebt={editingManualDebt}
        members={bootstrap?.members || []}
        debts={debts}
        sessions={sessions}
        treasurerMemberId={debts?.treasurerMemberId || bootstrap?.settings.treasurer_member_id || ''}
        onClose={() => {
          setDebtManagerOpen(false);
          setEditingManualDebt(null);
        }}
        onSuccess={async () => {
          await onRefreshAll();
        }}
      />
    </div>
  );
}
