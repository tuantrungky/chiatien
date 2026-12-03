/**
 * combinedReconciliation.ts
 * Tổng hợp đối soát cuối tháng gộp 3 nguồn (Cách A) qua đầu mối Thủ quỹ:
 *   Cột 1: Tiền Cầu lông tháng (chưa đóng)
 *   Cột 2: Tiền Vãng lai + Cầu lông phát sinh (chưa đóng; chủ nợ ứng sân phát sinh được trừ -)
 *   Cột 3: Cân bằng Ăn nhậu (-balance từ debtSimplifier: >0 phải trả, <0 được nhận lại)
 * Quy ước dấu nhất quán trên toàn bảng:
 *   > 0 : Thành viên / cặp đôi phải CHUYỂN CHO THỦ QUỸ
 *   < 0 : Thành viên / cặp đôi được THỦ QUỸ HOÀN TRẢ
 *   = 0 : Tự cân bằng
 */

import type {
  BadmintonAdhocDueItem,
  BadmintonGuestDueItem,
  BadmintonMonthlyDueItem,
  BankInfo,
  ManualDebtItem,
  Member,
  SeparatedDebtsData,
  Session,
} from '../types';
import { simplifyDebts } from './debtSimplifier';
import { buildTransferContent, buildVietQrUrl } from './vietqr';

export interface CombinedMemberBreakdown {
  memberId: string;
  memberName: string;
  col1Monthly: number;
  col2Guest: number;
  col2Adhoc: number;
  col2BadmintonExtra: number;
  col3Drinking: number;
  col4Manual: number;
  netTotal: number;
  monthlyDues: BadmintonMonthlyDueItem[];
  guestDues: BadmintonGuestDueItem[];
  adhocOwedDues: BadmintonAdhocDueItem[];
  adhocReceivableDues: BadmintonAdhocDueItem[];
  manualDebts: ManualDebtItem[];
}

export interface CombinedReconciliationRow {
  rowKey: string;
  payerMemberId: string;
  payerName: string;
  displayName: string;
  isTreasurerRow: boolean;
  isCoupleMerged: boolean;
  memberIds: string[];
  col1Monthly: number;
  col2Guest: number;
  col2Adhoc: number;
  col2BadmintonExtra: number;
  col3Drinking: number;
  col4Manual: number;
  netTotal: number;
  monthlyDues: BadmintonMonthlyDueItem[];
  guestDues: BadmintonGuestDueItem[];
  adhocOwedDues: BadmintonAdhocDueItem[];
  adhocReceivableDues: BadmintonAdhocDueItem[];
  manualDebts: ManualDebtItem[];
  memberBreakdowns: CombinedMemberBreakdown[];
  hasNonTreasurerAdhoc: boolean;
  payerBank: BankInfo | null;
  qrReceiverName: string;
  qrReceiverBank: BankInfo | null;
  transferContent: string;
  vietQrUrl: string | null;
}

export interface CombinedReconciliationSummary {
  totalCol1Monthly: number;
  totalCol2Guest: number;
  totalCol2AdhocGross: number;
  totalCol2ClubShuttle: number;
  totalCol4ClubFund: number;
  hasManualDebts: boolean;
  totalCollectFromMembers: number;
  totalRefundToMembers: number;
  treasurerSelfNet: number;
  netClubFundInflow: number;
}

export interface CombinedReconciliationResult {
  filterMonth: string; // 'ALL' | 'YYYY-MM'
  groupByCouple: boolean;
  hasCoupleConfig: boolean;
  hasCrossMonthDrinkingWarning: boolean;
  treasurerMemberId: string;
  treasurerName: string;
  rows: CombinedReconciliationRow[];
  summary: CombinedReconciliationSummary;
}

/**
 * Tra cứu an toàn 1 cấp người đóng hộ (`billing_payer_id`).
 * Nếu không có hoặc cấu hình không hợp lệ, trả về chính `memberId`.
 */
