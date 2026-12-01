/**
 * monthlyBill.ts
 * Công thức hóa đơn tháng cầu lông:
 * - Tổng tiền chủ sân = Tiền sân + (SL ống cầu * Giá/ống) + Tiền thêm giờ tháng trước (hoặc sửa tay)
 * - Góp ống cầu:
 *   + Góp đầu tháng (START_OF_MONTH): cộng dồn vào tiền sân chia đều rồi trừ lại cho người góp.
 *   + Góp tháng trước (PREV_MONTH): KHÔNG cộng dồn vào tiền sân, trừ thẳng vào tiền đóng tháng này của người góp.
 * - Công thức chia:
 *   grossToDistribute = max(0, venueTotal + startOfMonthCreditsTotal - carryIn)
 *   perMember = ceil(grossToDistribute / memberCount / roundingUnit) * roundingUnit
 *   netDue[member] = max(0, perMember - credit[member])
 * - Dư ra tháng sau = dư vào + đã chia (sum netDue) + phí vãng lai đã thu - chi thực tế - hoàn riêng
 */

import type { ShuttleContributionItem, ShuttleContributionTiming } from '../types';

export interface MonthlyBillCalculationInput {
  estimate: number;
  carryIn: number;
  memberCount: number;
  roundingUnit?: number;
  actualCost?: number;
  guestIncome?: number;
}

export interface MonthlyBillCalculationResult {
  estimate: number;
  carryIn: number;
  toCollect: number;
  memberCount: number;
  perMember: number;
  billedTotal: number;
  actualCost: number;
  guestIncome: number;
  carryOut: number;
}

export interface DetailedMonthlyBillInput {
  courtFee: number;
  shuttleTubeQty: number;
  shuttleTubePrice: number;
  shuttleAmountOverride?: boolean;
  manualShuttleAmount?: number;
  prevOvertimeFee: number;
  venueTotalOverride?: boolean;
  manualVenueTotal?: number;
  carryIn: number;
  memberIds: string[];
  newMemberIds?: string[];
  appliedCredits?: ShuttleContributionItem[];
  roundingUnit?: number;
  actualCost?: number;
  guestIncome?: number;
}

export interface DetailedMemberDueLine {
  memberId: string;
  isNewMember: boolean;
  baseAmount: number;
  creditAmount: number;
  netAmount: number;
  remainingCredit: number;
  creditNote: string;
}

export interface DetailedMonthlyBillResult {
  courtFee: number;
  shuttleTubeQty: number;
  shuttleTubePrice: number;
  calculatedShuttleAmount: number;
  shuttleTubeAmount: number;
  prevOvertimeFee: number;
  calculatedVenueTotal: number;
  venueTotal: number;
  carryIn: number;
  appliedCreditsTotal: number;
  startOfMonthCreditsTotal: number;
  prevMonthCreditsTotal: number;
  toCollect: number;
  grossToDistribute: number;
  memberCount: number;
  newMemberCount: number;
  oldMemberCount: number;
  perNewMember: number;
  perOldMember: number;
  perMember: number;
  billedTotal: number;
  memberDues: DetailedMemberDueLine[];
  carryOverCredits: ShuttleContributionItem[];
  refundCredits: ShuttleContributionItem[];
  refundCreditsTotal: number;
  actualCost: number;
  guestIncome: number;
  carryOut: number;
}

export function calculateMonthlyBill(input: MonthlyBillCalculationInput): MonthlyBillCalculationResult {
  const estimate = Math.max(0, Math.round(Number(input.estimate) || 0));
  const carryIn = Math.round(Number(input.carryIn) || 0);
  const memberCount = Math.max(0, Math.round(Number(input.memberCount) || 0));
  const unit = Math.max(1, Math.round(Number(input.roundingUnit) || 1000));
  const actualCost = Math.max(0, Math.round(Number(input.actualCost) || 0));
  const guestIncome = Math.max(0, Math.round(Number(input.guestIncome) || 0));

  const toCollect = Math.max(0, estimate - carryIn);
  const perMember =
    memberCount > 0 && toCollect > 0
      ? Math.ceil(toCollect / memberCount / unit) * unit
      : 0;
  const billedTotal = perMember * memberCount;
  const carryOut = carryIn + billedTotal + guestIncome - actualCost;

  return {
    estimate,
    carryIn,
    toCollect,
    memberCount,
    perMember,
    billedTotal,
    actualCost,
    guestIncome,
    carryOut,
  };
}

