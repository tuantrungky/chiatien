/**
 * badmintonCost.ts
 * Tính chi phí một buổi cầu lông:
 * - Tiền sân = tổng các dòng sân (số sân * số giờ * giá/giờ), hỗ trợ "Sân thêm giờ"
 * - Tiền cầu = số quả cầu * giá mỗi quả cầu
 * - Tổng buổi = Tiền sân + Tiền cầu + Chi phí khác
 * - Hỗ trợ ghi đè tay từng ô (courtOverride, shuttleOverride, totalOverride)
 */

import type { BadmintonCostDetail, CourtLineItem, ShuttleSource, ShuttleUnit } from '../types';

export function formatShuttleStock(pieces: number, shuttlesPerTube = 12): string {
  const perTube = shuttlesPerTube === 10 ? 10 : 12;
  const qty = Math.round(Number(pieces) || 0);
  if (qty === 0) return '0 cái (Hết cầu)';
  if (qty < 0) return `${qty} cái (Âm kho)`;
  const tubes = Math.floor(qty / perTube);
  const rem = qty % perTube;
  if (tubes > 0 && rem > 0) return `${tubes} ống ${rem} cái (${qty} cái)`;
  if (tubes > 0) return `${tubes} ống (${qty} cái)`;
  return `${rem} cái`;
}

export interface CalculateBadmintonCostInput {
  courtLines: CourtLineItem[];
  shuttleQty: number;
  shuttlePrice: number;
  otherAmount: number;
  courtOverride?: boolean;
  manualCourtAmount?: number;
  shuttleOverride?: boolean;
  manualShuttleAmount?: number;
  totalOverride?: boolean;
  manualTotalAmount?: number;
  shuttleSource?: ShuttleSource;
  shuttleUnit?: ShuttleUnit;
  shuttlesPerTube?: number;
}

export interface BadmintonCostResult {
  courtLines: Array<CourtLineItem & { amount: number }>;
  calculatedCourtAmount: number;
  courtAmount: number;
  calculatedShuttleAmount: number;
  shuttleAmount: number;
  otherAmount: number;
  calculatedTotalAmount: number;
  totalAmount: number;
  detail: BadmintonCostDetail;
}

export function calculateCourtLineAmount(line: CourtLineItem): number {
  const courts = Math.max(0, Number(line.courts) || 0);
  const hours = Math.max(0, Number(line.hours) || 0);
  const price = Math.max(0, Number(line.pricePerHour) || 0);
  return Math.round(courts * hours * price);
}

export function calculateAdhocPerPerson(
  totalAmount: number,
  attendeeCount: number,
  roundingUnit = 1000
): number {
  const total = Math.max(0, Math.round(Number(totalAmount) || 0));
  const count = Math.max(0, Math.round(Number(attendeeCount) || 0));
  const unit = Math.max(1, Math.round(Number(roundingUnit) || 1000));
  if (total === 0 || count === 0) return 0;
  return Math.ceil(total / count / unit) * unit;
}

export function calculateBadmintonCost(input: CalculateBadmintonCostInput): BadmintonCostResult {
  const linesWithAmount = (input.courtLines || []).map((line) => ({
    ...line,
    courts: Math.max(0, Number(line.courts) || 0),
    hours: Math.max(0, Number(line.hours) || 0),
    pricePerHour: Math.max(0, Number(line.pricePerHour) || 0),
    amount: calculateCourtLineAmount(line),
  }));

  const calculatedCourtAmount = linesWithAmount.reduce((sum, l) => sum + l.amount, 0);
  const courtOverride = Boolean(input.courtOverride);
  const courtAmount = courtOverride
    ? Math.max(0, Math.round(Number(input.manualCourtAmount) || 0))
    : calculatedCourtAmount;

  const shuttleQty = Math.max(0, Math.round(Number(input.shuttleQty) || 0));
  const shuttlePrice = Math.max(0, Math.round(Number(input.shuttlePrice) || 0));
  const calculatedShuttleAmount = shuttleQty * shuttlePrice;
  const shuttleOverride = Boolean(input.shuttleOverride);
  const shuttleAmount = shuttleOverride
    ? Math.max(0, Math.round(Number(input.manualShuttleAmount) || 0))
    : calculatedShuttleAmount;

  const otherAmount = Math.max(0, Math.round(Number(input.otherAmount) || 0));
  const calculatedTotalAmount = courtAmount + shuttleAmount + otherAmount;
  const totalOverride = Boolean(input.totalOverride);
  const totalAmount = totalOverride
    ? Math.max(0, Math.round(Number(input.manualTotalAmount) || 0))
    : calculatedTotalAmount;

  return {
    courtLines: linesWithAmount,
    calculatedCourtAmount,
    courtAmount,
    calculatedShuttleAmount,
    shuttleAmount,
    otherAmount,
    calculatedTotalAmount,
    totalAmount,
    detail: {
      courtLines: linesWithAmount,
      shuttlePrice,
      courtOverride,
      shuttleOverride,
      totalOverride,
      ...(input.shuttleSource ? { shuttleSource: input.shuttleSource } : {}),
      ...(input.shuttleUnit ? { shuttleUnit: input.shuttleUnit } : {}),
      ...(input.shuttlesPerTube ? { shuttlesPerTube: input.shuttlesPerTube } : {}),
    },
  };
}