export function resolveBillingPayerId(memberId: string, membersMap: Map<string, Member>): string {
  const m = membersMap.get(memberId);
  const rawPayer = String(m?.billing_payer_id || '').trim();
  if (!rawPayer || rawPayer === memberId) return memberId;
  const payer = membersMap.get(rawPayer);
  if (!payer) return memberId;
  if (String(payer.billing_payer_id || '').trim()) return memberId;
  return rawPayer;
}

/** Trích xuất các tháng `YYYY-MM` còn khoản nợ chưa thanh toán, sắp xếp mới nhất trước. */
export function extractAvailableReconciliationMonths(debts: SeparatedDebtsData | null): string[] {
  if (!debts) return [];
  const months = new Set<string>();
  for (const d of debts.badminton.monthlyDues || []) {
    if (d.month) months.add(d.month);
  }
  for (const g of debts.badminton.guestDues || []) {
    const m = String(g.session_date || '').slice(0, 7);
    if (/^\d{4}-\d{2}$/.test(m)) months.add(m);
  }
  for (const a of debts.badminton.adhocDues || []) {
    const m = String(a.session_date || '').slice(0, 7);
    if (/^\d{4}-\d{2}$/.test(m)) months.add(m);
  }
  for (const att of debts.drinking.unpaidAttendances || []) {
    const m = String(att.session_date || '').slice(0, 7);
    if (/^\d{4}-\d{2}$/.test(m)) months.add(m);
  }
  for (const md of debts.manual?.items || []) {
    const m = String(md.date || '').slice(0, 7);
    if (/^\d{4}-\d{2}$/.test(m)) months.add(m);
  }
  return Array.from(months).sort((a, b) => b.localeCompare(a));
}

function toBankInfo(member: Member | undefined): BankInfo | null {
  if (!member || !member.bank_bin || !member.account_no) return null;
  return {
    bankBin: member.bank_bin,
    bankName: member.bank_name,
    accountNo: member.account_no,
    accountName: member.account_name || member.name,
  };
}

