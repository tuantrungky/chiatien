import { describe, expect, it } from 'vitest';
import type { Session } from '../types';
import {
  buildMonthDailySeries,
  buildMonthWeeklySeries,
  buildPeriodChartSeries,
  computeChartHighlights,
  getDefaultGranularityForPeriod,
} from './dashboardCharts';
import { getPeriodRange } from './dateFilters';

function makeSession(
  id: string,
  date: string,
  type: 'BADMINTON' | 'DRINKING',
  totalAmount: number
): Session {
  return {
    session_id: id,
    date,
    type,
    title: `${type} ${date}`,
    total_amount: totalAmount,
    guest_fee: 0,
    payer_id: 'MEM_001',
    per_person_amount: totalAmount,
    attendee_count: 4,
    receipt_drive_id: '',
    receipt_url: '',
    receipt_summary: '',
    note: '',
    court_amount: type === 'BADMINTON' ? totalAmount : 0,
    shuttle_qty: 0,
    shuttle_amount: 0,
    other_amount: 0,
    cost_detail: '',
    venue_type: type === 'DRINKING' ? 'RESTAURANT' : '',
    plan_id: '',
    created_by: 'admin@test.com',
    created_at: `${date}T20:00:00+07:00`,
    updated_at: `${date}T20:00:00+07:00`,
  };
}

describe('dashboardCharts', () => {
  const aprilSessions: Session[] = [
    makeSession('S1', '2026-04-01', 'BADMINTON', 400000),
    makeSession('S2', '2026-04-01', 'DRINKING', 600000),
    makeSession('S3', '2026-04-06', 'BADMINTON', 350000),
    makeSession('S4', '2026-04-29', 'DRINKING', 900000),
  ];

  it('buildMonthDailySeries sinh đủ 30 ngày trong tháng 04/2026 và lọc được ngày có buổi', () => {
    const full = buildMonthDailySeries(aprilSessions, '2026-04', { todayStr: '2026-04-06' });
    expect(full).toHaveLength(30);
    expect(full[0].name).toBe('01');
    expect(full[0].badminton).toBe(400000);
    expect(full[0].drinking).toBe(600000);
    expect(full[0].total).toBe(1000000);
    expect(full[0].sessionCount).toBe(2);
    expect(full[1].total).toBe(0);
    expect(full[5].isCurrent).toBe(true); // 2026-04-06
    expect(full[29].name).toBe('30');

    const activeOnly = buildMonthDailySeries(aprilSessions, '2026-04', {
      onlyActiveDays: true,
    });
    expect(activeOnly).toHaveLength(3);
    expect(activeOnly.map((b) => b.key)).toEqual(['2026-04-01', '2026-04-06', '2026-04-29']);
  });

  it('buildMonthWeeklySeries chia đúng tuần lịch Thứ 2 - Chủ nhật cắt gọn trong tháng', () => {
    // 2026-04-01 là Thứ 4 -> T1: 01/04-05/04 (T4..CN), T2: 06-12, T3: 13-19, T4: 20-26, T5: 27-30
    const weeks = buildMonthWeeklySeries(aprilSessions, '2026-04');
    expect(weeks).toHaveLength(5);
    expect(weeks[0].startDate).toBe('2026-04-01');
    expect(weeks[0].endDate).toBe('2026-04-05');
    expect(weeks[0].total).toBe(1000000);

    expect(weeks[1].startDate).toBe('2026-04-06');
    expect(weeks[1].endDate).toBe('2026-04-12');
    expect(weeks[1].badminton).toBe(350000);

    expect(weeks[4].startDate).toBe('2026-04-27');
    expect(weeks[4].endDate).toBe('2026-04-30');
    expect(weeks[4].drinking).toBe(900000);
  });

  it('buildPeriodChartSeries & computeChartHighlights hỗ trợ WEEK / QUARTER / YEAR', () => {
    expect(getDefaultGranularityForPeriod('MONTH')).toBe('DAY');
    expect(getDefaultGranularityForPeriod('QUARTER')).toBe('WEEK');

    const quarterRange = getPeriodRange('QUARTER', '2026-04-15');
    const qMonths = buildPeriodChartSeries({
      sessions: aprilSessions,
      periodRange: quarterRange,
      granularity: 'MONTH',
    });
    expect(qMonths).toHaveLength(3);
    expect(qMonths.map((b) => b.name)).toEqual(['T04', 'T05', 'T06']);
    expect(qMonths[0].total).toBe(2250000);

    const yearRange = getPeriodRange('YEAR', '2026-04-15');
    const yQuarters = buildPeriodChartSeries({
      sessions: aprilSessions,
      periodRange: yearRange,
      granularity: 'QUARTER',
    });
    expect(yQuarters).toHaveLength(4);
    expect(yQuarters[1].total).toBe(2250000);

    const highlights = computeChartHighlights(qMonths);
    expect(highlights.totalPeriodSpend).toBe(2250000);
    expect(highlights.totalSessions).toBe(4);
    expect(highlights.activeBucketsCount).toBe(1);
    expect(highlights.peakBucket?.name).toBe('T04');
    expect(highlights.avgPerActiveBucket).toBe(2250000);
  });
});
