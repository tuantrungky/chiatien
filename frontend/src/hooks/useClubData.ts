import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { fetchAllData, fetchScheduleBundle, subscribeClubChanges } from '../services/api';
import { getActiveProviderMode, subscribeProviderMode } from '../services/providerRegistry';
import type {
  AllDataResponse,
  BootstrapData,
  DashboardData,
  GuestStatsData,
  MonthlyBillData,
  PeriodType,
  ScheduleBundleData,
  ScheduleData,
  SeparatedDebtsData,
  Session,
  SimplifiedDebtResult,
} from '../types';
import { getTodayDateStr } from '../utils/dateFilters';
import { simplifyDebts } from '../utils/debtSimplifier';
import { trackWrite, wasWriteJustFinished } from '../utils/writeTracker';

const SWR_PREFIX = 'cln_swr_v6';

interface SwrCachePayload {
  data: AllDataResponse;
  lastUpdatedAt: number;
}

export type ClubDataAccessScope = 'FULL' | 'CALENDAR_EDITOR' | 'SCHEDULE_ONLY';

function getCacheKey(
  providerMode: string,
  periodType: PeriodType,
  refDate: string,
  activeMonth: string,
  scope: ClubDataAccessScope
): string {
  return scope !== 'FULL'
    ? `${SWR_PREFIX}_${scope}_${providerMode}_${activeMonth}`
    : `${SWR_PREFIX}_${providerMode}_${activeMonth}_${periodType}_${refDate}`;
}

function readSwrCache(key: string): SwrCachePayload | null {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as SwrCachePayload;
    if (!parsed?.data?.bootstrap || !parsed.lastUpdatedAt) return null;
    return parsed;
  } catch {
    return null;
  }
}

function writeSwrCache(key: string, payload: SwrCachePayload): void {
  try {
    localStorage.setItem(key, JSON.stringify(payload));
  } catch {
    // Ignore quota exceeded
  }
}

export interface UseClubDataResult {
  loading: boolean;
  refreshing: boolean;
  error: string | null;
  lastUpdatedAt: number | null;
  periodType: PeriodType;
  refDate: string;
  setPeriodType: (type: PeriodType) => void;
  setRefDate: (date: string) => void;
  activeMonth: string;
  setActiveMonth: (month: string) => void;
  bootstrap: BootstrapData | null;
  dashboard: DashboardData | null;
  sessions: Session[];
  debts: SeparatedDebtsData | null;
  schedule: ScheduleData | null;
  monthlyBill: MonthlyBillData | null;
  guestStats: GuestStatsData | null;
  simplifiedDrinkingDebts: SimplifiedDebtResult;
  refreshAll: () => Promise<boolean>;
}