export function buildCombinedReconciliation(params: {
  debts: SeparatedDebtsData | null;
  members: Member[];
  sessions: Session[];
  treasurerMemberId?: string;
  filterMonth?: string; // 'ALL' | 'YYYY-MM'
  groupByCouple?: boolean;
  transferPrefix?: string;
  vietqrTemplate?: string;
}): CombinedReconciliationResult {
  const {
    debts,
    members,
    sessions,
    filterMonth = 'ALL',
    groupByCouple = true,
    transferPrefix = 'CLN',
    vietqrTemplate = 'compact2',
  } = params;

  const membersMap = new Map<string, Member>();
  for (const m of members) membersMap.set(m.member_id, m);

  const treasurerMemberId = String(
    params.treasurerMemberId || debts?.treasurerMemberId || ''
  ).trim();
  const treasurer = membersMap.get(treasurerMemberId);
  const treasurerName = treasurer?.name || 'Thủ quỹ';
  const treasurerBank = debts?.badminton.treasurerBank || toBankInfo(treasurer);

  const hasCoupleConfig = members.some((m) => {
    const pId = String(m.billing_payer_id || '').trim();
    return Boolean(pId && pId !== m.member_id && membersMap.has(pId));
  });

  if (!debts) {
    return {
      filterMonth,
      groupByCouple,
      hasCoupleConfig,
      hasCrossMonthDrinkingWarning: false,
      treasurerMemberId,
      treasurerName,
      rows: [],
      summary: {
        totalCol1Monthly: 0,
        totalCol2Guest: 0,
        totalCol2AdhocGross: 0,
        totalCol2ClubShuttle: 0,
        totalCol4ClubFund: 0,
        hasManualDebts: false,
        totalCollectFromMembers: 0,
        totalRefundToMembers: 0,
        treasurerSelfNet: 0,
        netClubFundInflow: 0,
      },
    };
  }

  const individualMap = new Map<string, CombinedMemberBreakdown>();
  const ensureMember = (memberId: string, fallbackName?: string): CombinedMemberBreakdown => {
    let entry = individualMap.get(memberId);
    if (!entry) {
      entry = {
        memberId,
        memberName: membersMap.get(memberId)?.name || fallbackName || memberId,
        col1Monthly: 0,
        col2Guest: 0,
        col2Adhoc: 0,
        col2BadmintonExtra: 0,
        col3Drinking: 0,
        col4Manual: 0,
        netTotal: 0,
        monthlyDues: [],
        guestDues: [],
        adhocOwedDues: [],
        adhocReceivableDues: [],
        manualDebts: [],
      };
      individualMap.set(memberId, entry);
    }
    return entry;
  };

  const isAllMonths = !filterMonth || filterMonth === 'ALL';

  // Cột 1: Tiền Cầu lông tháng chưa đóng
  for (const d of debts.badminton.monthlyDues || []) {
    if (!isAllMonths && d.month !== filterMonth) continue;
    const item = ensureMember(d.member_id, d.member_name);
    const amt = Math.round(Number(d.amount) || 0);
    item.col1Monthly += amt;
    item.monthlyDues.push(d);
  }

  // Cột 2A: Phí khách vãng lai buổi cố định chưa đóng
  for (const g of debts.badminton.guestDues || []) {
    if (!isAllMonths && String(g.session_date || '').slice(0, 7) !== filterMonth) continue;
    const item = ensureMember(g.member_id, g.member_name);
    const amt = Math.round(Number(g.amount) || 0);
    item.col2Guest += amt;
    item.guestDues.push(g);
  }

  // Cột 2B: Cầu lông phát sinh (AD_HOC) chưa thanh toán
  // Nếu buổi có chọn Cầu Quỹ nhóm (CLUB_FUND): giới hạn phần hoàn người ứng sân <= Tiền sân + Chi phí khác - Phần tự chơi;
  // phần tiền cầu quỹ đẩy thẳng về Quỹ CLB (totalCol2ClubShuttle) thay vì trả dư cho người ứng sân.
  const sessionsMap = new Map<string, Session>();
  for (const s of sessions) sessionsMap.set(s.session_id, s);

  const adhocBySession = new Map<string, BadmintonAdhocDueItem[]>();
  let totalCol2AdhocGross = 0;
  let totalCol2ClubShuttle = 0;
  for (const a of debts.badminton.adhocDues || []) {
    if (!isAllMonths && String(a.session_date || '').slice(0, 7) !== filterMonth) continue;
    const list = adhocBySession.get(a.session_id) || [];
    list.push(a);
    adhocBySession.set(a.session_id, list);
  }

  for (const [sessionId, groupDues] of adhocBySession.entries()) {
    const sess = sessionsMap.get(sessionId);
    let isClubFundShuttle = false;
    if (sess?.cost_detail && (Number(sess.shuttle_amount) || 0) > 0) {
      try {
        const parsed = JSON.parse(sess.cost_detail) as { shuttleSource?: string };
        isClubFundShuttle = parsed?.shuttleSource === 'CLUB_FUND';
      } catch {
        isClubFundShuttle = false;
      }
    }

    let sumUnpaidOwed = 0;
    for (const a of groupDues) {
      const amt = Math.round(Number(a.amount) || 0);
      totalCol2AdhocGross += amt;
      sumUnpaidOwed += amt;
      const debtor = ensureMember(a.member_id, a.member_name);
      debtor.col2Adhoc += amt;
      debtor.adhocOwedDues.push(a);
    }

    if (!isClubFundShuttle) {
      for (const a of groupDues) {
        const amt = Math.round(Number(a.amount) || 0);
        if (a.creditor_id && a.creditor_id !== a.member_id) {
          const creditor = ensureMember(a.creditor_id, a.creditor_name);
          creditor.col2Adhoc -= amt;
          creditor.adhocReceivableDues.push(a);
        }
      }
      continue;
    }

    const payerAdvance = Math.max(
      0,
      Math.round((Number(sess?.court_amount) || 0) + (Number(sess?.other_amount) || 0))
    );
    if (payerAdvance === 0) {
      totalCol2ClubShuttle += sumUnpaidOwed;
      continue;
    }

    const payerId = String(sess?.payer_id || groupDues[0]?.creditor_id || '').trim();
    const payerInUnpaid = groupDues.some((a) => a.member_id === payerId);
    const payerOwnShare = payerInUnpaid ? 0 : Math.round(Number(sess?.per_person_amount) || 0);
    const roundingSurplus = Math.max(
      0,
      Math.round(Number(sess?.per_person_amount) || 0) *
        Math.max(0, Math.round(Number(sess?.attendee_count) || 0)) -
        Math.round(Number(sess?.total_amount) || 0)
    );
    // Chính sách #4: Phần tiền lẻ do làm tròn ceil trả cho người đứng ra thanh toán hộ
    const payerMaxReceivable = Math.max(0, payerAdvance - payerOwnShare) + roundingSurplus;
    const creditorCredit = Math.min(sumUnpaidOwed, payerMaxReceivable);

    if (creditorCredit > 0 && payerId) {
      const creditor = ensureMember(payerId, sess?.payer_name || groupDues[0]?.creditor_name);
      creditor.col2Adhoc -= creditorCredit;
      creditor.adhocReceivableDues.push(...groupDues);
    }
    totalCol2ClubShuttle += Math.max(0, sumUnpaidOwed - creditorCredit);
  }

  // Cột 3: Ăn nhậu (balance < 0 là con nợ => col3Drinking > 0; balance > 0 là chủ nợ => col3Drinking < 0)
  const drinkingNetBalances = isAllMonths
    ? debts.drinking.netBalances || []
    : simplifyDebts({
        attendances: (debts.drinking.unpaidAttendances || []).filter(
          (att) => String(att.session_date || '').slice(0, 7) === filterMonth
        ),
        sessions,
        members,
        unreconciledSettlements: [],
        transferPrefix,
        vietqrTemplate,
      }).netBalances;

  for (const nb of drinkingNetBalances) {
    const delta = -Math.round(Number(nb.balance) || 0);
    if (delta === 0) continue;
    const item = ensureMember(nb.memberId, nb.name);
    item.col3Drinking += delta;
  }

  const hasCrossMonthDrinkingWarning =
    !isAllMonths &&
    ((debts.drinking.unreconciledSettlements?.length || 0) > 0 ||
      (debts.drinking.unpaidAttendances || []).some(
        (att) => String(att.session_date || '').slice(0, 7) !== filterMonth
      ));

  // Cột 4: Khoản nợ tùy chỉnh / Quỹ khác (Khớp Excel)
  let totalCol4ClubFund = 0;
  let hasManualDebts = false;
  for (const md of debts.manual?.items || []) {
    if (!isAllMonths && String(md.date || '').slice(0, 7) !== filterMonth) continue;
    const amt = Math.round(Number(md.amount) || 0);
    if (amt <= 0) continue;
    hasManualDebts = true;

    if (md.target_type === 'CLUB_FUND') {
      const item = ensureMember(md.member_id, md.member_name);
      const delta = md.direction === 'CREDITOR_OWES' ? -amt : amt;
      item.col4Manual += delta;
      item.manualDebts.push(md);
      totalCol4ClubFund += delta;
    } else {
      const debtor = ensureMember(md.member_id, md.member_name);
      debtor.col4Manual += amt;
      debtor.manualDebts.push(md);
      if (md.creditor_id && md.creditor_id !== md.member_id) {
        const creditor = ensureMember(md.creditor_id, md.creditor_name);
        creditor.col4Manual -= amt;
      }
    }
  }

  // Hoàn tất tổng từng cá nhân & lọc người thực sự có phát sinh
  const activeIndividuals: CombinedMemberBreakdown[] = [];
  for (const item of individualMap.values()) {
    item.col2BadmintonExtra = item.col2Guest + item.col2Adhoc;
    item.netTotal =
      item.col1Monthly + item.col2BadmintonExtra + item.col3Drinking + item.col4Manual;
    const hasItems =
      item.monthlyDues.length > 0 ||
      item.guestDues.length > 0 ||
      item.adhocOwedDues.length > 0 ||
      item.adhocReceivableDues.length > 0 ||
      item.manualDebts.length > 0;
    const hasValues =
      item.col1Monthly !== 0 ||
      item.col2Guest !== 0 ||
      item.col2Adhoc !== 0 ||
      item.col3Drinking !== 0 ||
      item.col4Manual !== 0;
    if (hasItems || hasValues) {
      activeIndividuals.push(item);
    }
  }

  // Gom nhóm theo Cặp đôi / Người đóng hộ (nếu bật)
  const groupBuckets = new Map<string, CombinedMemberBreakdown[]>();
  for (const ind of activeIndividuals) {
    const key = groupByCouple ? resolveBillingPayerId(ind.memberId, membersMap) : ind.memberId;
    if (!groupBuckets.has(key)) groupBuckets.set(key, []);
    groupBuckets.get(key)!.push(ind);
  }

  const rows: CombinedReconciliationRow[] = [];
  for (const [payerMemberId, bucket] of groupBuckets.entries()) {
    // Sắp xếp để người đóng hộ đứng đầu, các thành viên phụ đứng sau theo tên
    bucket.sort((a, b) => {
      if (a.memberId === payerMemberId) return -1;
      if (b.memberId === payerMemberId) return 1;
      return a.memberName.localeCompare(b.memberName, 'vi');
    });

    const memberIds = bucket.map((b) => b.memberId);
    const payerMember = membersMap.get(payerMemberId);
    const payerName = payerMember?.name || bucket[0]?.memberName || payerMemberId;
    const isCoupleMerged =
      groupByCouple && (memberIds.length > 1 || (memberIds.length === 1 && memberIds[0] !== payerMemberId));

    const displayName =
      memberIds.length > 1
        ? bucket.map((b) => b.memberName).join(' + ')
        : isCoupleMerged
        ? `${bucket[0].memberName} (qua ${payerName})`
        : bucket[0].memberName;

    const col1Monthly = bucket.reduce((s, b) => s + b.col1Monthly, 0);
    const col2Guest = bucket.reduce((s, b) => s + b.col2Guest, 0);
    const col2Adhoc = bucket.reduce((s, b) => s + b.col2Adhoc, 0);
    const col2BadmintonExtra = col2Guest + col2Adhoc;
    const col3Drinking = bucket.reduce((s, b) => s + b.col3Drinking, 0);
    const col4Manual = bucket.reduce((s, b) => s + b.col4Manual, 0);
    const netTotal = col1Monthly + col2BadmintonExtra + col3Drinking + col4Manual;

    const monthlyDues = bucket.flatMap((b) => b.monthlyDues);
    const guestDues = bucket.flatMap((b) => b.guestDues);
    const adhocOwedDues = bucket.flatMap((b) => b.adhocOwedDues);
    const adhocReceivableDues = bucket.flatMap((b) => b.adhocReceivableDues);
    const manualDebts = bucket.flatMap((b) => b.manualDebts);

    const isTreasurerRow =
      Boolean(treasurerMemberId) &&
      (payerMemberId === treasurerMemberId || memberIds.includes(treasurerMemberId));

    const hasNonTreasurerAdhoc =
      adhocOwedDues.some((a) => a.creditor_id !== treasurerMemberId) ||
      adhocReceivableDues.some((a) => a.creditor_id !== treasurerMemberId) ||
      manualDebts.some((md) => md.target_type === 'MEMBER');

    const payerBank =
      toBankInfo(payerMember) ||
      bucket.map((b) => toBankInfo(membersMap.get(b.memberId))).find(Boolean) ||
      null;

    let transferContent = '';
    let vietQrUrl: string | null = null;
    let qrReceiverName = '';
    let qrReceiverBank: BankInfo | null = null;

    if (!isTreasurerRow && netTotal > 0 && treasurerBank) {
      transferContent = buildTransferContent(transferPrefix, payerName, `${treasurerName} doi soat`);
      vietQrUrl = buildVietQrUrl({
        bankBin: treasurerBank.bankBin,
        accountNo: treasurerBank.accountNo,
        accountName: treasurerBank.accountName,
        amount: netTotal,
        addInfo: transferContent,
        template: vietqrTemplate,
      });
      qrReceiverName = treasurerName;
      qrReceiverBank = treasurerBank;
    } else if (!isTreasurerRow && netTotal < 0 && payerBank) {
      transferContent = buildTransferContent(transferPrefix, treasurerName, `${payerName} hoan doi soat`);
      vietQrUrl = buildVietQrUrl({
        bankBin: payerBank.bankBin,
        accountNo: payerBank.accountNo,
        accountName: payerBank.accountName,
        amount: Math.abs(netTotal),
        addInfo: transferContent,
        template: vietqrTemplate,
      });
      qrReceiverName = payerName;
      qrReceiverBank = payerBank;
    }

    rows.push({
      rowKey: payerMemberId,
      payerMemberId,
      payerName,
      displayName,
      isTreasurerRow,
      isCoupleMerged,
      memberIds,
      col1Monthly,
      col2Guest,
      col2Adhoc,
      col2BadmintonExtra,
      col3Drinking,
      col4Manual,
      netTotal,
      monthlyDues,
      guestDues,
      adhocOwedDues,
      adhocReceivableDues,
      manualDebts,
      memberBreakdowns: bucket,
      hasNonTreasurerAdhoc,
      payerBank,
      qrReceiverName,
      qrReceiverBank,
      transferContent,
      vietQrUrl,
    });
  }

  rows.sort((a, b) => {
    if (a.isTreasurerRow !== b.isTreasurerRow) return a.isTreasurerRow ? 1 : -1;
    const bucketRank = (n: number) => (n > 0 ? 0 : n === 0 ? 1 : 2);
    const ra = bucketRank(a.netTotal);
    const rb = bucketRank(b.netTotal);
    if (ra !== rb) return ra - rb;
    if (ra === 0) return b.netTotal - a.netTotal || a.displayName.localeCompare(b.displayName, 'vi');
    if (ra === 2) return a.netTotal - b.netTotal || a.displayName.localeCompare(b.displayName, 'vi');
    return a.displayName.localeCompare(b.displayName, 'vi');
  });

  const totalCol1Monthly = rows.reduce((s, r) => s + r.col1Monthly, 0);
  const totalCol2Guest = rows.reduce((s, r) => s + r.col2Guest, 0);
  const totalCollectFromMembers = rows
    .filter((r) => !r.isTreasurerRow && r.netTotal > 0)
    .reduce((s, r) => s + r.netTotal, 0);
  const totalRefundToMembers = rows
    .filter((r) => !r.isTreasurerRow && r.netTotal < 0)
    .reduce((s, r) => s + Math.abs(r.netTotal), 0);
  const treasurerSelfNet = rows
    .filter((r) => r.isTreasurerRow)
    .reduce((s, r) => s + r.netTotal, 0);
  const netClubFundInflow = totalCollectFromMembers - totalRefundToMembers + treasurerSelfNet;

  return {
    filterMonth,
    groupByCouple,
    hasCoupleConfig,
    hasCrossMonthDrinkingWarning,
    treasurerMemberId,
    treasurerName,
    rows,
    summary: {
      totalCol1Monthly,
      totalCol2Guest,
      totalCol2AdhocGross,
      totalCol2ClubShuttle,
      totalCol4ClubFund,
      hasManualDebts,
      totalCollectFromMembers,
      totalRefundToMembers,
      treasurerSelfNet,
      netClubFundInflow,
    },
  };
}
