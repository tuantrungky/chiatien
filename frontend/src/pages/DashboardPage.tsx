import { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  BarChart3,
  CalendarDays,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Edit3,
  ExternalLink,
  HelpCircle,
  PieChart as PieChartIcon,
  Plus,
  QrCode,
  Sparkles,
  Trophy,
  Utensils,
  Wallet,
  X,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { MyDebtFilterBar } from '../components/MyDebtFilterBar';
import { OverdueBadge } from '../components/OverdueBadge';
import { PeriodFilterBar } from '../components/PeriodFilterBar';
import { SessionDetailPanel } from '../components/SessionDetailPanel';
import type { VietQRModalData } from '../components/VietQRModal';
import { useAuth } from '../contexts/AuthContext';
import { useToast } from '../contexts/ToastContext';
import { confirmPayment, fetchSessionDetail } from '../services/api';
import type {
  Attendance,
  BootstrapData,
  DashboardData,
  Member,
  MonthlyBillData,
  PeriodType,
  ScheduleData,
  ScheduleDay,
  SeparatedDebtsData,
  Session,
  SessionDetailData,
  SessionType,
  SimplifiedDebtResult,
} from '../types';
import {
  filterByPeriod,
  formatDateVN,
  formatShortDateVN,
  getNowVN,
  getPeriodRange,
  getWeekdayIndex,
} from '../utils/dateFilters';
import {
  buildPeriodChartSeries,
  computeChartHighlights,
  getDefaultGranularityForPeriod,
  type ChartGranularity,
  type DashboardChartBucket,
} from '../utils/dashboardCharts';
import { DEFAULT_DEBT_FILTER, filterDebts } from '../utils/debtFilters';
import { getOverdueInfo } from '../utils/overdue';
import { getEffectiveScheduleStatus } from '../utils/schedule';
import { formatVND } from '../utils/vietqr';

interface DashboardPageProps {
  periodType: PeriodType;
  refDate: string;
  onChangePeriodType: (type: PeriodType) => void;
  onChangeRefDate: (date: string) => void;
  bootstrap: BootstrapData | null;
  dashboard: DashboardData | null;
  sessions: Session[];
  debts: SeparatedDebtsData | null;
  schedule: ScheduleData | null;
  monthlyBill: MonthlyBillData | null;
  simplifiedDrinkingDebts: SimplifiedDebtResult;
  onOpenQr: (data: VietQRModalData) => void;
  onGoToDebts: () => void;
  onGoToSessions?: (type?: 'ALL' | 'BADMINTON' | 'DRINKING') => void;
  onGoToCalendar: () => void;
  onGoToMonthly: () => void;
  onCheckInPlan: (plan: ScheduleDay) => void;
  onCreateSession: (type: SessionType, options?: { date?: string; isAdhoc?: boolean }) => void;
  onEditSession?: (session: Session) => void;
  onRefreshAll?: () => Promise<boolean>;
  onGoToSessionDebts?: (session: Session) => void;
  onGoToSessionDetail?: (session: Session) => void;
}

const WEEKDAY_VN = ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'];

function getWeekdayLabel(dateStr: string): string {
  if (!dateStr) return '';
  return WEEKDAY_VN[getWeekdayIndex(dateStr)] || '';
}

export function DashboardPage({
  periodType,
  refDate,
  onChangePeriodType,
  onChangeRefDate,
  bootstrap,
  dashboard,
  sessions,
  debts,
  schedule,
  monthlyBill,
  simplifiedDrinkingDebts,
  onOpenQr,
  onGoToDebts,
  onGoToSessions,
  onGoToCalendar,
  onGoToMonthly,
  onCheckInPlan,
  onCreateSession,
  onEditSession,
  onRefreshAll,
  onGoToSessionDebts,
  onGoToSessionDetail,
}: DashboardPageProps) {
  const { isAdmin, idToken, myMemberId, setMyMemberId, handleApiError } = useAuth();
  const toast = useToast();

  const [showFormula, setShowFormula] = useState<boolean>(false);
  const [debtViewMode, setDebtViewMode] = useState<'ALL' | 'MINE'>('ALL');
  const [debtTab, setDebtTab] = useState<'AUTO' | 'BADMINTON' | 'DRINKING' | 'MANUAL'>('AUTO');
  const [showAllDebts, setShowAllDebts] = useState<boolean>(false);

  const [showDetailedChart, setShowDetailedChart] = useState<boolean>(true);
  const [chartMode, setChartMode] = useState<'BAR' | 'PIE'>('BAR');
  const [chartGranularity, setChartGranularity] = useState<ChartGranularity>(() =>
    getDefaultGranularityForPeriod(periodType)
  );
  const [onlyActiveDays, setOnlyActiveDays] = useState<boolean>(false);
  const [selectedBucketKey, setSelectedBucketKey] = useState<string | null>(null);

  useEffect(() => {
    setChartGranularity(getDefaultGranularityForPeriod(periodType));
    setSelectedBucketKey(null);
  }, [periodType]);

  useEffect(() => {
    setSelectedBucketKey(null);
  }, [refDate]);

  const [expandedSessionId, setExpandedSessionId] = useState<string | null>(null);
  const [sessionDetailCache, setSessionDetailCache] = useState<Record<string, SessionDetailData>>({});
  const [loadingSessionId, setLoadingSessionId] = useState<string | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);

  const members = useMemo(() => bootstrap?.members || [], [bootstrap?.members]);
  const membersMap = useMemo(() => {
    const map = new Map<string, Member>();
    for (const m of members) map.set(m.member_id, m);
    return map;
  }, [members]);

  const treasurer = useMemo(
    () => members.find((m) => m.member_id === bootstrap?.settings.treasurer_member_id),
    [members, bootstrap?.settings.treasurer_member_id]
  );

  const filteredDebts = useMemo(
    () =>
      filterDebts({
        debts,
        simplifiedDrinkingDebts,
        members,
        treasurer,
        onlyMine: debtViewMode === 'MINE',
        myMemberId,
        filters: DEFAULT_DEBT_FILTER,
      }),
    [debts, simplifiedDrinkingDebts, members, treasurer, debtViewMode, myMemberId]
  );

  const badmintonDebtRows = useMemo(() => {
    return [
      ...filteredDebts.monthlyDues.map((item) => ({ kind: 'MONTHLY' as const, item })),
      ...filteredDebts.adhocDues.map((item) => ({ kind: 'ADHOC' as const, item })),
      ...filteredDebts.guestDues.map((item) => ({ kind: 'GUEST' as const, item })),
    ];
  }, [filteredDebts]);

  const drinkingDebtRows = filteredDebts.drinkingTransfers;
  const manualDebtRows = filteredDebts.manualDebts;

  const activeDebtTab: 'BADMINTON' | 'DRINKING' | 'MANUAL' =
    debtTab === 'AUTO'
      ? badmintonDebtRows.length > 0
        ? 'BADMINTON'
        : drinkingDebtRows.length > 0
        ? 'DRINKING'
        : manualDebtRows.length > 0
        ? 'MANUAL'
        : 'BADMINTON'
      : debtTab === 'MANUAL' && manualDebtRows.length === 0
      ? 'BADMINTON'
      : debtTab;

  const handleChangeDebtViewMode = (mode: 'ALL' | 'MINE') => {
    setDebtViewMode(mode);
    setShowAllDebts(false);
  };

  const periodSessions = useMemo(
    () => filterByPeriod(sessions, (s) => s.date, periodType, refDate),
    [sessions, periodType, refDate]
  );

  const badmintonPeriodSessions = useMemo(
    () => periodSessions.filter((s) => s.type === 'BADMINTON'),
    [periodSessions]
  );
  const fixedCountInPeriod = useMemo(
    () => badmintonPeriodSessions.filter((s) => s.billing_mode !== 'AD_HOC').length,
    [badmintonPeriodSessions]
  );
  const adhocCountInPeriod = useMemo(
    () => badmintonPeriodSessions.filter((s) => s.billing_mode === 'AD_HOC').length,
    [badmintonPeriodSessions]
  );
  const monthlyBillCostInPeriod = useMemo(() => {
    if (periodType === 'WEEK') return 0;
    if (periodType === 'MONTH' && monthlyBill?.month === refDate.slice(0, 7)) {
      const issued =
        (monthlyBill.dues?.length || 0) > 0 ||
        (monthlyBill.bill?.billed_total ?? 0) > 0 ||
        monthlyBill.bill?.status === 'CLOSED';
      return issued ? monthlyBill.bill?.actual_cost ?? 0 : 0;
    }
    return dashboard?.badminton.monthlyBillCostInPeriod ?? 0;
  }, [periodType, monthlyBill, refDate, dashboard]);
  const isCurrentMonthBillIssued =
    periodType === 'MONTH' &&
    monthlyBill?.month === refDate.slice(0, 7) &&
    ((monthlyBill.dues?.length || 0) > 0 ||
      (monthlyBill.bill?.billed_total ?? 0) > 0 ||
      monthlyBill.bill?.status === 'CLOSED');
  const badmintonCostInPeriod = useMemo(() => {
    if (periodType !== 'WEEK' && periodType !== 'MONTH' && dashboard?.period.type === periodType) {
      return Math.max(0, (dashboard.badminton.periodCost ?? 0) - monthlyBillCostInPeriod);
    }
    return badmintonPeriodSessions.reduce((sum, s) => {
      if (isCurrentMonthBillIssued && s.billing_mode !== 'AD_HOC') return sum;
      return sum + s.total_amount;
    }, 0);
  }, [
    periodType,
    dashboard,
    monthlyBillCostInPeriod,
    badmintonPeriodSessions,
    isCurrentMonthBillIssued,
  ]);
  const badmintonDisplayCost = badmintonCostInPeriod + monthlyBillCostInPeriod;

  const drinkingPeriodSessions = useMemo(
    () => periodSessions.filter((s) => s.type === 'DRINKING'),
    [periodSessions]
  );
  const drinkingCostInPeriod = useMemo(
    () => drinkingPeriodSessions.reduce((sum, s) => sum + s.total_amount, 0),
    [drinkingPeriodSessions]
  );

  const totalCostInPeriod = badmintonDisplayCost + drinkingCostInPeriod;
  const badmintonSharePct =
    totalCostInPeriod > 0 ? Math.round((badmintonDisplayCost / totalCostInPeriod) * 100) : 0;
  const drinkingSharePct = totalCostInPeriod > 0 ? 100 - badmintonSharePct : 0;

  const badmintonUnpaid = debts?.badminton.totalOutstanding ?? 0;
  const drinkingUnpaid = simplifiedDrinkingDebts.totalOutstanding;
  const manualUnpaid = debts?.manual?.totalMemberOwes ?? 0;

  // Thông tin Bù trừ Cầu lông & Quỹ Dự phòng tháng hiện hành
  const bill = monthlyBill?.bill;
  const dues = monthlyBill?.dues || [];
  const currentMonth = monthlyBill?.month || dashboard?.currentMonth || refDate.slice(0, 7);
  const monthLabel = `${currentMonth.slice(5, 7)}/${currentMonth.slice(0, 4)}`;
  const monthlyBillIssued =
    dashboard?.badminton.monthlyBillIssued ?? (dues.length > 0 || (bill?.billed_total ?? 0) > 0);
  const carryIn = bill?.carry_in ?? dashboard?.badminton.carryIn ?? 0;
  const billedTotal = bill?.billed_total ?? dashboard?.badminton.billedTotal ?? 0;
  const guestIncome = bill?.guest_income ?? dashboard?.badminton.guestIncomeInMonth ?? 0;
  const actualCost = bill?.actual_cost ?? dashboard?.badminton.actualCost ?? 0;
  const projectedCarryOut = bill?.carry_out ?? dashboard?.badminton.projectedCarryOut ?? 0;
  const reserveBalance =
    monthlyBill?.fundSummary?.reserveBalance ?? dashboard?.badminton.reserveBalance ?? 0;
  const perMember = bill?.per_member ?? dashboard?.badminton.perMember ?? 0;
  const paidMembersCount =
    dues.length > 0
      ? dues.filter((d) => d.is_paid).length
      : dashboard?.badminton.paidMembersCount ?? 0;
  const totalMembersCount =
    dues.length > 0 ? dues.length : dashboard?.badminton.totalMembersCount ?? 0;
  const paidProgressPct =
    totalMembersCount > 0 ? Math.round((paidMembersCount / totalMembersCount) * 100) : 0;

  // Tối đa 2 buổi đánh cầu sắp tới cho gọn
  const nowVN = getNowVN();
  const todayStr = nowVN.date;
  const upcomingPlans = useMemo(() => {
    const byDate = new Map<string, Session[]>();
    for (const s of sessions) {
      if (!byDate.has(s.date)) byDate.set(s.date, []);
      byDate.get(s.date)!.push(s);
    }
    return (schedule?.days || [])
      .filter((d) => {
        const eff = getEffectiveScheduleStatus(d, byDate.get(d.date) || [], nowVN).status;
        return eff === 'UPCOMING' || eff === 'ONGOING';
      })
      .sort((a, b) => a.date.localeCompare(b.date))
      .slice(0, 2);
  }, [schedule, sessions, nowVN]);

  const periodRange = useMemo(
    () => getPeriodRange(periodType, refDate),
    [periodType, refDate]
  );

  const barChartData: DashboardChartBucket[] = useMemo(
    () =>
      buildPeriodChartSeries({
        sessions: periodSessions,
        periodRange,
        granularity: chartGranularity,
        onlyActiveDays,
        todayStr,
      }),
    [periodSessions, periodRange, chartGranularity, onlyActiveDays, todayStr]
  );

  const chartHighlights = useMemo(
    () => computeChartHighlights(barChartData),
    [barChartData]
  );

  const selectedBucket = useMemo(
    () => barChartData.find((b) => b.key === selectedBucketKey) || null,
    [barChartData, selectedBucketKey]
  );

  const pieChartData = useMemo(
    () =>
      [
        { name: 'Chi Cầu lông', value: badmintonDisplayCost, color: '#059669' },
        { name: 'Chi Ăn nhậu', value: drinkingCostInPeriod, color: '#f97316' },
      ].filter((item) => item.value > 0),
    [badmintonDisplayCost, drinkingCostInPeriod]
  );

  const recentSessions = useMemo(
    () =>
      (dashboard?.recentSessions && dashboard.recentSessions.length > 0
        ? dashboard.recentSessions
        : [...sessions].sort((a, b) => b.date.localeCompare(a.date))
      ).slice(0, 5),
    [dashboard, sessions]
  );

  const unpaidCountBySession = useMemo(() => {
    const map = new Map<string, number>();
    for (const g of debts?.badminton.guestDues || []) {
      map.set(g.session_id, (map.get(g.session_id) || 0) + 1);
    }
    for (const a of debts?.badminton.adhocDues || []) {
      map.set(a.session_id, (map.get(a.session_id) || 0) + 1);
    }
    for (const att of debts?.drinking.unpaidAttendances || []) {
      if ((att.net_amount || 0) > 0) {
        map.set(att.session_id, (map.get(att.session_id) || 0) + 1);
      }
    }
    return map;
  }, [debts]);

  const handleToggleRecentDetail = async (sessionId: string, forceReload = false) => {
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
        // Ignore fetch failure
      } finally {
        setLoadingSessionId((curr) => (curr === sessionId ? null : curr));
      }
    }
  };

  const handleInlineMarkBadmintonPaid = async (att: Attendance, creditorId: string) => {
    if (!isAdmin || !idToken || busyKey) return;
    setBusyKey(att.attendance_id);
    try {
      await confirmPayment(idToken, {
        category: 'BADMINTON',
        mode: 'ITEMS',
        fromMemberId: att.member_id,
        toMemberId: creditorId || debts?.treasurerMemberId || treasurer?.member_id || '',
        attendanceIds: [att.attendance_id],
        amount: att.fee_amount,
        method: 'CASH',
      });
      await handleToggleRecentDetail(att.session_id, true);
      if (onRefreshAll) await onRefreshAll();
      toast.success(`Đã thu ${formatVND(att.fee_amount)} của ${att.member_name || att.member_id}.`);
    } catch (err) {
      handleApiError(err);
    } finally {
      setBusyKey(null);
    }
  };

  const handleInlineMarkDrinkingPaid = async (att: Attendance, receiverId: string) => {
    if (!isAdmin || !idToken || busyKey) return;
    setBusyKey(att.attendance_id);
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
      await handleToggleRecentDetail(att.session_id, true);
      if (onRefreshAll) await onRefreshAll();
      toast.success(`Đã gạch nợ nhậu cho ${att.member_name || att.member_id}.`);
    } catch (err) {
      handleApiError(err);
    } finally {
      setBusyKey(null);
    }
  };

  const formatCompactAxis = (v: number) => {
    if (v >= 1000000) return `${(v / 1000000).toFixed(1)}tr`;
    if (v >= 1000) return `${Math.round(v / 1000)}k`;
    return String(v);
  };

  const DEBT_LIMIT = 4;

  return (
    <div className="space-y-3.5">
      {/* Thanh Thao tác nhanh gọn cho Editor */}
      {isAdmin && (
        <section className="bg-white rounded-2xl border border-emerald-200/80 p-2.5 shadow-xs flex items-center gap-2 flex-wrap">
          <div className="grid grid-cols-2 gap-2 flex-1 min-w-[220px]">
            <button
              type="button"
              onClick={() => onCreateSession('BADMINTON')}
              className="flex items-center justify-center gap-1.5 py-2 px-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs sm:text-sm font-bold shadow-xs active:scale-[0.99] transition cursor-pointer"
            >
              <Plus className="w-4 h-4 shrink-0" />
              <span>Cầu lông</span>
            </button>
            <button
              type="button"
              onClick={() => onCreateSession('DRINKING')}
              className="flex items-center justify-center gap-1.5 py-2 px-3 rounded-xl bg-orange-500 hover:bg-orange-600 text-white text-xs sm:text-sm font-bold shadow-xs active:scale-[0.99] transition cursor-pointer"
            >
              <Plus className="w-4 h-4 shrink-0" />
              <span>Ăn nhậu</span>
            </button>
          </div>
          <div className="flex items-center gap-2 text-[11px] font-semibold px-1">
            <button
              type="button"
              onClick={onGoToCalendar}
              className="text-sky-700 hover:underline cursor-pointer"
            >
              Lịch
            </button>
            <span className="text-slate-300">•</span>
            <button
              type="button"
              onClick={onGoToMonthly}
              className="text-emerald-700 hover:underline cursor-pointer"
            >
              Chia tháng
            </button>
          </div>
        </section>
      )}

      <PeriodFilterBar
        periodType={periodType}
        refDate={refDate}
        onChangePeriodType={onChangePeriodType}
        onChangeRefDate={onChangeRefDate}
      />

      {/* 4 Thẻ chỉ số nhanh (KPI) */}
      <section className="grid grid-cols-2 lg:grid-cols-4 gap-2.5">
        <button
          type="button"
          onClick={() => (onGoToSessions ? onGoToSessions('BADMINTON') : onGoToDebts())}
          className="text-left bg-gradient-to-br from-[#113b66] via-[#1b568f] to-[#0d7c66] text-white rounded-2xl p-3.5 shadow-sm cursor-pointer transition hover:shadow-md active:scale-[0.98]"
        >
          <div className="flex items-center justify-between text-sky-100 text-xs font-medium mb-1">
            <span>Chi Cầu lông</span>
            <Trophy className="w-4 h-4 text-amber-300 shrink-0" />
          </div>
          <p className="text-lg sm:text-xl font-extrabold tracking-tight">
            {formatVND(badmintonDisplayCost)}
          </p>
          <p className="text-[11px] text-sky-100/90 mt-1 flex items-center justify-between gap-1">
            <span className="truncate">
              {fixedCountInPeriod} cố định • {adhocCountInPeriod} phát sinh
            </span>
            <span aria-hidden="true">→</span>
          </p>
        </button>

        <button
          type="button"
          onClick={() => (onGoToSessions ? onGoToSessions('DRINKING') : onGoToDebts())}
          className="text-left bg-white rounded-2xl border border-slate-200 p-3.5 shadow-xs cursor-pointer transition hover:shadow-md active:scale-[0.98]"
        >
          <div className="flex items-center justify-between text-slate-500 text-xs font-medium mb-1">
            <span>Chi Ăn nhậu</span>
            <Utensils className="w-4 h-4 text-orange-500 shrink-0" />
          </div>
          <p className="text-lg sm:text-xl font-extrabold text-slate-900">
            {formatVND(drinkingCostInPeriod)}
          </p>
          <p className="text-[11px] text-slate-500 mt-1 flex items-center justify-between gap-1">
            <span>{drinkingPeriodSessions.length} buổi ăn nhậu</span>
            <span className="text-slate-400" aria-hidden="true">→</span>
          </p>
        </button>

        <div
          role="button"
          tabIndex={0}
          onClick={onGoToMonthly}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              onGoToMonthly();
            }
          }}
          className="bg-white rounded-2xl border border-slate-200 p-3.5 shadow-xs flex flex-col justify-between cursor-pointer transition hover:shadow-md active:scale-[0.98]"
        >
          <div>
            <div className="flex items-center justify-between text-slate-500 text-xs font-medium mb-1 gap-1">
              <span className="truncate">Quỹ CLB T.{monthLabel}</span>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setShowFormula((v) => !v);
                }}
                aria-label="Xem công thức bù trừ cầu sang tháng sau"
                className="inline-flex items-center gap-0.5 text-[10px] font-bold text-blue-600 hover:text-blue-700 shrink-0 cursor-pointer"
              >
                <HelpCircle className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Công thức</span>
              </button>
            </div>

            {!monthlyBillIssued ? (
              <p className="text-base sm:text-lg font-extrabold text-amber-700">Chưa chia tháng</p>
            ) : (
              <p
                className={`text-lg sm:text-xl font-extrabold ${
                  projectedCarryOut >= 0 ? 'text-blue-700' : 'text-rose-600'
                }`}
              >
                {projectedCarryOut >= 0 ? 'Sân +' : 'Sân '}
                {formatVND(projectedCarryOut)}
              </p>
            )}

            <div className="mt-1 flex items-center justify-between gap-1 text-[11px]">
              {reserveBalance !== 0 ? (
                <span className="font-bold text-violet-700 truncate">
                  Dự phòng: {formatVND(reserveBalance)}
                </span>
              ) : (
                <span className="text-slate-500 truncate">
                  {monthlyBillIssued
                    ? projectedCarryOut >= 0
                      ? 'Trừ vào sân T.sau'
                      : 'Chia bù T.sau'
                    : 'Vào Tháng cầu để chia'}
                </span>
              )}
              <span className="text-slate-400 shrink-0" aria-hidden="true">→</span>
            </div>
          </div>
        </div>

        <button
          type="button"
          onClick={onGoToDebts}
          className="text-left bg-white rounded-2xl border border-slate-200 p-3.5 shadow-xs cursor-pointer transition hover:shadow-md active:scale-[0.98]"
        >
          <div className="flex items-center justify-between text-slate-500 text-xs font-medium mb-1">
            <span>Nợ chưa thu</span>
            <AlertCircle className="w-4 h-4 text-rose-500 shrink-0" />
          </div>
          <p className="text-lg sm:text-xl font-extrabold text-rose-600">
            {formatVND(badmintonUnpaid + drinkingUnpaid + manualUnpaid)}
          </p>
          <p className="text-[11px] text-slate-500 mt-1 flex items-center justify-between gap-1">
            <span className="truncate">
              Cầu: {formatVND(badmintonUnpaid)} • Nhậu: {formatVND(drinkingUnpaid)}
              {manualUnpaid > 0 ? ` • Khác: ${formatVND(manualUnpaid)}` : ''}
            </span>
            <span className="text-slate-400 shrink-0" aria-hidden="true">→</span>
          </p>
        </button>
      </section>

      {/* Hộp giải thích công thức Bù trừ Cầu sang tháng sau */}
      {showFormula && (
        <section className="bg-blue-50/80 border border-blue-200 rounded-2xl p-4 text-xs text-slate-700 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 font-bold text-blue-950">
              <Sparkles className="w-4 h-4 text-blue-600" />
              <span>Cách tính Quỹ Sân chuyển tháng sau (Tháng {monthLabel})</span>
            </div>
            <button
              type="button"
              onClick={() => setShowFormula(false)}
              className="text-blue-700 font-semibold hover:underline cursor-pointer"
            >
              Ẩn
            </button>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 text-center">
            <div className="bg-white rounded-xl p-2 border border-blue-100">
              <p className="text-[10px] text-slate-500">Kỳ trước chuyển sang</p>
              <p className="font-bold text-slate-900 mt-0.5">{formatVND(carryIn)}</p>
            </div>
            <div className="bg-white rounded-xl p-2 border border-blue-100">
              <p className="text-[10px] text-slate-500">+ Đã chia MAIN</p>
              <p className="font-bold text-emerald-700 mt-0.5">+{formatVND(billedTotal)}</p>
            </div>
            <div className="bg-white rounded-xl p-2 border border-blue-100">
              <p className="text-[10px] text-slate-500">+ Vãng lai đã thu</p>
              <p className="font-bold text-emerald-700 mt-0.5">+{formatVND(guestIncome)}</p>
            </div>
            <div className="bg-white rounded-xl p-2 border border-blue-100">
              <p className="text-[10px] text-slate-500">− Chi buổi cố định</p>
              <p className="font-bold text-rose-600 mt-0.5">−{formatVND(actualCost)}</p>
            </div>
            <div className="bg-blue-600 text-white rounded-xl p-2 col-span-2 sm:col-span-1">
              <p className="text-[10px] text-blue-100">= Chuyển tháng sau</p>
              <p className="font-extrabold mt-0.5">
                {projectedCarryOut >= 0 ? '+' : ''}
                {formatVND(projectedCarryOut)}
              </p>
            </div>
          </div>

          <p className="text-[11px] text-slate-600 leading-relaxed">
            <strong>Ý nghĩa:</strong> Quỹ Dự phòng CLB ({formatVND(reserveBalance)}) tích lũy riêng, không tự trừ vào tiền sân. Chỉ số dư Quỹ Sân sau khi kết chuyển mới cộng/trừ vào hóa đơn sân tháng kế tiếp.
          </p>
        </section>
      )}

      {/* Khối Tiến độ Tháng Cầu & Lịch đánh sắp tới */}
      <section className="grid grid-cols-1 lg:grid-cols-2 gap-3.5">
        <div className="bg-white rounded-2xl border border-slate-200 p-3.5 shadow-xs space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <div className="w-8 h-8 rounded-xl bg-emerald-50 text-emerald-700 flex items-center justify-center shrink-0">
                <Wallet className="w-4 h-4" />
              </div>
              <div>
                <h2 className="text-sm font-bold text-slate-900">
                  Tiến độ Cầu tháng {monthLabel}
                </h2>
                <p className="text-[11px] text-slate-500">
                  {monthlyBillIssued
                    ? `${formatVND(perMember)}/người • VL đã thu ${formatVND(guestIncome)}`
                    : 'Chưa phát hành hóa đơn đầu tháng'}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={onGoToMonthly}
              className="text-xs font-semibold text-emerald-700 hover:text-emerald-800 cursor-pointer shrink-0"
            >
              Tháng cầu →
            </button>
          </div>

          {!monthlyBillIssued ? (
            <div className="rounded-xl bg-slate-50 border border-slate-200 p-3 text-xs text-slate-600 flex items-center justify-between gap-2">
              <span>Chưa chia tiền sân cố định tháng {monthLabel}.</span>
              {isAdmin && (
                <button
                  type="button"
                  onClick={onGoToMonthly}
                  className="px-3 py-1.5 rounded-xl bg-emerald-600 text-white font-bold shrink-0 cursor-pointer"
                >
                  Chia ngay
                </button>
              )}
            </div>
          ) : (
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-slate-700">
                  Đã đóng: {paidMembersCount}/{totalMembersCount} MAIN
                </span>
                <span className="font-bold text-emerald-700">{paidProgressPct}%</span>
              </div>
              <div className="h-2 rounded-full bg-slate-100 overflow-hidden">
                <div
                  className="h-full bg-emerald-600 rounded-full transition-all"
                  style={{ width: `${paidProgressPct}%` }}
                />
              </div>
            </div>
          )}
        </div>

        <div className="bg-white rounded-2xl border border-slate-200 p-3.5 shadow-xs space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <div className="w-8 h-8 rounded-xl bg-sky-50 text-sky-700 flex items-center justify-center shrink-0">
                <CalendarDays className="w-4 h-4" />
              </div>
              <div>
                <h2 className="text-sm font-bold text-slate-900">Lịch đánh cầu sắp tới</h2>
                <p className="text-[11px] text-slate-500">Các buổi cố định tiếp theo</p>
              </div>
            </div>
            <button
              type="button"
              onClick={onGoToCalendar}
              className="text-xs font-semibold text-sky-700 hover:text-sky-800 cursor-pointer shrink-0"
            >
              Mở Lịch →
            </button>
          </div>

          {upcomingPlans.length === 0 ? (
            <div className="rounded-xl bg-slate-50 border border-slate-200 p-3 text-xs text-slate-500 flex items-center justify-between gap-2">
              <span>Chưa có lịch cố định sắp tới trong tháng {monthLabel}.</span>
              {isAdmin && (
                <button
                  type="button"
                  onClick={onGoToCalendar}
                  className="px-3 py-1.5 rounded-xl bg-sky-600 text-white font-bold shrink-0 cursor-pointer"
                >
                  Lập lịch
                </button>
              )}
            </div>
          ) : (
            <div className="space-y-1.5">
              {upcomingPlans.map((plan) => {
                const plannedCount = plan.planned_member_ids
                  ? plan.planned_member_ids.split(',').filter((x) => x.trim()).length
                  : 0;
                const isOngoing =
                  getEffectiveScheduleStatus(
                    plan,
                    sessions.filter((s) => s.date === plan.date),
                    nowVN
                  ).status === 'ONGOING';
                return (
                  <div
                    key={plan.plan_id}
                    className={`flex items-center justify-between gap-2 rounded-xl border px-3 py-2 text-xs ${
                      isOngoing
                        ? 'bg-purple-50/70 border-purple-200'
                        : 'bg-slate-50 border-slate-200/80'
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <p className="font-bold text-slate-900">
                          {getWeekdayLabel(plan.date)}, {formatShortDateVN(plan.date)} •{' '}
                          {plan.start_time}–{plan.end_time}
                        </p>
                        {isOngoing && (
                          <span className="text-[10px] font-bold px-1.5 py-0.5 rounded-full bg-purple-100 text-purple-800 animate-pulse">
                            Đang diễn ra
                          </span>
                        )}
                      </div>
                      <p className="text-[11px] text-slate-500">
                        {plan.courts} sân • {plannedCount} người dự kiến
                      </p>
                    </div>
                    {isAdmin && (
                      <button
                        type="button"
                        onClick={() => onCheckInPlan(plan)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold shrink-0 cursor-pointer"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        <span>Điểm danh</span>
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </section>

      {/* Bộ lọc Thành viên ("Tôi là ai?") & Xem cả CLB */}
      <MyDebtFilterBar
        members={members}
        myMemberId={myMemberId}
        onSelectMemberId={setMyMemberId}
        viewMode={debtViewMode}
        onChangeViewMode={handleChangeDebtViewMode}
        debts={debts}
        simplifiedDrinkingDebts={simplifiedDrinkingDebts}
      />

      {/* Khối Công nợ gọn: 1 card thống nhất có pill chuyển Cầu lông / Ăn nhậu */}
      <section className="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-100 flex items-center justify-between gap-2 flex-wrap">
          <div className="flex items-center gap-1.5 bg-slate-100 p-1 rounded-xl">
            <button
              type="button"
              onClick={() => {
                setDebtTab('BADMINTON');
                setShowAllDebts(false);
              }}
              className={`px-2.5 py-1 rounded-lg text-xs font-bold transition cursor-pointer ${
                activeDebtTab === 'BADMINTON'
                  ? 'bg-white text-emerald-700 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Cầu lông ({badmintonDebtRows.length})
            </button>
            <button
              type="button"
              onClick={() => {
                setDebtTab('DRINKING');
                setShowAllDebts(false);
              }}
              className={`px-2.5 py-1 rounded-lg text-xs font-bold transition cursor-pointer ${
                activeDebtTab === 'DRINKING'
                  ? 'bg-white text-orange-600 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Ăn nhậu ({drinkingDebtRows.length})
            </button>
            {manualDebtRows.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  setDebtTab('MANUAL');
                  setShowAllDebts(false);
                }}
                className={`px-2.5 py-1 rounded-lg text-xs font-bold transition cursor-pointer ${
                  activeDebtTab === 'MANUAL'
                    ? 'bg-white text-indigo-700 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Quỹ khác ({manualDebtRows.length})
              </button>
            )}
          </div>
          <button
            type="button"
            onClick={onGoToDebts}
            className="text-xs font-semibold text-[#1d5fa7] hover:underline cursor-pointer shrink-0"
          >
            Xem tất cả &amp; lọc chi tiết →
          </button>
        </div>

        {activeDebtTab === 'MANUAL' ? (
          manualDebtRows.length === 0 ? (
            <div className="p-5 text-center text-xs sm:text-sm text-slate-500">
              Không có khoản nợ quỹ khác / tùy chỉnh nào đang mở.
            </div>
          ) : (
            <>
              <div className="divide-y divide-slate-100">
                {(showAllDebts ? manualDebtRows : manualDebtRows.slice(0, DEBT_LIMIT)).map((m) => {
                  const ov = getOverdueInfo(m.date, todayStr);
                  const isMine = myMemberId === m.member_id || myMemberId === m.creditor_id;
                  const receiverBank =
                    m.direction === 'CREDITOR_OWES' ? m.memberBank : m.creditorBank;
                  return (
                    <div
                      key={m.debt_id}
                      className={`px-4 py-3 flex items-center justify-between gap-2.5 ${
                        ov.rowClass || (isMine ? 'bg-indigo-50/35' : '')
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="font-bold text-sm text-slate-900">{m.member_name}</span>
                          {myMemberId === m.member_id && (
                            <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-sky-600 text-white">
                              Bạn
                            </span>
                          )}
                          <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-indigo-100 text-indigo-800">
                            {m.title}
                          </span>
                          <OverdueBadge fromDate={m.date} todayStr={todayStr} />
                        </div>
                        <p
                          className={`text-sm font-extrabold mt-0.5 ${
                            m.direction === 'CREDITOR_OWES' ? 'text-emerald-700' : 'text-rose-600'
                          }`}
                        >
                          {m.direction === 'CREDITOR_OWES'
                            ? `Hoàn ${formatVND(m.amount)} → ${m.member_name}`
                            : `${formatVND(m.amount)} → ${
                                m.target_type === 'CLUB_FUND' ? 'Quỹ CLB' : m.creditor_name
                              }`}
                        </p>
                      </div>
                      {m.vietQrUrl && receiverBank && (
                        <button
                          type="button"
                          onClick={() =>
                            onOpenQr({
                              title:
                                m.direction === 'CREDITOR_OWES'
                                  ? `${m.creditor_name} → ${m.member_name}`
                                  : `${m.member_name} → ${m.creditor_name}`,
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
                          className="inline-flex items-center gap-1 px-3 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold cursor-pointer shrink-0"
                        >
                          <QrCode className="w-3.5 h-3.5" />
                          <span>VietQR</span>
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
              {manualDebtRows.length > DEBT_LIMIT && (
                <button
                  type="button"
                  onClick={() => setShowAllDebts((v) => !v)}
                  className="w-full py-2.5 px-4 border-t border-slate-100 bg-slate-50/70 hover:bg-slate-100 text-xs font-bold text-indigo-700 flex items-center justify-center gap-1 cursor-pointer"
                >
                  {showAllDebts ? (
                    <>
                      <ChevronUp className="w-4 h-4" />
                      <span>Thu gọn danh sách</span>
                    </>
                  ) : (
                    <>
                      <ChevronDown className="w-4 h-4" />
                      <span>Xem thêm {manualDebtRows.length - DEBT_LIMIT} khoản nữa</span>
                    </>
                  )}
                </button>
              )}
            </>
          )
        ) : activeDebtTab === 'BADMINTON' ? (
          badmintonDebtRows.length === 0 ? (
            <div className="p-5 text-center text-xs sm:text-sm text-slate-500">
              {debtViewMode === 'MINE' && myMemberId
                ? 'Bạn không có khoản nợ Cầu lông nào cần chuyển!'
                : 'Mọi thành viên & vãng lai đã đóng đủ tiền Cầu lông!'}
            </div>
          ) : (
            <>
              <div className="divide-y divide-slate-100">
                {(showAllDebts ? badmintonDebtRows : badmintonDebtRows.slice(0, DEBT_LIMIT)).map(
                  (row) => {
                    if (row.kind === 'MONTHLY') {
                      const d = row.item;
                      const dateRef = d.issued_at || `${d.month}-01`;
                      const ov = getOverdueInfo(dateRef, todayStr);
                      const isMine = myMemberId === d.member_id;
                      return (
                        <div
                          key={d.due_id}
                          className={`px-4 py-3 flex items-center justify-between gap-2.5 ${
                            ov.rowClass || (isMine ? 'bg-sky-50/40' : '')
                          }`}
                        >
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span className="font-bold text-sm text-slate-900">{d.member_name}</span>
                              {isMine && (
                                <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-sky-600 text-white">
                                  Bạn
                                </span>
                              )}
                              <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700">
                                Cầu T{d.month.slice(5, 7)}
                              </span>
                              <OverdueBadge fromDate={dateRef} todayStr={todayStr} />
                            </div>
                            <p className="text-sm font-extrabold text-rose-600 mt-0.5">
                              {formatVND(d.amount)} → {treasurer?.name || 'Thủ quỹ'}
                            </p>
                          </div>
                          <button
                            type="button"
                            onClick={() =>
                              onOpenQr({
                                title: `${d.member_name} → Thủ quỹ (${treasurer?.name || ''})`,
                                subtitle: `Tiền cầu tháng ${d.month.slice(5, 7)}`,
                                amount: d.amount,
                                transferContent: d.transferContent,
                                bankName: debts?.badminton.treasurerBank?.bankName || '',
                                bankBin: debts?.badminton.treasurerBank?.bankBin || '',
                                accountNo: debts?.badminton.treasurerBank?.accountNo || '',
                                accountName: debts?.badminton.treasurerBank?.accountName || '',
                                vietQrUrl: d.vietQrUrl,
                              })
                            }
                            className="inline-flex items-center gap-1 px-3 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold cursor-pointer shrink-0"
                          >
                            <QrCode className="w-3.5 h-3.5" />
                            <span>VietQR</span>
                          </button>
                        </div>
                      );
                    }

                    if (row.kind === 'ADHOC') {
                      const a = row.item;
                      const ov = getOverdueInfo(a.session_date, todayStr);
                      const isMine = myMemberId === a.member_id;
                      return (
                        <div
                          key={a.attendance_id}
                          className={`px-4 py-3 flex items-center justify-between gap-2.5 ${
                            ov.rowClass || (isMine ? 'bg-sky-50/40' : '')
                          }`}
                        >
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span className="font-bold text-sm text-slate-900">{a.member_name}</span>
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
                            <p className="text-sm font-extrabold text-rose-600 mt-0.5">
                              {formatVND(a.amount)} → {a.creditor_name}
                            </p>
                          </div>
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
                            className="inline-flex items-center gap-1 px-3 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold cursor-pointer shrink-0"
                          >
                            <QrCode className="w-3.5 h-3.5" />
                            <span>VietQR</span>
                          </button>
                        </div>
                      );
                    }

                    const g = row.item;
                    const ov = getOverdueInfo(g.session_date, todayStr);
                    const isMine = myMemberId === g.member_id;
                    return (
                      <div
                        key={g.attendance_id}
                        className={`px-4 py-3 flex items-center justify-between gap-2.5 ${
                          ov.rowClass || (isMine ? 'bg-sky-50/40' : '')
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="font-bold text-sm text-slate-900">{g.member_name}</span>
                            {isMine && (
                              <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-sky-600 text-white">
                                Bạn
                              </span>
                            )}
                            <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-amber-100 text-amber-800">
                              VL {formatShortDateVN(g.session_date)}
                            </span>
                            <OverdueBadge fromDate={g.session_date} todayStr={todayStr} />
                          </div>
                          <p className="text-sm font-extrabold text-rose-600 mt-0.5">
                            {formatVND(g.amount)} → {treasurer?.name || 'Thủ quỹ'}
                          </p>
                        </div>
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
                          className="inline-flex items-center gap-1 px-3 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold cursor-pointer shrink-0"
                        >
                          <QrCode className="w-3.5 h-3.5" />
                          <span>VietQR</span>
                        </button>
                      </div>
                    );
                  }
                )}
              </div>
              {badmintonDebtRows.length > DEBT_LIMIT && (
                <button
                  type="button"
                  onClick={() => setShowAllDebts((v) => !v)}
                  className="w-full py-2.5 px-4 border-t border-slate-100 bg-slate-50/70 hover:bg-slate-100 text-xs font-bold text-emerald-700 flex items-center justify-center gap-1 cursor-pointer"
                >
                  {showAllDebts ? (
                    <>
                      <ChevronUp className="w-4 h-4" />
                      <span>Thu gọn danh sách</span>
                    </>
                  ) : (
                    <>
                      <ChevronDown className="w-4 h-4" />
                      <span>Xem thêm {badmintonDebtRows.length - DEBT_LIMIT} khoản nữa</span>
                    </>
                  )}
                </button>
              )}
            </>
          )
        ) : drinkingDebtRows.length === 0 ? (
          <div className="p-5 text-center text-xs sm:text-sm text-slate-500">
            {debtViewMode === 'MINE' && myMemberId
              ? 'Bạn không có khoản nợ Ăn nhậu nào cần chuyển!'
              : 'Không có khoản nợ Ăn nhậu nào cần chuyển!'}
          </div>
        ) : (
          <>
            {(simplifiedDrinkingDebts.imbalanceAmount ?? 0) !== 0 && (
              <div className="px-4 py-2 bg-amber-50 border-b border-amber-200 flex items-center gap-2 text-xs font-semibold text-amber-900">
                <AlertCircle className="w-4 h-4 text-amber-600 shrink-0" />
                <span>
                  Phát hiện chênh lệch sổ ăn nhậu ({formatVND(simplifiedDrinkingDebts.imbalanceAmount ?? 0)}).
                </span>
              </div>
            )}
            <div className="divide-y divide-slate-100">
              {(showAllDebts ? drinkingDebtRows : drinkingDebtRows.slice(0, DEBT_LIMIT)).map((tr) => {
                const oldestDate = tr.breakdownSessions.map((b) => b.sessionDate).sort()[0];
                const ov = oldestDate ? getOverdueInfo(oldestDate, todayStr) : null;
                const isMine = myMemberId === tr.fromMember.member_id;
                return (
                  <div
                    key={`${tr.fromMember.member_id}-${tr.toMember.member_id}`}
                    className={`px-4 py-3 flex items-center justify-between gap-2.5 ${
                      ov?.rowClass || (isMine ? 'bg-sky-50/40' : '')
                    }`}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5 flex-wrap text-sm">
                        <span className="font-bold text-slate-900">{tr.fromMember.name}</span>
                        {isMine && (
                          <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-sky-600 text-white">
                            Bạn
                          </span>
                        )}
                        <ArrowRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                        <span className="font-semibold text-orange-700">{tr.toMember.name}</span>
                        {oldestDate && <OverdueBadge fromDate={oldestDate} todayStr={todayStr} />}
                      </div>
                      <div className="flex items-center gap-2 mt-0.5 text-xs text-slate-500 flex-wrap">
                        <span className="font-extrabold text-rose-600 text-sm">
                          {formatVND(tr.amount)}
                        </span>
                        <span>•</span>
                        <span>
                          {tr.breakdownSessions.length === 1
                            ? `${formatShortDateVN(tr.breakdownSessions[0].sessionDate)} • ${
                                tr.breakdownSessions[0].sessionTitle
                              }`
                            : `${tr.breakdownSessions.length} buổi nhậu`}
                        </span>
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() =>
                        onOpenQr({
                          title: `${tr.fromMember.name} → ${tr.toMember.name}`,
                          subtitle: `Tiền ăn nhậu (${tr.breakdownSessions.length} buổi)`,
                          amount: tr.amount,
                          transferContent: tr.transferContent,
                          bankName: tr.toMember.bank_name,
                          bankBin: tr.toMember.bank_bin,
                          accountNo: tr.toMember.account_no,
                          accountName: tr.toMember.account_name || tr.toMember.name,
                          vietQrUrl: tr.vietQrUrl,
                        })
                      }
                      className="inline-flex items-center gap-1 px-3 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold cursor-pointer shrink-0"
                    >
                      <QrCode className="w-3.5 h-3.5" />
                      <span>VietQR</span>
                    </button>
                  </div>
                );
              })}
            </div>
            {drinkingDebtRows.length > DEBT_LIMIT && (
              <button
                type="button"
                onClick={() => setShowAllDebts((v) => !v)}
                className="w-full py-2.5 px-4 border-t border-slate-100 bg-slate-50/70 hover:bg-slate-100 text-xs font-bold text-orange-600 flex items-center justify-center gap-1 cursor-pointer"
              >
                {showAllDebts ? (
                  <>
                    <ChevronUp className="w-4 h-4" />
                    <span>Thu gọn danh sách</span>
                  </>
                ) : (
                  <>
                    <ChevronDown className="w-4 h-4" />
                    <span>Xem thêm {drinkingDebtRows.length - DEBT_LIMIT} khoản nữa</span>
                  </>
                )}
              </button>
            )}
          </>
        )}
      </section>

      {/* Thanh tỷ trọng chi tiêu gọn + Biểu đồ chi tiết thu gọn */}
      <section className="bg-white rounded-2xl border border-slate-200 p-3.5 shadow-xs space-y-2.5">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div>
            <h2 className="text-sm font-bold text-slate-900">Tỷ trọng chi tiêu kỳ này</h2>
            <p className="text-[11px] text-slate-500">
              Cầu lông {badmintonSharePct}% ({formatVND(badmintonDisplayCost)}) • Ăn nhậu{' '}
              {drinkingSharePct}% ({formatVND(drinkingCostInPeriod)})
            </p>
          </div>
          <button
            type="button"
            onClick={() => setShowDetailedChart((v) => !v)}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold cursor-pointer"
          >
            <BarChart3 className="w-3.5 h-3.5" />
            <span>{showDetailedChart ? 'Ẩn biểu đồ' : 'Biểu đồ chi tiết'}</span>
          </button>
        </div>

        <div className="h-2.5 rounded-full bg-slate-100 overflow-hidden flex">
          {badmintonSharePct > 0 && (
            <div
              className="h-full bg-emerald-600 transition-all"
              style={{ width: `${badmintonSharePct}%` }}
            />
          )}
          {drinkingSharePct > 0 && (
            <div
              className="h-full bg-orange-500 transition-all"
              style={{ width: `${drinkingSharePct}%` }}
            />
          )}
        </div>

        {showDetailedChart && (
          <div className="pt-2.5 border-t border-slate-100 space-y-3">
            {/* Thanh điều khiển góc nhìn (Theo ngày / Theo tuần / Cột / Tỷ trọng) */}
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div className="flex items-center gap-2 flex-wrap">
                {periodType === 'MONTH' && (
                  <div className="inline-flex bg-slate-100 p-1 rounded-xl shrink-0">
                    <button
                      type="button"
                      onClick={() => {
                        setChartGranularity('DAY');
                        setSelectedBucketKey(null);
                      }}
                      className={`px-2.5 py-1 rounded-lg text-xs font-semibold cursor-pointer ${
                        chartGranularity === 'DAY'
                          ? 'bg-white text-[#113b66] shadow-xs'
                          : 'text-slate-500 hover:text-slate-800'
                      }`}
                    >
                      Theo ngày
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setChartGranularity('WEEK');
                        setSelectedBucketKey(null);
                      }}
                      className={`px-2.5 py-1 rounded-lg text-xs font-semibold cursor-pointer ${
                        chartGranularity === 'WEEK'
                          ? 'bg-white text-[#113b66] shadow-xs'
                          : 'text-slate-500 hover:text-slate-800'
                      }`}
                    >
                      Theo tuần
                    </button>
                  </div>
                )}

                {periodType === 'QUARTER' && (
                  <div className="inline-flex bg-slate-100 p-1 rounded-xl shrink-0">
                    <button
                      type="button"
                      onClick={() => {
                        setChartGranularity('WEEK');
                        setSelectedBucketKey(null);
                      }}
                      className={`px-2.5 py-1 rounded-lg text-xs font-semibold cursor-pointer ${
                        chartGranularity === 'WEEK'
                          ? 'bg-white text-[#113b66] shadow-xs'
                          : 'text-slate-500 hover:text-slate-800'
                      }`}
                    >
                      Theo tuần
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setChartGranularity('MONTH');
                        setSelectedBucketKey(null);
                      }}
                      className={`px-2.5 py-1 rounded-lg text-xs font-semibold cursor-pointer ${
                        chartGranularity === 'MONTH'
                          ? 'bg-white text-[#113b66] shadow-xs'
                          : 'text-slate-500 hover:text-slate-800'
                      }`}
                    >
                      Theo tháng
                    </button>
                  </div>
                )}

                {periodType === 'YEAR' && (
                  <div className="inline-flex bg-slate-100 p-1 rounded-xl shrink-0">
                    <button
                      type="button"
                      onClick={() => {
                        setChartGranularity('MONTH');
                        setSelectedBucketKey(null);
                      }}
                      className={`px-2.5 py-1 rounded-lg text-xs font-semibold cursor-pointer ${
                        chartGranularity === 'MONTH'
                          ? 'bg-white text-[#113b66] shadow-xs'
                          : 'text-slate-500 hover:text-slate-800'
                      }`}
                    >
                      Theo tháng
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setChartGranularity('QUARTER');
                        setSelectedBucketKey(null);
                      }}
                      className={`px-2.5 py-1 rounded-lg text-xs font-semibold cursor-pointer ${
                        chartGranularity === 'QUARTER'
                          ? 'bg-white text-[#113b66] shadow-xs'
                          : 'text-slate-500 hover:text-slate-800'
                      }`}
                    >
                      Theo quý
                    </button>
                  </div>
                )}

                {chartMode === 'BAR' && chartGranularity === 'DAY' && (
                  <button
                    type="button"
                    onClick={() => {
                      setOnlyActiveDays((v) => !v);
                      setSelectedBucketKey(null);
                    }}
                    className={`px-2.5 py-1 rounded-xl border text-[11px] font-semibold transition cursor-pointer ${
                      onlyActiveDays
                        ? 'bg-emerald-50 border-emerald-300 text-emerald-800'
                        : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
                    }`}
                  >
                    {onlyActiveDays ? '✓ Chỉ ngày có buổi' : 'Hiện cả ngày trống'}
                  </button>
                )}
              </div>

              <div className="inline-flex bg-slate-100 p-1 rounded-xl shrink-0">
                <button
                  type="button"
                  onClick={() => setChartMode('BAR')}
                  className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-semibold whitespace-nowrap cursor-pointer ${
                    chartMode === 'BAR' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-500'
                  }`}
                >
                  <BarChart3 className="w-3.5 h-3.5 shrink-0" />
                  <span>Cột</span>
                </button>
                <button
                  type="button"
                  onClick={() => setChartMode('PIE')}
                  className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-semibold whitespace-nowrap cursor-pointer ${
                    chartMode === 'PIE' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-500'
                  }`}
                >
                  <PieChartIcon className="w-3.5 h-3.5 shrink-0" />
                  <span>Tỷ trọng</span>
                </button>
              </div>
            </div>

            {chartMode === 'BAR' ? (
              chartHighlights.totalSessions === 0 ? (
                <div className="h-48 flex items-center justify-center text-xs text-slate-400">
                  Chưa có buổi phát sinh chi tiêu trong kỳ này.
                </div>
              ) : (
                <div className="space-y-3">
                  {/* Dải tóm tắt nhanh đỉnh chi tiêu & trung bình */}
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-[11px]">
                    <div className="rounded-xl bg-slate-50 border border-slate-200/80 px-3 py-2">
                      <span className="text-slate-500">Tổng phát sinh các buổi</span>
                      <p className="font-extrabold text-slate-900 text-xs mt-0.5">
                        {formatVND(chartHighlights.totalPeriodSpend)} ·{' '}
                        <span className="font-semibold text-slate-600">
                          {chartHighlights.totalSessions} buổi
                        </span>
                      </p>
                    </div>
                    <div className="rounded-xl bg-slate-50 border border-slate-200/80 px-3 py-2">
                      <span className="text-slate-500">
                        {chartGranularity === 'WEEK'
                          ? 'Tuần chi cao nhất'
                          : chartGranularity === 'MONTH'
                          ? 'Tháng chi cao nhất'
                          : chartGranularity === 'QUARTER'
                          ? 'Quý chi cao nhất'
                          : 'Ngày chi cao nhất'}
                      </span>
                      <p className="font-extrabold text-rose-600 text-xs mt-0.5 truncate">
                        {chartHighlights.peakBucket
                          ? `${chartHighlights.peakBucket.label}: ${formatVND(
                              chartHighlights.peakBucket.total
                            )}`
                          : '—'}
                      </p>
                    </div>
                    <div className="rounded-xl bg-slate-50 border border-slate-200/80 px-3 py-2">
                      <span className="text-slate-500">
                        {chartGranularity === 'WEEK'
                          ? 'TB / tuần có buổi'
                          : chartGranularity === 'MONTH'
                          ? 'TB / tháng có buổi'
                          : chartGranularity === 'QUARTER'
                          ? 'TB / quý'
                          : 'TB / ngày có buổi'}
                      </span>
                      <p className="font-extrabold text-slate-900 text-xs mt-0.5">
                        {formatVND(chartHighlights.avgPerActiveBucket)} ({chartHighlights.activeBucketsCount}{' '}
                        {chartGranularity === 'WEEK'
                          ? 'tuần'
                          : chartGranularity === 'MONTH'
                          ? 'tháng'
                          : chartGranularity === 'QUARTER'
                          ? 'quý'
                          : 'ngày'}
                        )
                      </p>
                    </div>
                  </div>

                  {monthlyBillCostInPeriod > 0 && (
                    <p className="text-[11px] text-slate-500">
                      Ghi chú: Biểu đồ cột thống kê chi phí trực tiếp của từng buổi chơi/nhậu; tiền sân cố định tháng (
                      <strong>{formatVND(monthlyBillCostInPeriod)}</strong>) được cộng vào tổng chi tháng.
                    </p>
                  )}

                  <div className="h-60 w-full">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart
                        data={barChartData}
                        margin={{ top: 8, right: 8, left: -12, bottom: 0 }}
                      >
                        <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                        <XAxis
                          dataKey="name"
                          interval={
                            chartGranularity === 'DAY' && barChartData.length > 16 ? 1 : 0
                          }
                          tick={{ fontSize: 10, fill: '#64748b' }}
                        />
                        <YAxis
                          tickFormatter={formatCompactAxis}
                          tick={{ fontSize: 11, fill: '#64748b' }}
                        />
                        <Tooltip
                          content={({ active, payload }) => {
                            if (!active || !payload || payload.length === 0) return null;
                            const b = payload[0]?.payload as DashboardChartBucket | undefined;
                            if (!b) return null;
                            return (
                              <div className="bg-white rounded-xl border border-slate-200 shadow-lg px-3 py-2 text-xs space-y-1">
                                <p className="font-bold text-slate-900">{b.label}</p>
                                {b.sessionCount === 0 ? (
                                  <p className="text-slate-400">Không có buổi nào</p>
                                ) : (
                                  <>
                                    <p className="text-emerald-700 font-semibold">
                                      Cầu lông ({b.badmintonCount} buổi): {formatVND(b.badminton)}
                                    </p>
                                    <p className="text-orange-600 font-semibold">
                                      Ăn nhậu ({b.drinkingCount} buổi): {formatVND(b.drinking)}
                                    </p>
                                    <p className="font-extrabold text-slate-900 pt-0.5 border-t border-slate-100">
                                      Tổng: {formatVND(b.total)}
                                    </p>
                                    <p className="text-[10px] text-slate-400">
                                      Bấm vào cột để xem chi tiết buổi
                                    </p>
                                  </>
                                )}
                              </div>
                            );
                          }}
                        />
                        <Legend wrapperStyle={{ fontSize: '12px' }} />
                        <Bar
                          dataKey="badminton"
                          name="Chi Cầu lông"
                          stackId={chartGranularity === 'DAY' ? 'spend' : undefined}
                          fill="#059669"
                          radius={chartGranularity === 'DAY' ? [0, 0, 0, 0] : [6, 6, 0, 0]}
                          maxBarSize={chartGranularity === 'DAY' ? 18 : 34}
                          className="cursor-pointer"
                          onClick={(entry) => {
                            const bucket =
                              (entry as unknown as { payload?: DashboardChartBucket })?.payload ||
                              (entry as unknown as DashboardChartBucket);
                            if (bucket?.key && bucket.sessionCount > 0) {
                              setSelectedBucketKey((prev) =>
                                prev === bucket.key ? null : bucket.key
                              );
                            }
                          }}
                        />
                        <Bar
                          dataKey="drinking"
                          name="Chi Ăn nhậu"
                          stackId={chartGranularity === 'DAY' ? 'spend' : undefined}
                          fill="#f97316"
                          radius={[6, 6, 0, 0]}
                          maxBarSize={chartGranularity === 'DAY' ? 18 : 34}
                          className="cursor-pointer"
                          onClick={(entry) => {
                            const bucket =
                              (entry as unknown as { payload?: DashboardChartBucket })?.payload ||
                              (entry as unknown as DashboardChartBucket);
                            if (bucket?.key && bucket.sessionCount > 0) {
                              setSelectedBucketKey((prev) =>
                                prev === bucket.key ? null : bucket.key
                              );
                            }
                          }}
                        />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>

                  {/* Drilldown chi tiết các buổi của ngày / tuần được bấm */}
                  {selectedBucket && selectedBucket.sessions.length > 0 && (
                    <div className="rounded-xl bg-slate-50 border border-slate-200 p-3 space-y-2 text-xs">
                      <div className="flex items-center justify-between gap-2">
                        <p className="font-bold text-slate-900">
                          Chi tiết {selectedBucket.label} ({selectedBucket.sessions.length} buổi ·{' '}
                          {formatVND(selectedBucket.total)})
                        </p>
                        <button
                          type="button"
                          onClick={() => setSelectedBucketKey(null)}
                          className="p-1 rounded-lg hover:bg-slate-200 text-slate-500 cursor-pointer"
                          aria-label="Đóng chi tiết cột"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>
                      <div className="space-y-1.5">
                        {selectedBucket.sessions.map((s) => (
                          <div
                            key={s.session_id}
                            className="bg-white rounded-lg border border-slate-200/80 px-3 py-2 flex items-center justify-between gap-2 flex-wrap"
                          >
                            <div className="flex items-center gap-2 min-w-0">
                              <span
                                className={`text-[10px] font-bold px-1.5 py-0.5 rounded shrink-0 ${
                                  s.type === 'BADMINTON'
                                    ? 'bg-emerald-100 text-emerald-800'
                                    : 'bg-orange-100 text-orange-800'
                                }`}
                              >
                                {s.type === 'BADMINTON' ? 'Cầu lông' : 'Ăn nhậu'}
                              </span>
                              <span className="font-semibold text-slate-900 truncate">
                                {s.title}
                              </span>
                              <span className="text-[11px] text-slate-500 shrink-0">
                                ({formatShortDateVN(s.date)} · {s.attendee_count} người)
                              </span>
                            </div>
                            <div className="flex items-center gap-2 shrink-0">
                              <span className="font-extrabold text-slate-900">
                                {formatVND(s.total_amount)}
                              </span>
                              {onGoToSessionDetail && (
                                <button
                                  type="button"
                                  onClick={() => onGoToSessionDetail(s)}
                                  className="text-[11px] font-bold text-[#1d5fa7] hover:underline cursor-pointer"
                                >
                                  Chi tiết →
                                </button>
                              )}
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )
            ) : pieChartData.length === 0 ? (
              <div className="h-48 flex items-center justify-center text-xs text-slate-400">
                Chưa có phát sinh chi tiêu trong kỳ này.
              </div>
            ) : (
              <div className="h-56 w-full flex flex-col sm:flex-row items-center">
                <div className="w-full h-48 sm:flex-1">
                  <ResponsiveContainer width="100%" height="100%">
                    <PieChart>
                      <Pie
                        data={pieChartData}
                        dataKey="value"
                        nameKey="name"
                        cx="50%"
                        cy="50%"
                        innerRadius={48}
                        outerRadius={76}
                        paddingAngle={4}
                      >
                        {pieChartData.map((item) => (
                          <Cell key={item.name} fill={item.color} />
                        ))}
                      </Pie>
                      <Tooltip formatter={(value) => formatVND(Number(value) || 0)} />
                    </PieChart>
                  </ResponsiveContainer>
                </div>
                <div className="flex sm:flex-col gap-4 sm:gap-2 text-xs pr-2">
                  {pieChartData.map((item) => (
                    <div key={item.name} className="flex items-center gap-2">
                      <span
                        className="w-3 h-3 rounded-full shrink-0"
                        style={{ backgroundColor: item.color }}
                      />
                      <div>
                        <p className="text-slate-500">{item.name}</p>
                        <p className="font-bold text-slate-900">{formatVND(item.value)}</p>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </section>

      {/* Buổi gần nhất: mở chi tiết ngay tại chỗ + nhảy Công nợ / Lịch sử buổi */}
      <section className="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-100 flex items-center justify-between">
          <div>
            <h2 className="text-sm font-bold text-slate-900">Buổi gần nhất</h2>
            <p className="text-xs text-slate-400">
              Bấm vào buổi để xem chi tiết hoặc nhảy vào công nợ
            </p>
          </div>
          <button
            type="button"
            onClick={() => (onGoToSessions ? onGoToSessions('ALL') : onGoToDebts())}
            className="text-xs font-semibold text-emerald-700 hover:underline cursor-pointer"
          >
            Xem tất cả →
          </button>
        </div>

        {recentSessions.length === 0 ? (
          <div className="p-6 text-center text-xs text-slate-400">Chưa có buổi chơi nào.</div>
        ) : (
          <div className="divide-y divide-slate-100">
            {recentSessions.map((s) => {
              const isExpanded = expandedSessionId === s.session_id;
              const detail = sessionDetailCache[s.session_id];
              const unpaidCount = unpaidCountBySession.get(s.session_id) || 0;
              return (
                <div key={s.session_id}>
                  <button
                    type="button"
                    onClick={() => void handleToggleRecentDetail(s.session_id)}
                    className="w-full text-left px-4 py-3 flex items-center justify-between gap-3 hover:bg-slate-50 active:bg-slate-100/80 transition cursor-pointer"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span
                          className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                            s.type === 'BADMINTON'
                              ? 'bg-emerald-50 text-emerald-700'
                              : 'bg-orange-50 text-orange-700'
                          }`}
                        >
                          {s.type === 'BADMINTON' ? 'Cầu lông' : 'Ăn nhậu'}
                        </span>
                        {s.type === 'BADMINTON' && s.billing_mode === 'AD_HOC' && (
                          <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-sky-100 text-sky-800">
                            Phát sinh
                          </span>
                        )}
                        <span className="text-xs text-slate-400">{formatDateVN(s.date)}</span>
                        {unpaidCount > 0 ? (
                          <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-rose-50 text-rose-700">
                            Chưa thu {unpaidCount}
                          </span>
                        ) : (
                          <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700">
                            Đã đủ
                          </span>
                        )}
                      </div>
                      <p className="text-sm font-semibold text-slate-900 truncate mt-1">{s.title}</p>
                      {(s.type === 'DRINKING' ||
                        (s.type === 'BADMINTON' && s.billing_mode === 'AD_HOC')) &&
                        (s.payer_name || s.payer_id) && (
                          <p
                            className={`text-[11px] font-medium mt-0.5 truncate ${
                              s.type === 'BADMINTON' ? 'text-sky-700' : 'text-orange-700'
                            }`}
                          >
                            Người ứng:{' '}
                            {s.payer_name ||
                              membersMap.get(s.payer_id)?.name ||
                              s.payer_id}
                          </p>
                        )}
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <div className="text-right">
                        <p className="text-sm font-bold text-slate-900">{formatVND(s.total_amount)}</p>
                        <p className="text-[11px] text-slate-500">
                          {s.attendee_count} người
                          {s.per_person_amount > 0 ? ` • ${formatVND(s.per_person_amount)}/ng` : ''}
                        </p>
                      </div>
                      {isExpanded ? (
                        <ChevronUp className="w-4 h-4 text-slate-400" />
                      ) : (
                        <ChevronDown className="w-4 h-4 text-slate-400" />
                      )}
                    </div>
                  </button>

                  {isExpanded && (
                    <div>
                      <SessionDetailPanel
                        session={s}
                        detail={detail}
                        loading={loadingSessionId === s.session_id}
                        membersMap={membersMap}
                        myMemberId={myMemberId}
                        isEditor={isAdmin}
                        treasurer={treasurer}
                        settings={bootstrap?.settings}
                        busyKey={busyKey}
                        onOpenQr={onOpenQr}
                        onMarkBadmintonPaid={handleInlineMarkBadmintonPaid}
                        onMarkDrinkingPaid={handleInlineMarkDrinkingPaid}
                      />
                      <div className="bg-slate-50 border-t border-slate-200/70 px-3 py-2 flex items-center justify-end gap-2 flex-wrap">
                        {unpaidCount > 0 && onGoToSessionDebts && (
                          <button
                            type="button"
                            onClick={() => onGoToSessionDebts(s)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold cursor-pointer"
                          >
                            <span>Xem công nợ buổi này</span>
                            <ArrowRight className="w-3.5 h-3.5" />
                          </button>
                        )}
                        {onGoToSessionDetail && (
                          <button
                            type="button"
                            onClick={() => onGoToSessionDetail(s)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white border border-slate-200 hover:bg-slate-100 text-slate-700 text-xs font-semibold cursor-pointer"
                          >
                            <ExternalLink className="w-3.5 h-3.5" />
                            <span>Mở trong Lịch sử buổi</span>
                          </button>
                        )}
                        {isAdmin && onEditSession && (
                          <button
                            type="button"
                            onClick={() => onEditSession(s)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-amber-50 hover:bg-amber-100 text-amber-800 text-xs font-semibold cursor-pointer"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                            <span>Sửa buổi</span>
                          </button>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
