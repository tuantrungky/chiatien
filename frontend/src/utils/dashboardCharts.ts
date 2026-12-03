import type { PeriodRange, PeriodType, Session } from '../types';

export type ChartGranularity = 'DAY' | 'WEEK' | 'MONTH' | 'QUARTER';

export interface DashboardChartBucket {
  key: string;
  name: string;
  label: string;
  startDate: string;
  endDate: string;
  badminton: number;
  drinking: number;
  total: number;
  badmintonCount: number;
  drinkingCount: number;
  sessionCount: number;
  sessions: Session[];
  isCurrent?: boolean;
}

export interface ChartHighlights {
  totalPeriodSpend: number;
  totalBadminton: number;
  totalDrinking: number;
  totalSessions: number;
  activeBucketsCount: number;
  peakBucket: DashboardChartBucket | null;
  avgPerActiveBucket: number;
}

const WEEKDAY_VN = ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'] as const;

export function parseYmdUtc(ymd: string): { year: number; month: number; day: number } | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(ymd || '').trim());
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  if (!year || month < 1 || month > 12 || day < 1 || day > 31) return null;
  return { year, month, day };
}

export function formatYmdUtc(year: number, month: number, day: number): string {
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

export function getDaysInMonthUtc(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

export function getWeekdayVnShort(ymd: string): string {
  const parsed = parseYmdUtc(ymd);
  if (!parsed) return '';
  const dt = new Date(Date.UTC(parsed.year, parsed.month - 1, parsed.day));
  return WEEKDAY_VN[dt.getUTCDay()] || '';
}

export function formatDdMm(ymd: string): string {
  const parsed = parseYmdUtc(ymd);
  if (!parsed) return ymd;
  return `${String(parsed.day).padStart(2, '0')}/${String(parsed.month).padStart(2, '0')}`;
}

function summarizeSessions(sessions: Session[]) {
  let badminton = 0;
  let drinking = 0;
  let badmintonCount = 0;
  let drinkingCount = 0;
  for (const s of sessions) {
    const amount = Math.round(Number(s.total_amount) || 0);
    if (s.type === 'BADMINTON') {
      badminton += amount;
      badmintonCount += 1;
    } else if (s.type === 'DRINKING') {
      drinking += amount;
      drinkingCount += 1;
    }
  }
  return {
    badminton,
    drinking,
    total: badminton + drinking,
    badmintonCount,
    drinkingCount,
    sessionCount: sessions.length,
  };
}

function groupSessionsByDate(sessions: Session[]): Map<string, Session[]> {
  const map = new Map<string, Session[]>();
  for (const s of sessions) {
    const date = String(s.date || '').slice(0, 10);
    if (!date) continue;
    const arr = map.get(date) || [];
    arr.push(s);
    map.set(date, arr);
  }
  return map;
}

/**
 * Chuỗi theo TỪNG NGÀY trong tháng (01 -> cuối tháng), hoặc lọc chỉ ngày có buổi.
 */
export function buildMonthDailySeries(
  sessions: Session[],
  monthStr: string,
  options?: { onlyActiveDays?: boolean; todayStr?: string }
): DashboardChartBucket[] {
  const match = /^(\d{4})-(\d{2})$/.exec(String(monthStr || '').trim());
  if (!match) return [];
  const year = Number(match[1]);
  const month = Number(match[2]);
  if (!year || month < 1 || month > 12) return [];

  const daysInMonth = getDaysInMonthUtc(year, month);
  const byDate = groupSessionsByDate(sessions);
  const buckets: DashboardChartBucket[] = [];

  for (let d = 1; d <= daysInMonth; d++) {
    const ymd = formatYmdUtc(year, month, d);
    const daySessions = byDate.get(ymd) || [];
    if (options?.onlyActiveDays && daySessions.length === 0) continue;

    const stats = summarizeSessions(daySessions);
    const weekday = getWeekdayVnShort(ymd);
    buckets.push({
      key: ymd,
      name: String(d).padStart(2, '0'),
      label: `${formatDdMm(ymd)} (${weekday})`,
      startDate: ymd,
      endDate: ymd,
      ...stats,
      sessions: daySessions,
      isCurrent: Boolean(options?.todayStr && options.todayStr === ymd),
    });
  }

  return buckets;
}

/**
 * Chuỗi theo TỪNG TUẦN lịch (Thứ 2 – Chủ nhật) cắt gọn trong tháng.
 */
export function buildMonthWeeklySeries(
  sessions: Session[],
  monthStr: string,
  options?: { todayStr?: string }
): DashboardChartBucket[] {
  const match = /^(\d{4})-(\d{2})$/.exec(String(monthStr || '').trim());
  if (!match) return [];
  const year = Number(match[1]);
  const month = Number(match[2]);
  if (!year || month < 1 || month > 12) return [];

  const daysInMonth = getDaysInMonthUtc(year, month);
  const byDate = groupSessionsByDate(sessions);
  const buckets: DashboardChartBucket[] = [];

  let cursorDay = 1;
  let weekIdx = 1;
  while (cursorDay <= daysInMonth) {
    const dt = new Date(Date.UTC(year, month - 1, cursorDay));
    // Mon = 0 .. Sun = 6
    const monOffset = (dt.getUTCDay() + 6) % 7;
    const endDay = Math.min(daysInMonth, cursorDay + (6 - monOffset));

    const startDate = formatYmdUtc(year, month, cursorDay);
    const endDate = formatYmdUtc(year, month, endDay);
    const weekSessions: Session[] = [];
    for (let d = cursorDay; d <= endDay; d++) {
      const dayList = byDate.get(formatYmdUtc(year, month, d));
      if (dayList) weekSessions.push(...dayList);
    }

    const stats = summarizeSessions(weekSessions);
    const isCurrent = Boolean(
      options?.todayStr && options.todayStr >= startDate && options.todayStr <= endDate
    );

    buckets.push({
      key: `${monthStr}-W${weekIdx}`,
      name: `T${weekIdx}`,
      label: `Tuần ${weekIdx} (${formatDdMm(startDate)}–${formatDdMm(endDate)})`,
      startDate,
      endDate,
      ...stats,
      sessions: weekSessions,
      isCurrent,
    });

    cursorDay = endDay + 1;
    weekIdx += 1;
  }

  return buckets;
}

/**
 * Chuỗi theo ngày trong một tuần [startDate, endDate] (Thứ 2 -> Chủ nhật).
 */
export function buildDateRangeDailySeries(
  sessions: Session[],
  startDate: string,
  endDate: string,
  options?: { onlyActiveDays?: boolean; todayStr?: string }
): DashboardChartBucket[] {
  const start = parseYmdUtc(startDate);
  const end = parseYmdUtc(endDate);
  if (!start || !end) return [];

  const byDate = groupSessionsByDate(sessions);
  const buckets: DashboardChartBucket[] = [];

  let cur = Date.UTC(start.year, start.month - 1, start.day);
  const endMs = Date.UTC(end.year, end.month - 1, end.day);

  while (cur <= endMs && buckets.length < 400) {
    const dt = new Date(cur);
    const ymd = formatYmdUtc(dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate());
    const daySessions = byDate.get(ymd) || [];
    if (!options?.onlyActiveDays || daySessions.length > 0) {
      const stats = summarizeSessions(daySessions);
      const wd = getWeekdayVnShort(ymd);
      buckets.push({
        key: ymd,
        name: `${wd} ${String(dt.getUTCDate()).padStart(2, '0')}`,
        label: `${wd} ${formatDdMm(ymd)}`,
        startDate: ymd,
        endDate: ymd,
        ...stats,
        sessions: daySessions,
        isCurrent: Boolean(options?.todayStr && options.todayStr === ymd),
      });
    }
    cur += 86_400_000;
  }

  return buckets;
}

/**
 * Chuỗi theo tuần lịch (Thứ 2 -> Chủ nhật) cho khoảng [startDate, endDate] bất kỳ (dùng cho Quý).
 */
export function buildDateRangeWeeklySeries(
  sessions: Session[],
  startDate: string,
  endDate: string,
  options?: { todayStr?: string }
): DashboardChartBucket[] {
  const start = parseYmdUtc(startDate);
  const end = parseYmdUtc(endDate);
  if (!start || !end) return [];

  const byDate = groupSessionsByDate(sessions);
  const buckets: DashboardChartBucket[] = [];

  let curMs = Date.UTC(start.year, start.month - 1, start.day);
  const endMs = Date.UTC(end.year, end.month - 1, end.day);
  let weekIdx = 1;

  while (curMs <= endMs && weekIdx <= 60) {
    const startDt = new Date(curMs);
    const monOffset = (startDt.getUTCDay() + 6) % 7;
    const weekEndMs = Math.min(endMs, curMs + (6 - monOffset) * 86_400_000);

    const sDate = formatYmdUtc(
      startDt.getUTCFullYear(),
      startDt.getUTCMonth() + 1,
      startDt.getUTCDate()
    );
    const endDt = new Date(weekEndMs);
    const eDate = formatYmdUtc(
      endDt.getUTCFullYear(),
      endDt.getUTCMonth() + 1,
      endDt.getUTCDate()
    );

    const weekSessions: Session[] = [];
    for (let dMs = curMs; dMs <= weekEndMs; dMs += 86_400_000) {
      const d = new Date(dMs);
      const ymd = formatYmdUtc(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate());
      const dayList = byDate.get(ymd);
      if (dayList) weekSessions.push(...dayList);
    }

    const stats = summarizeSessions(weekSessions);
    buckets.push({
      key: `${sDate}_${eDate}`,
      name: `T${weekIdx}`,
      label: `Tuần ${weekIdx} (${formatDdMm(sDate)}–${formatDdMm(eDate)})`,
      startDate: sDate,
      endDate: eDate,
      ...stats,
      sessions: weekSessions,
      isCurrent: Boolean(
        options?.todayStr && options.todayStr >= sDate && options.todayStr <= eDate
      ),
    });

    curMs = weekEndMs + 86_400_000;
    weekIdx += 1;
  }

  return buckets;
}

/**
 * Chuỗi theo từng tháng trong khoảng [startDate, endDate] (dùng cho Quý / Năm).
 */
export function buildDateRangeMonthlySeries(
  sessions: Session[],
  startDate: string,
  endDate: string,
  options?: { todayStr?: string }
): DashboardChartBucket[] {
  const start = parseYmdUtc(startDate);
  const end = parseYmdUtc(endDate);
  if (!start || !end) return [];

  const buckets: DashboardChartBucket[] = [];
  let y = start.year;
  let m = start.month;
  const endYm = `${String(end.year).padStart(4, '0')}-${String(end.month).padStart(2, '0')}`;

  while (`${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}` <= endYm) {
    const ym = `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}`;
    const mStart = `${ym}-01`;
    const mEnd = formatYmdUtc(y, m, getDaysInMonthUtc(y, m));
    const monthSessions = sessions.filter((s) => String(s.date || '').slice(0, 7) === ym);
    const stats = summarizeSessions(monthSessions);
    buckets.push({
      key: ym,
      name: `T${String(m).padStart(2, '0')}`,
      label: `Tháng ${String(m).padStart(2, '0')}/${y}`,
      startDate: mStart,
      endDate: mEnd,
      ...stats,
      sessions: monthSessions,
      isCurrent: Boolean(options?.todayStr && options.todayStr.slice(0, 7) === ym),
    });

    m += 1;
    if (m > 12) {
      m = 1;
      y += 1;
    }
    if (buckets.length >= 60) break;
  }

  return buckets;
}

/**
 * Chuỗi theo 4 Quý trong năm.
 */
export function buildYearQuarterlySeries(
  sessions: Session[],
  year: number,
  options?: { todayStr?: string }
): DashboardChartBucket[] {
  const buckets: DashboardChartBucket[] = [];
  for (let q = 1; q <= 4; q++) {
    const startMonth = (q - 1) * 3 + 1;
    const endMonth = q * 3;
    const startDate = formatYmdUtc(year, startMonth, 1);
    const endDate = formatYmdUtc(year, endMonth, getDaysInMonthUtc(year, endMonth));
    const qSessions = sessions.filter((s) => s.date >= startDate && s.date <= endDate);
    const stats = summarizeSessions(qSessions);
    buckets.push({
      key: `${year}-Q${q}`,
      name: `Q${q}`,
      label: `Quý ${q}/${year} (${formatDdMm(startDate)}–${formatDdMm(endDate)})`,
      startDate,
      endDate,
      ...stats,
      sessions: qSessions,
      isCurrent: Boolean(
        options?.todayStr && options.todayStr >= startDate && options.todayStr <= endDate
      ),
    });
  }
  return buckets;
}

export function getDefaultGranularityForPeriod(periodType: PeriodType): ChartGranularity {
  switch (periodType) {
    case 'WEEK':
      return 'DAY';
    case 'MONTH':
      return 'DAY';
    case 'QUARTER':
      return 'WEEK';
    case 'YEAR':
      return 'MONTH';
    case 'ALL':
    default:
      return 'MONTH';
  }
}

export function buildPeriodChartSeries(params: {
  sessions: Session[];
  periodRange: PeriodRange;
  granularity: ChartGranularity;
  onlyActiveDays?: boolean;
  todayStr?: string;
}): DashboardChartBucket[] {
  const { sessions, periodRange, granularity, onlyActiveDays, todayStr } = params;
  const { type, startDate, endDate } = periodRange;

  if (type === 'MONTH' && startDate) {
    const monthStr = startDate.slice(0, 7);
    if (granularity === 'WEEK') {
      return buildMonthWeeklySeries(sessions, monthStr, { todayStr });
    }
    return buildMonthDailySeries(sessions, monthStr, { onlyActiveDays, todayStr });
  }

  if (type === 'WEEK' && startDate && endDate) {
    return buildDateRangeDailySeries(sessions, startDate, endDate, {
      onlyActiveDays,
      todayStr,
    });
  }

  if (type === 'QUARTER' && startDate && endDate) {
    if (granularity === 'WEEK') {
      return buildDateRangeWeeklySeries(sessions, startDate, endDate, { todayStr });
    }
    return buildDateRangeMonthlySeries(sessions, startDate, endDate, { todayStr });
  }

  if (type === 'YEAR' && startDate && endDate) {
    const year = Number(startDate.slice(0, 4));
    if (granularity === 'QUARTER' && year) {
      return buildYearQuarterlySeries(sessions, year, { todayStr });
    }
    return buildDateRangeMonthlySeries(sessions, startDate, endDate, { todayStr });
  }

  // Fallback for ALL: group by month
  const months = Array.from(
    new Set(sessions.map((s) => String(s.date || '').slice(0, 7)).filter((m) => /^\d{4}-\d{2}$/.test(m)))
  ).sort((a, b) => a.localeCompare(b));

  return months.map((ym) => {
    const parsed = /^(\d{4})-(\d{2})$/.exec(ym)!;
    const year = Number(parsed[1]);
    const month = Number(parsed[2]);
    const mSessions = sessions.filter((s) => String(s.date || '').slice(0, 7) === ym);
    const stats = summarizeSessions(mSessions);
    return {
      key: ym,
      name: `${String(month).padStart(2, '0')}/${String(year).slice(2)}`,
      label: `Tháng ${String(month).padStart(2, '0')}/${year}`,
      startDate: `${ym}-01`,
      endDate: formatYmdUtc(year, month, getDaysInMonthUtc(year, month)),
      ...stats,
      sessions: mSessions,
      isCurrent: Boolean(todayStr && todayStr.slice(0, 7) === ym),
    };
  });
}

export function computeChartHighlights(buckets: DashboardChartBucket[]): ChartHighlights {
  let totalBadminton = 0;
  let totalDrinking = 0;
  let totalSessions = 0;
  let activeBucketsCount = 0;
  let peakBucket: DashboardChartBucket | null = null;

  for (const b of buckets) {
    totalBadminton += b.badminton;
    totalDrinking += b.drinking;
    totalSessions += b.sessionCount;
    if (b.sessionCount > 0 || b.total > 0) {
      activeBucketsCount += 1;
    }
    if (!peakBucket || b.total > peakBucket.total) {
      if (b.total > 0) peakBucket = b;
    }
  }

  const totalPeriodSpend = totalBadminton + totalDrinking;
  const avgPerActiveBucket =
    activeBucketsCount > 0 ? Math.round(totalPeriodSpend / activeBucketsCount) : 0;

  return {
    totalPeriodSpend,
    totalBadminton,
    totalDrinking,
    totalSessions,
    activeBucketsCount,
    peakBucket,
    avgPerActiveBucket,
  };
}