export function useClubData(
  enabled = true,
  options?: { scheduleOnly?: boolean; accessScope?: ClubDataAccessScope }
): UseClubDataResult {
  const accessScope: ClubDataAccessScope =
    options?.accessScope || (options?.scheduleOnly ? 'SCHEDULE_ONLY' : 'FULL');
  const isFullAccess = accessScope === 'FULL';
  const [providerMode, setProviderMode] = useState(() => getActiveProviderMode());
  const [periodType, setPeriodType] = useState<PeriodType>('MONTH');
  const [refDate, setRefDate] = useState<string>(() => getTodayDateStr());
  const [activeMonth, setActiveMonth] = useState<string>(() => getTodayDateStr().slice(0, 7));

  const initialCache = useRef<SwrCachePayload | null>(
    enabled
      ? readSwrCache(
          getCacheKey(
            getActiveProviderMode(),
            'MONTH',
            getTodayDateStr(),
            getTodayDateStr().slice(0, 7),
            accessScope
          )
        )
      : null
  );

  const [allData, setAllData] = useState<AllDataResponse | null>(
    () => (enabled ? initialCache.current?.data ?? null : null)
  );
  const [scheduleBundle, setScheduleBundle] = useState<ScheduleBundleData | null>(null);
  const [lastUpdatedAt, setLastUpdatedAt] = useState<number | null>(
    () => (enabled ? initialCache.current?.lastUpdatedAt ?? null : null)
  );
  const [loading, setLoading] = useState<boolean>(() => Boolean(enabled && !initialCache.current));
  const [refreshing, setRefreshing] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    return subscribeProviderMode((nextMode) => {
      setProviderMode(nextMode);
    });
  }, []);

  const loadAll = useCallback(
    async (showSkeleton: boolean): Promise<boolean> => {
      if (!enabled) {
        setAllData(null);
        setScheduleBundle(null);
        setLastUpdatedAt(null);
        setLoading(false);
        setRefreshing(false);
        setError(null);
        return false;
      }
      const cacheKey = getCacheKey(providerMode, periodType, refDate, activeMonth, accessScope);
      const cached = !isFullAccess ? null : readSwrCache(cacheKey);
      if (cached && showSkeleton) {
        setAllData(cached.data);
        setLastUpdatedAt(cached.lastUpdatedAt);
        setLoading(false);
        setRefreshing(true);
      } else if (showSkeleton) {
        setLoading(true);
      } else {
        setRefreshing(true);
      }
      setError(null);

      try {
        if (!isFullAccess) {
          const includeSessions = accessScope === 'CALENDAR_EDITOR';
          const bundle = wasWriteJustFinished(1500)
            ? await trackWrite('Đang đồng bộ lại lịch mới nhất...', () =>
                fetchScheduleBundle(activeMonth, { includeSessions })
              )
            : await fetchScheduleBundle(activeMonth, { includeSessions });
          const now = Date.now();
          setScheduleBundle(bundle);
          setAllData(null);
          setLastUpdatedAt(now);
          return true;
        }

        const res = wasWriteJustFinished(1500)
          ? await trackWrite('Đang đồng bộ lại dữ liệu mới nhất...', () =>
              fetchAllData(periodType, refDate, activeMonth)
            )
          : await fetchAllData(periodType, refDate, activeMonth);
        const now = Date.now();
        setScheduleBundle(null);
        setAllData(res);
        setLastUpdatedAt(now);
        writeSwrCache(cacheKey, { data: res, lastUpdatedAt: now });
        return true;
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Không thể tải dữ liệu từ máy chủ.';
        setError(msg);
        return false;
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [enabled, providerMode, periodType, refDate, activeMonth, accessScope, isFullAccess]
  );

  useEffect(() => {
    if (!enabled) {
      setAllData(null);
      setScheduleBundle(null);
      setLastUpdatedAt(null);
      setLoading(false);
      setRefreshing(false);
      setError(null);
      return;
    }
    void loadAll(!isFullAccess ? scheduleBundle === null : allData === null);
  }, [enabled, isFullAccess, loadAll]); // eslint-disable-line react-hooks/exhaustive-deps

  // Real-time sync qua _meta/sync_state khi đang dùng Firebase
  useEffect(() => {
    if (!enabled || providerMode !== 'firebase') return;
    let debounceTimer: ReturnType<typeof setTimeout> | null = null;
    const unsub = subscribeClubChanges(() => {
      if (wasWriteJustFinished(1200)) return;
      if (debounceTimer) clearTimeout(debounceTimer);
      debounceTimer = setTimeout(() => {
        void loadAll(false);
      }, 350);
    });
    return () => {
      unsub();
      if (debounceTimer) clearTimeout(debounceTimer);
    };
  }, [providerMode, loadAll]);

  const refreshAll = useCallback(async (): Promise<boolean> => {
    return loadAll(false);
  }, [loadAll]);

  const simplifiedDrinkingDebts = useMemo<SimplifiedDebtResult>(() => {
    if (!allData) return { netBalances: [], transfers: [], totalOutstanding: 0, imbalanceAmount: 0 };
    const unreconciled =
      allData.debts.drinking.unreconciledSettlements ??
      allData.debts.drinking.recentSettlements.filter((s) => !s.is_reconciled);
    return simplifyDebts({
      attendances: allData.debts.drinking.unpaidAttendances,
      sessions: allData.sessions,
      members: allData.bootstrap.members,
      unreconciledSettlements: unreconciled,
      transferPrefix: allData.bootstrap.settings.transfer_prefix,
      vietqrTemplate: allData.bootstrap.settings.vietqr_template,
    });
  }, [allData]);

  return {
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
    bootstrap: !isFullAccess ? scheduleBundle?.bootstrap ?? null : allData?.bootstrap ?? null,
    dashboard: !isFullAccess ? null : allData?.dashboard ?? null,
    sessions:
      accessScope === 'CALENDAR_EDITOR'
        ? scheduleBundle?.sessions ?? []
        : accessScope === 'SCHEDULE_ONLY'
        ? []
        : allData?.sessions ?? [],
    debts: !isFullAccess ? null : allData?.debts ?? null,
    schedule: !isFullAccess ? scheduleBundle?.schedule ?? null : allData?.schedule ?? null,
    monthlyBill: !isFullAccess ? null : allData?.monthlyBill ?? null,
    guestStats: !isFullAccess ? null : allData?.guestStats ?? null,
    simplifiedDrinkingDebts: !isFullAccess
      ? { netBalances: [], transfers: [], totalOutstanding: 0, imbalanceAmount: 0 }
      : simplifiedDrinkingDebts,
    refreshAll,
  };
}
