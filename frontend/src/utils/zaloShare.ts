/**
 * zaloShare.ts
 * Tạo mẫu tin nhắn ngắn gọn, rõ ràng để Thủ quỹ / thành viên copy gửi nhóm Zalo.
 */

import type {
  BadmintonMonthlyDueItem,
  Member,
  MonthlyBill,
  SeparatedDebtsData,
  SimplifiedDebtResult,
} from '../types';
import type { CombinedReconciliationResult } from './combinedReconciliation';
import { formatShortDateVN } from './dateFilters';
import { getOverdueInfo } from './overdue';
import { formatVND } from './vietqr';

export function buildMonthlyBillZaloMessage(params: {
  clubName: string;
  month: string;
  bill: MonthlyBill;
  dues: BadmintonMonthlyDueItem[];
  treasurer?: Member;
  appUrl?: string;
}): string {
  const { clubName, month, bill, dues, treasurer, appUrl } = params;
  const [y, m] = month.split('-');
  const lines: string[] = [];

  lines.push(`🏸 [${clubName}] BÁO THU TIỀN CẦU THÁNG ${m}/${y}`);
  if ((bill.court_fee ?? 0) > 0 || (bill.shuttle_tube_amount ?? 0) > 0 || (bill.prev_overtime_fee ?? 0) > 0) {
    const parts: string[] = [`Sân ${formatVND(bill.court_fee ?? 0)}`];
    if ((bill.shuttle_tube_amount ?? 0) > 0) {
      parts.push(`${bill.shuttle_tube_qty || 0} ống cầu ${formatVND(bill.shuttle_tube_amount ?? 0)}`);
    }
    if ((bill.prev_overtime_fee ?? 0) > 0) {
      parts.push(`Thêm giờ ${formatVND(bill.prev_overtime_fee ?? 0)}`);
    }
    lines.push(`• Hóa đơn chủ sân: ${formatVND(bill.estimate)} (${parts.join(' + ')})`);
  } else {
    lines.push(`• Tổng hóa đơn tháng: ${formatVND(bill.estimate)}`);
  }

  if (bill.carry_in !== 0) {
    lines.push(
      `• Dư/thiếu T.trước: ${bill.carry_in >= 0 ? '+' : ''}${formatVND(bill.carry_in)}`
    );
  }
  let newMemberIdSet = new Set<string>();
  let perNewMember = 0;
  let perOldMember = 0;
  if (bill.bill_detail) {
    try {
      const detail = JSON.parse(bill.bill_detail) as {
        refundCredits?: Array<{ member_name?: string; member_id: string; amount: number }>;
        newMemberIds?: string[];
        perNewMember?: number;
        perOldMember?: number;
      };
      if (Array.isArray(detail.newMemberIds)) {
        newMemberIdSet = new Set(detail.newMemberIds);
      }
      perNewMember = Number(detail.perNewMember) || 0;
      perOldMember = Number(detail.perOldMember) || 0;
      if (Array.isArray(detail.refundCredits) && detail.refundCredits.length > 0) {
        const listStr = detail.refundCredits
          .map((r) => `${r.member_name || r.member_id} (${formatVND(r.amount)})`)
          .join(', ');
        lines.push(`• Hoàn tiền góp cầu (không đánh chính): ${listStr}`);
      }
    } catch {
      // ignore invalid JSON
    }
  }
  if (newMemberIdSet.size > 0 && perNewMember > 0 && perOldMember > 0) {
    lines.push(`• Phần gốc thành viên cũ: ${formatVND(perOldMember)}`);
    lines.push(`• Phần gốc thành viên mới: ${formatVND(perNewMember)}`);
  } else {
    lines.push(`• Phần gốc mỗi người: ${formatVND(bill.per_member)}`);
  }

  const unpaid = dues.filter((d) => !d.is_paid && d.amount > 0);
  if (unpaid.length === 0) {
    lines.push('✅ Mọi thành viên chính đã đóng đủ!');
  } else {
    lines.push('');
    lines.push(`📋 Danh sách chưa đóng (${unpaid.length} người):`);
    unpaid.forEach((d, idx) => {
      const hasCredit = (d.credit_amount ?? 0) > 0;
      const newTag = d.is_new_member || newMemberIdSet.has(d.member_id) ? ' [Mới]' : '';
      const creditNote = hasCredit ? ` (đã trừ ${formatVND(d.credit_amount ?? 0)} góp cầu)` : '';
      lines.push(`${idx + 1}. ${d.member_name}${newTag}: ${formatVND(d.amount)}${creditNote}`);
    });
  }

  if (treasurer && treasurer.account_no) {
    lines.push('');
    lines.push(
      `💳 Chuyển về Thủ quỹ ${treasurer.name}: ${treasurer.bank_name} - ${treasurer.account_no} (${treasurer.account_name || treasurer.name})`
    );
  }
  if (appUrl) {
    lines.push(`🔗 Xem & quét VietQR: ${appUrl}`);
  }
  return lines.join('\n');
}