export function calculateDetailedMonthlyBill(
  input: DetailedMonthlyBillInput
): DetailedMonthlyBillResult {
  const courtFee = Math.max(0, Math.round(Number(input.courtFee) || 0));
  const shuttleTubeQty = Math.max(0, Number(input.shuttleTubeQty) || 0);
  const shuttleTubePrice = Math.max(0, Math.round(Number(input.shuttleTubePrice) || 0));
  const calculatedShuttleAmount = Math.round(shuttleTubeQty * shuttleTubePrice);
  const shuttleTubeAmount = input.shuttleAmountOverride
    ? Math.max(0, Math.round(Number(input.manualShuttleAmount) || 0))
    : calculatedShuttleAmount;

  const prevOvertimeFee = Math.max(0, Math.round(Number(input.prevOvertimeFee) || 0));
  const calculatedVenueTotal = courtFee + shuttleTubeAmount + prevOvertimeFee;
  const venueTotal = input.venueTotalOverride
    ? Math.max(0, Math.round(Number(input.manualVenueTotal) || 0))
    : calculatedVenueTotal;

  const carryIn = Math.round(Number(input.carryIn) || 0);
  const unit = Math.max(1, Math.round(Number(input.roundingUnit) || 1000));
  const memberIds = Array.from(new Set((input.memberIds || []).filter(Boolean)));
  const memberCount = memberIds.length;
  const memberIdSet = new Set(memberIds);

  const creditByMember = new Map<string, number>();
  const creditNotesByMember = new Map<string, string[]>();
  const refundByMember = new Map<string, { name: string; amount: number; notes: string[] }>();
  let appliedCreditsTotal = 0;
  let startOfMonthCreditsTotal = 0;
  let prevMonthCreditsTotal = 0;

  for (const cr of input.appliedCredits || []) {
    const amt = Math.max(0, Math.round(Number(cr.amount) || 0));
    if (!cr.member_id || amt <= 0) continue;
    const timing: ShuttleContributionTiming =
      cr.contribution_timing === 'PREV_MONTH' ? 'PREV_MONTH' : 'START_OF_MONTH';
    appliedCreditsTotal += amt;
    if (timing === 'PREV_MONTH') {
      prevMonthCreditsTotal += amt;
    } else {
      startOfMonthCreditsTotal += amt;
    }
    creditByMember.set(cr.member_id, (creditByMember.get(cr.member_id) || 0) + amt);
    const timingLabel = timing === 'PREV_MONTH' ? 'góp tháng trước' : 'góp đầu tháng';
    const label = `${cr.tube_qty > 0 ? `${cr.tube_qty} ống` : 'góp cầu'} - ${timingLabel} (${amt.toLocaleString('vi-VN')}đ)`;
    const existing = creditNotesByMember.get(cr.member_id) || [];
    existing.push(cr.note ? `${cr.note} - ${label}` : label);
    creditNotesByMember.set(cr.member_id, existing);

    if (!memberIdSet.has(cr.member_id)) {
      const prevRefund = refundByMember.get(cr.member_id) || {
        name: cr.member_name || cr.member_id,
        amount: 0,
        notes: [],
      };
      prevRefund.amount += amt;
      prevRefund.notes.push(cr.note ? `${cr.note} - ${label}` : label);
      refundByMember.set(cr.member_id, prevRefund);
    }
  }

  const refundCredits: ShuttleContributionItem[] = Array.from(refundByMember.entries()).map(
    ([memberId, info]) => ({
      id: `REFUND_${memberId}`,
      member_id: memberId,
      member_name: info.name,
      tube_qty: 0,
      unit_price: 0,
      amount: info.amount,
      note: `Thủ quỹ hoàn riêng (không đánh MAIN): ${info.notes.join(', ')}`,
    })
  );
  const refundCreditsTotal = refundCredits.reduce((s, r) => s + r.amount, 0);

  const toCollect = Math.max(0, venueTotal - carryIn);
  const grossToDistribute = Math.max(0, venueTotal + startOfMonthCreditsTotal - carryIn);
  const newMemberIdSet = new Set((input.newMemberIds || []).filter((id) => memberIdSet.has(id)));
  const newMemberCount = newMemberIdSet.size;
  const oldMemberCount = memberCount - newMemberCount;
  const baseMonthCost = Math.max(0, venueTotal - prevOvertimeFee + startOfMonthCreditsTotal);

  let perNewMember = 0;
  let perOldMember = 0;
  let perMember = 0;

  if (newMemberCount > 0 && oldMemberCount > 0) {
    perNewMember =
      baseMonthCost > 0 ? Math.ceil(baseMonthCost / memberCount / unit) * unit : 0;
    const oldPool = Math.max(
      0,
      baseMonthCost - perNewMember * newMemberCount + prevOvertimeFee - carryIn
    );
    perOldMember = oldPool > 0 ? Math.ceil(oldPool / oldMemberCount / unit) * unit : 0;
    perMember = perOldMember;
  } else if (newMemberCount === memberCount && memberCount > 0) {
    perNewMember =
      grossToDistribute > 0 ? Math.ceil(grossToDistribute / memberCount / unit) * unit : 0;
    perOldMember = 0;
    perMember = perNewMember;
  } else {
    perNewMember = 0;
    perOldMember =
      memberCount > 0 && grossToDistribute > 0
        ? Math.ceil(grossToDistribute / memberCount / unit) * unit
        : 0;
    perMember = perOldMember;
  }

  let billedTotal = 0;
  const carryOverCredits: ShuttleContributionItem[] = [];
  const memberDues: DetailedMemberDueLine[] = memberIds.map((memberId) => {
    const isNewMember = newMemberIdSet.has(memberId);
    const baseAmount = isNewMember ? perNewMember : perOldMember;
    const creditAmount = creditByMember.get(memberId) || 0;
    const netAmount = Math.max(0, baseAmount - creditAmount);
    const remainingCredit = creditAmount > baseAmount ? creditAmount - baseAmount : 0;
    billedTotal += netAmount;
    let creditNote = '';
    if (creditAmount > 0) {
      creditNote = `Trừ góp cầu: ${(creditNotesByMember.get(memberId) || []).join(', ')}`;
      if (remainingCredit > 0) {
        creditNote += ` (Còn dư ${remainingCredit.toLocaleString('vi-VN')}đ chuyển T.sau)`;
        carryOverCredits.push({
          id: `CARRY_${memberId}`,
          member_id: memberId,
          tube_qty: 0,
          unit_price: 0,
          amount: remainingCredit,
          contribution_timing: 'PREV_MONTH',
          note: 'Dư góp cầu tháng trước chuyển sang',
        });
      }
    }
    return {
      memberId,
      isNewMember,
      baseAmount,
      creditAmount,
      netAmount,
      remainingCredit,
      creditNote,
    };
  });

  const actualCost = Math.max(0, Math.round(Number(input.actualCost) || 0));
  const guestIncome = Math.max(0, Math.round(Number(input.guestIncome) || 0));
  const carryOut = carryIn + billedTotal + guestIncome - actualCost - refundCreditsTotal;

  return {
    courtFee,
    shuttleTubeQty,
    shuttleTubePrice,
    calculatedShuttleAmount,
    shuttleTubeAmount,
    prevOvertimeFee,
    calculatedVenueTotal,
    venueTotal,
    carryIn,
    appliedCreditsTotal,
    startOfMonthCreditsTotal,
    prevMonthCreditsTotal,
    toCollect,
    grossToDistribute,
    memberCount,
    newMemberCount,
    oldMemberCount,
    perNewMember,
    perOldMember,
    perMember,
    billedTotal,
    memberDues,
    carryOverCredits,
    refundCredits,
    refundCreditsTotal,
    actualCost,
    guestIncome,
    carryOut,
  };
}
