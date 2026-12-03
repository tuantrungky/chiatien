import { Suspense, lazy, useEffect, useMemo, useState } from 'react';
import { Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { AlertTriangle } from 'lucide-react';
import { ClubAccessGate } from './components/ClubAccessGate';
import { GlobalSavingOverlay } from './components/GlobalSavingOverlay';
import { Layout, type ActiveTab } from './components/Layout';
import { MemberIdentityModal } from './components/MemberIdentityModal';
import { MobileExitGuard } from './components/MobileExitGuard';
import { ReauthModal } from './components/ReauthModal';
import { SkeletonLoader } from './components/SkeletonLoader';
import { VietQRModal, type VietQRModalData } from './components/VietQRModal';
import { useAuth } from './contexts/AuthContext';
import { useToast } from './contexts/ToastContext';
import { useClubData } from './hooks/useClubData';
import { isMockMode } from './services/api';
import type { ScheduleDay, Session, SessionType } from './types';

// Code-splitting cho toàn bộ các trang để giữ chunk chính gọn nhẹ
const DashboardPage = lazy(() =>
  import('./pages/DashboardPage').then((m) => ({ default: m.DashboardPage }))
);
const CalendarPage = lazy(() =>
  import('./pages/CalendarPage').then((m) => ({ default: m.CalendarPage }))
);
const DebtsAndSessionsPage = lazy(() =>
  import('./pages/DebtsAndSessionsPage').then((m) => ({ default: m.DebtsAndSessionsPage }))
);
const MonthlyBadmintonPage = lazy(() =>
  import('./pages/MonthlyBadmintonPage').then((m) => ({ default: m.MonthlyBadmintonPage }))
);
const CreateSessionPage = lazy(() =>
  import('./pages/CreateSessionPage').then((m) => ({ default: m.CreateSessionPage }))
);
const SettingsPage = lazy(() =>
  import('./pages/SettingsPage').then((m) => ({ default: m.SettingsPage }))
);
const ExcelExportModal = lazy(() =>
  import('./components/ExcelExportModal').then((m) => ({ default: m.ExcelExportModal }))
);

const TAB_PATHS: Record<ActiveTab, string> = {
  dashboard: '/',
  calendar: '/calendar',
  debts: '/debts',
  monthly: '/monthly',
  create: '/create',
  settings: '/settings',
};

function pathToTab(pathname: string): ActiveTab {
  if (pathname.startsWith('/calendar')) return 'calendar';
  if (pathname.startsWith('/debts')) return 'debts';
  if (pathname.startsWith('/monthly')) return 'monthly';
  if (pathname.startsWith('/create')) return 'create';
  if (pathname.startsWith('/settings')) return 'settings';
  return 'dashboard';
}

export default function App() {
  const { isAdmin, isEditor, isLoggedIn, isClubMember, authReady } = useAuth();
  const canManageCalendar = isAdmin || isEditor;
  const canAccessClubData = isMockMode() || (isLoggedIn && isClubMember);
  const toast = useToast();
  const location = useLocation();
  const navigate = useNavigate();
  const activeTab = pathToTab(location.pathname);

  const [qrModalData, setQrModalData] = useState<VietQRModalData | null>(null);
  const [exportOpen, setExportOpen] = useState(false);
  const [editingSession, setEditingSession] = useState<Session | null>(null);
  const [prefillPlan, setPrefillPlan] = useState<ScheduleDay | null>(null);
  const [createInitialType, setCreateInitialType] = useState<SessionType>('BADMINTON');
  const [createInitialDate, setCreateInitialDate] = useState<string | undefined>(undefined);
  const [createInitialAdhoc, setCreateInitialAdhoc] = useState<boolean>(false);
  const [createReturnPath, setCreateReturnPath] = useState<string>('/');

  const {
    loading,
    refreshing,
    error,
    lastUpdatedAt,
    periodType,
    refDate,
    setPeriodType,
    setRefDate,
    activeMonth,
    setActiveMonth,
    bootstrap,
    dashboard,
    sessions,
    debts,
    schedule,
    monthlyBill,
    guestStats,
    simplifiedDrinkingDebts,
    refreshAll,
  } = useClubData(canAccessClubData, {
    accessScope: isAdmin ? 'FULL' : isEditor ? 'CALENDAR_EDITOR' : 'SCHEDULE_ONLY',
  });

  useEffect(() => {
    const allowedWhenNotAdmin =
      activeTab === 'calendar' || (canManageCalendar && activeTab === 'create');
    if (!isAdmin && !allowedWhenNotAdmin) {
      navigate('/calendar', { replace: true });
      setEditingSession(null);
      setPrefillPlan(null);
    }
  }, [isAdmin, canManageCalendar, activeTab, navigate]);

  const treasurer = useMemo(
    () =>
      bootstrap?.members.find(
        (m) => m.member_id === bootstrap.settings.treasurer_member_id
      ),
    [bootstrap]
  );

  const clubName = bootstrap?.settings.club_name || 'CLB Cầu Lông & Nhậu';

  const handleChangeTab = (tab: ActiveTab) => {
    if (tab !== 'create') {
      setEditingSession(null);
      setPrefillPlan(null);
    }
    navigate(TAB_PATHS[tab]);
  };

  const captureReturnPath = () => {
    if (!location.pathname.startsWith('/create')) {
      setCreateReturnPath(`${location.pathname}${location.search}` || '/');
    }
  };

  const buildSessionDebtsUrl = (session: Session): string => {
    const source =
      session.type === 'DRINKING'
        ? 'DRINKING'
        : session.billing_mode === 'AD_HOC'
        ? 'ADHOC'
        : 'GUEST';
    return `/debts?date=${encodeURIComponent(session.date)}&source=${source}`;
  };

  const buildSessionDetailUrl = (session: Session): string =>
    `/debts?tab=sessions&sessionId=${encodeURIComponent(session.session_id)}`;

  const handleEditSession = (session: Session) => {
    if (!canManageCalendar) return;
    captureReturnPath();
    setPrefillPlan(null);
    setEditingSession(session);
    navigate('/create');
  };

  const handleCheckInPlan = (plan: ScheduleDay) => {
    if (!canManageCalendar) return;
    captureReturnPath();
    setEditingSession(null);
    setPrefillPlan(plan);
    setCreateInitialType('BADMINTON');
    setCreateInitialDate(plan.date);
    setCreateInitialAdhoc(false);
    navigate('/create');
  };

  const handleCreateNewSession = (
    type: SessionType,
    options?: { date?: string; isAdhoc?: boolean }
  ) => {
    if (!canManageCalendar) return;
    captureReturnPath();
    setEditingSession(null);
    setPrefillPlan(null);
    setCreateInitialType(type);
    setCreateInitialDate(options?.date);
    setCreateInitialAdhoc(Boolean(options?.isAdhoc));
    navigate('/create');
  };

  const handleManualRefresh = async () => {
    const ok = await refreshAll();
    if (ok) toast.success('Đã đồng bộ dữ liệu mới nhất.');
    else toast.error('Không thể đồng bộ dữ liệu mới.');
  };

  const outstandingCount =
    (debts?.badminton.monthlyDues.length ?? 0) +
    (debts?.badminton.guestDues.length ?? 0) +
    (debts?.badminton.adhocDues?.length ?? 0) +
    (debts?.manual?.items.length ?? 0) +
    simplifiedDrinkingDebts.transfers.length;

  if (!isMockMode() && (!authReady || !canAccessClubData)) {
    return <ClubAccessGate />;
  }

  return (
    <Layout
      activeTab={activeTab}
      onChangeTab={handleChangeTab}
      onCreateSession={(t) => handleCreateNewSession(t)}
      clubName={clubName}
      treasurer={treasurer}
      refreshing={refreshing}
      lastUpdatedAt={lastUpdatedAt}
      onRefresh={() => void handleManualRefresh()}
      onOpenExport={isAdmin ? () => setExportOpen(true) : undefined}
      outstandingCount={outstandingCount}
    >
      {error && (
        <div className="mb-4 rounded-2xl bg-rose-50 border border-rose-200 px-4 py-3 flex items-start gap-2.5 text-xs sm:text-sm text-rose-800">
          <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
          <div className="flex-1">
            <p className="font-semibold">Không thể tải dữ liệu mới</p>
            <p className="text-rose-700 mt-0.5">{error}</p>
          </div>
        </div>
      )}

      {loading ? (
        <SkeletonLoader />
      ) : !bootstrap && error ? (
        <div className="bg-white rounded-3xl border border-rose-200 p-6 sm:p-8 text-center shadow-sm">
          <AlertTriangle className="w-8 h-8 text-rose-500 mx-auto mb-3" />
          <p className="text-base font-bold text-slate-900">Không tải được dữ liệu câu lạc bộ</p>
          <p className="text-xs sm:text-sm text-slate-600 mt-1">{error}</p>
          <button
            type="button"
            onClick={() => void handleManualRefresh()}
            className="mt-4 inline-flex items-center justify-center rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-semibold px-4 py-2.5 transition-colors"
          >
            Thử tải lại
          </button>
        </div>
      ) : (
        <Suspense fallback={<SkeletonLoader />}>
          <Routes>
            <Route
              path="/"
              element={
                isAdmin ? (
                  <DashboardPage
                    periodType={periodType}
                    refDate={refDate}
                    onChangePeriodType={setPeriodType}
                    onChangeRefDate={setRefDate}
                    bootstrap={bootstrap}
                    dashboard={dashboard}
                    sessions={sessions}
                    debts={debts}
                    schedule={schedule}
                    monthlyBill={monthlyBill}
                    simplifiedDrinkingDebts={simplifiedDrinkingDebts}
                    onOpenQr={setQrModalData}
                    onGoToDebts={() => navigate('/debts')}
                    onGoToSessions={(type) =>
                      navigate(
                        type && type !== 'ALL' ? `/debts?tab=sessions&type=${type}` : '/debts?tab=sessions'
                      )
                    }
                    onGoToCalendar={() => navigate('/calendar')}
                    onGoToMonthly={() => navigate('/monthly')}
                    onCheckInPlan={handleCheckInPlan}
                    onCreateSession={handleCreateNewSession}
                    onEditSession={handleEditSession}
                    onRefreshAll={refreshAll}
                    onGoToSessionDebts={(session) => navigate(buildSessionDebtsUrl(session))}
                    onGoToSessionDetail={(session) => navigate(buildSessionDetailUrl(session))}
                  />
                ) : (
                  <Navigate to="/calendar" replace />
                )
              }
            />

            <Route
              path="/calendar"
              element={
                bootstrap ? (
                  <CalendarPage
                    activeMonth={activeMonth}
                    onChangeMonth={setActiveMonth}
                    schedule={schedule}
                    sessions={sessions}
                    members={bootstrap.members}
                    settings={bootstrap.settings}
                    treasurer={treasurer}
                    onOpenQr={setQrModalData}
                    onRefreshAll={refreshAll}
                    onCheckInPlan={handleCheckInPlan}
                    onEditSession={handleEditSession}
                    onCreateAdhocBadmintonOnDate={(d) =>
                      handleCreateNewSession('BADMINTON', { date: d, isAdhoc: true })
                    }
                    onCreateDrinkingOnDate={(d) => handleCreateNewSession('DRINKING', { date: d })}
                  />
                ) : (
                  <SkeletonLoader />
                )
              }
            />

            <Route
              path="/debts"
              element={
                isAdmin ? (
                  <DebtsAndSessionsPage
                    bootstrap={bootstrap}
                    debts={debts}
                    simplifiedDrinkingDebts={simplifiedDrinkingDebts}
                    sessions={sessions}
                    onOpenQr={setQrModalData}
                    onRefreshAll={refreshAll}
                    onEditSession={handleEditSession}
                    onCreateNewSession={(t) => handleCreateNewSession(t)}
                    onOpenExport={() => setExportOpen(true)}
                  />
                ) : (
                  <Navigate to="/calendar" replace />
                )
              }
            />

            <Route
              path="/monthly"
              element={
                isAdmin ? (
                  <MonthlyBadmintonPage
                    bootstrap={bootstrap}
                    monthlyBill={monthlyBill}
                    guestStats={guestStats}
                    sessions={sessions}
                    activeMonth={activeMonth}
                    onChangeMonth={setActiveMonth}
                    onOpenQr={setQrModalData}
                    onRefreshAll={refreshAll}
                    onOpenExport={() => setExportOpen(true)}
                  />
                ) : (
                  <Navigate to="/calendar" replace />
                )
              }
            />

            <Route
              path="/create"
              element={
                canManageCalendar && bootstrap ? (
                  <CreateSessionPage
                    key={
                      editingSession?.session_id ||
                      prefillPlan?.plan_id ||
                      `${createInitialType}-${createInitialDate || 'new'}-${createInitialAdhoc ? 'adhoc' : 'std'}`
                    }
                    members={bootstrap.members}
                    settings={bootstrap.settings}
                    closedMonths={bootstrap.closedMonths || []}
                    shuttleInventoryQty={monthlyBill?.fundSummary?.shuttleInventoryQty}
                    shuttleInventoryLots={monthlyBill?.fundSummary?.shuttleInventoryLots}
                    editingSession={editingSession}
                    prefillPlan={prefillPlan}
                    initialType={createInitialType}
                    initialDate={createInitialDate}
                    initialAdhoc={createInitialAdhoc}
                    onCancelEdit={() => {
                      const fallback = isAdmin ? '/' : '/calendar';
                      const target = createReturnPath && !createReturnPath.startsWith('/create') ? createReturnPath : fallback;
                      setEditingSession(null);
                      setPrefillPlan(null);
                      setCreateInitialAdhoc(false);
                      navigate(target);
                    }}
                    onSaved={async (saved) => {
                      await refreshAll();
                      const fallback = isAdmin ? '/' : '/calendar';
                      const target = createReturnPath && !createReturnPath.startsWith('/create') ? createReturnPath : fallback;
                      setEditingSession(null);
                      setPrefillPlan(null);
                      setCreateInitialAdhoc(false);
                      navigate(target);
                      if (!saved.isEdit && saved.hasUnpaidDebts) {
                        toast.success(
                          `Đã lưu buổi "${saved.session.title}"`,
                          isAdmin
                            ? {
                                action: {
                                  label: 'Xem công nợ →',
                                  onClick: () => navigate(buildSessionDebtsUrl(saved.session)),
                                },
                              }
                            : undefined
                        );
                      } else {
                        toast.success(
                          saved.isEdit
                            ? `Đã cập nhật "${saved.session.title}"`
                            : `Đã lưu buổi "${saved.session.title}"`,
                          isAdmin
                            ? {
                                action: {
                                  label: 'Xem chi tiết →',
                                  onClick: () => navigate(buildSessionDetailUrl(saved.session)),
                                },
                              }
                            : undefined
                        );
                      }
                    }}
                  />
                ) : (
                  <Navigate to={isAdmin ? '/' : '/calendar'} replace />
                )
              }
            />

            <Route
              path="/settings"
              element={
                isAdmin && bootstrap ? (
                  <SettingsPage
                    members={bootstrap.members}
                    settings={bootstrap.settings}
                    onRefreshAll={refreshAll}
                  />
                ) : (
                  <Navigate to={isAdmin ? '/' : '/calendar'} replace />
                )
              }
            />

            <Route path="*" element={<Navigate to={isAdmin ? '/' : '/calendar'} replace />} />
          </Routes>
        </Suspense>
      )}

      <VietQRModal
        key={
          qrModalData
            ? `${qrModalData.accountNo}-${qrModalData.amount}-${qrModalData.transferContent}`
            : 'empty'
        }
        data={qrModalData}
        onClose={() => setQrModalData(null)}
      />

      <MemberIdentityModal
        members={bootstrap?.members || []}
        onLinked={refreshAll}
      />

      <ReauthModal />

      <MobileExitGuard />

      {isAdmin && exportOpen && (
        <Suspense fallback={null}>
          <ExcelExportModal
            members={bootstrap?.members || []}
            defaultPeriodMode={activeTab === 'dashboard' ? periodType : 'MONTH'}
            defaultRefDate={refDate}
            defaultMonth={activeMonth}
            onClose={() => setExportOpen(false)}
          />
        </Suspense>
      )}

      <GlobalSavingOverlay />
    </Layout>
  );
}