export function buildDebtsZaloMessage(params: {
  clubName: string;
  debts: SeparatedDebtsData | null;
  simplifiedDrinkingDebts: SimplifiedDebtResult;
  treasurer?: Member;
  appUrl?: string;
  todayStr?: string;
}): string {
  const { clubName, debts, simplifiedDrinkingDebts, treasurer, appUrl, todayStr } = params;
  const lines: string[] = [];
  lines.push(`📢 [${clubName}] TỔNG HỢP CÔNG NỢ CẦN CHUYỂN`);

  const monthlyDues = debts?.badminton.monthlyDues || [];
  const adhocDues = debts?.badminton.adhocDues || [];
  const guestDues = debts?.badminton.guestDues || [];

  if (monthlyDues.length > 0 || adhocDues.length > 0 || guestDues.length > 0) {
    lines.push('');
    lines.push('🏸 TIỀN CẦU LÔNG:');
    for (const d of monthlyDues) {
      const ov = getOverdueInfo(d.issued_at || `${d.month}-01`, todayStr);
      const ovTag = ov.severity !== 'NONE' ? ` ${ov.emoji} [${ov.label}]` : '';
      lines.push(
        `- ${d.member_name} -> ${treasurer?.name || 'Thủ quỹ'}: ${formatVND(d.amount)} (Cầu T${d.month.slice(5, 7)})${ovTag}`
      );
    }
    for (const a of adhocDues) {
      const ov = getOverdueInfo(a.session_date, todayStr);
      const ovTag = ov.severity !== 'NONE' ? ` ${ov.emoji} [${ov.label}]` : '';
      lines.push(
        `- ${a.member_name} -> ${a.creditor_name}: ${formatVND(a.amount)} (Phát sinh ${formatShortDateVN(a.session_date)})${ovTag}`
      );
    }
    for (const g of guestDues) {
      const ov = getOverdueInfo(g.session_date, todayStr);
      const ovTag = ov.severity !== 'NONE' ? ` ${ov.emoji} [${ov.label}]` : '';
      lines.push(
        `- ${g.member_name} (VL) -> ${treasurer?.name || 'Thủ quỹ'}: ${formatVND(g.amount)} (${formatShortDateVN(g.session_date)})${ovTag}`
      );
    }
  }

  if (simplifiedDrinkingDebts.transfers.length > 0) {
    lines.push('');
    lines.push('🍻 TIỀN ĂN NHẬU:');
    for (const tr of simplifiedDrinkingDebts.transfers) {
      const oldestDate = tr.breakdownSessions[0]?.sessionDate || '';
      const ov = oldestDate ? getOverdueInfo(oldestDate, todayStr) : { severity: 'NONE' as const, emoji: '', label: '' };
      const ovTag = ov.severity !== 'NONE' ? ` ${ov.emoji} [${ov.label}]` : '';
      const sessionSummary =
        tr.breakdownSessions.length === 1
          ? `${formatShortDateVN(tr.breakdownSessions[0].sessionDate)} - ${tr.breakdownSessions[0].sessionTitle}`
          : `${tr.breakdownSessions.length} buổi`;
      lines.push(
        `- ${tr.fromMember.name} -> ${tr.toMember.name}: ${formatVND(tr.amount)} (${sessionSummary})${ovTag}`
      );
    }
  }

  const manualItems = debts?.manual?.items || [];
  if (manualItems.length > 0) {
    lines.push('');
    lines.push('📝 KHOẢN NỢ TÙY CHỈNH / QUỸ KHÁC:');
    for (const md of manualItems) {
      const ov = getOverdueInfo(md.date, todayStr);
      const ovTag = ov.severity !== 'NONE' ? ` ${ov.emoji} [${ov.label}]` : '';
      const isRefund = md.target_type === 'CLUB_FUND' && md.direction === 'CREDITOR_OWES';
      if (isRefund) {
        lines.push(
          `- ${md.creditor_name || 'Thủ quỹ'} -> ${md.member_name}: ${formatVND(md.amount)} (${md.title} • ${formatShortDateVN(md.date)})`
        );
      } else {
        lines.push(
          `- ${md.member_name} -> ${md.creditor_name || 'Thủ quỹ'}: ${formatVND(md.amount)} (${md.title} • ${formatShortDateVN(md.date)})${ovTag}`
        );
      }
    }
  }

  if (
    monthlyDues.length === 0 &&
    adhocDues.length === 0 &&
    guestDues.length === 0 &&
    simplifiedDrinkingDebts.transfers.length === 0 &&
    manualItems.length === 0
  ) {
    lines.push('🎉 Hiện tại cả CLB đã thanh toán sạch nợ!');
  }

  if (appUrl) {
    lines.push('');
    lines.push(`🔗 Mở app xem VietQR từng người: ${appUrl}`);
  }
  return lines.join('\n');
}

export function buildCombinedReconciliationZaloMessage(params: {
  clubName: string;
  result: CombinedReconciliationResult;
  treasurer?: Member;
  appUrl?: string;
}): string {
  const { clubName, result, treasurer, appUrl } = params;
  const lines: string[] = [];
  const monthLabel =
    result.filterMonth && result.filterMonth !== 'ALL'
      ? `THÁNG ${result.filterMonth.slice(5, 7)}/${result.filterMonth.slice(0, 4)}`
      : 'TỔNG HỢP ĐANG MỞ';

  lines.push(`🤝 [${clubName}] ĐỐI SOÁT GỘP (1+2+3) — ${monthLabel}`);
  if (result.groupByCouple && result.hasCoupleConfig) {
    lines.push('• Chế độ: Đã gộp cặp đôi / người đóng hộ');
  }

  const formatCompactBreakdown = (row: CombinedReconciliationResult['rows'][number]): string => {
    const parts: string[] = [];
    if (row.col1Monthly !== 0) parts.push(`Cầu tháng ${row.col1Monthly >= 0 ? '+' : ''}${formatVND(row.col1Monthly)}`);
    if (row.col2BadmintonExtra !== 0) {
      parts.push(`VL/PS ${row.col2BadmintonExtra >= 0 ? '+' : ''}${formatVND(row.col2BadmintonExtra)}`);
    }
    if (row.col3Drinking !== 0) {
      parts.push(`Nhậu ${row.col3Drinking >= 0 ? '+' : ''}${formatVND(row.col3Drinking)}`);
    }
    if (row.col4Manual !== 0) {
      parts.push(`Quỹ khác ${row.col4Manual >= 0 ? '+' : ''}${formatVND(row.col4Manual)}`);
    }
    return parts.length > 0 ? ` (${parts.join(' | ')})` : '';
  };

  const toPay = result.rows.filter((r) => !r.isTreasurerRow && r.netTotal > 0);
  const toRefund = result.rows.filter((r) => !r.isTreasurerRow && r.netTotal < 0);
  const balanced = result.rows.filter((r) => !r.isTreasurerRow && r.netTotal === 0);

  if (toPay.length > 0) {
    lines.push('');
    lines.push(`💸 CẦN CHUYỂN CHO THỦ QUỸ (${toPay.length}):`);
    toPay.forEach((r, idx) => {
      lines.push(`${idx + 1}. ${r.displayName}: ${formatVND(r.netTotal)}${formatCompactBreakdown(r)}`);
    });
  }

  if (toRefund.length > 0) {
    lines.push('');
    lines.push(`💚 THỦ QUỸ CHUYỂN TRẢ LẠI (${toRefund.length}):`);
    toRefund.forEach((r, idx) => {
      lines.push(
        `${idx + 1}. ${r.displayName}: ${formatVND(Math.abs(r.netTotal))}${formatCompactBreakdown(r)}`
      );
    });
  }

  if (balanced.length > 0) {
    lines.push('');
    lines.push(`⚖️ TỰ CÂN BẰNG (0đ):`);
    balanced.forEach((r, idx) => {
      lines.push(`${idx + 1}. ${r.displayName}: 0đ${formatCompactBreakdown(r)}`);
    });
  }

  if (toPay.length === 0 && toRefund.length === 0 && balanced.length === 0) {
    lines.push('🎉 Hiện tại không có khoản công nợ nào cần đối soát!');
  }

  if (treasurer && treasurer.account_no) {
    lines.push('');
    lines.push(
      `💳 Tài khoản Thủ quỹ ${treasurer.name}: ${treasurer.bank_name} - ${treasurer.account_no} (${treasurer.account_name || treasurer.name})`
    );
  }
  if (appUrl) {
    lines.push(`🔗 Mở app quét VietQR từng người: ${appUrl}`);
  }
  return lines.join('\n');
}
