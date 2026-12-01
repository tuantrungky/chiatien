import { describe, expect, it } from 'vitest';
import type { Member, SeparatedDebtsData, Session } from '../types';
import {
  buildCombinedReconciliation,
  extractAvailableReconciliationMonths,
  resolveBillingPayerId,
} from './combinedReconciliation';
import { buildCombinedReconciliationZaloMessage } from './zaloShare';

function makeMember(
  id: string,
  name: string,
  opts: Partial<Member> = {}
): Member {
  return {
    member_id: id,
    name,
    aliases: name,
    type: 'MAIN',
    bank_bin: '970415',
    bank_name: 'VietinBank',
    account_no: `1000${id}`,
    account_name: name.toUpperCase(),
    is_active: true,
    created_at: '2026-01-01T00:00:00+07:00',
    updated_at: '2026-01-01T00:00:00+07:00',
    ...opts,
  };
}

describe('combinedReconciliation', () => {
  const members: Member[] = [
    makeMember('MEM_T', 'Thảo', { account_no: '99998888' }),
    makeMember('MEM_VU', 'Vũ', { account_no: '11112222' }),
    makeMember('MEM_HA', 'Hà', { billing_payer_id: 'MEM_VU', bank_bin: '', account_no: '' }),
    makeMember('MEM_CHUNG', 'Chung'),
    makeMember('MEM_KHACH', 'Khách Nam', { type: 'GUEST', bank_bin: '', account_no: '' }),
  ];

  const sessions: Session[] = [
    {
      session_id: 'SES_D1',
      date: '2026-11-15',
      type: 'DRINKING',
      title: 'Nhậu T11',
      total_amount: 600000,
      guest_fee: 0,
      payer_id: 'MEM_CHUNG',
      per_person_amount: 200000,
      attendee_count: 3,
      receipt_drive_id: '',
      receipt_url: '',
      receipt_summary: '',
      note: '',
      court_amount: 0,
      shuttle_qty: 0,
      shuttle_amount: 0,
      other_amount: 0,
      cost_detail: '',
      venue_type: 'RESTAURANT',
      plan_id: '',
      created_by: 'ed@test.com',
      created_at: '2026-11-15T20:00:00+07:00',
      updated_at: '2026-11-15T20:00:00+07:00',
    },
    {
      session_id: 'SES_D2',
      date: '2026-12-02',
      type: 'DRINKING',
      title: 'Nhậu T12',
      total_amount: 200000,
      guest_fee: 0,
      payer_id: 'MEM_VU',
      per_person_amount: 100000,
      attendee_count: 2,
      receipt_drive_id: '',
      receipt_url: '',
      receipt_summary: '',
      note: '',
      court_amount: 0,
      shuttle_qty: 0,
      shuttle_amount: 0,
      other_amount: 0,
      cost_detail: '',
      venue_type: 'RESTAURANT',
      plan_id: '',
      created_by: 'ed@test.com',
      created_at: '2026-12-02T20:00:00+07:00',
      updated_at: '2026-12-02T20:00:00+07:00',
    },
  ];

  const debts: SeparatedDebtsData = {
    treasurerMemberId: 'MEM_T',
    badminton: {
      treasurerMemberId: 'MEM_T',
      treasurerBank: {
        bankBin: '970415',
        bankName: 'VietinBank',
        accountNo: '99998888',
        accountName: 'THAO',
      },
      monthlyDues: [
        {
          due_id: 'DUE_1',
          month: '2026-11',
          member_id: 'MEM_VU',
          member_name: 'Vũ',
          amount: 500000,
          is_paid: false,
          paid_at: '',
          transferContent: 'CK1',
          vietQrUrl: null,
        },
        {
          due_id: 'DUE_2',
          month: '2026-11',
          member_id: 'MEM_HA',
          member_name: 'Hà',
          amount: 500000,
          is_paid: false,
          paid_at: '',
          transferContent: 'CK2',
          vietQrUrl: null,
        },
        {
          due_id: 'DUE_3',
          month: '2026-11',
          member_id: 'MEM_CHUNG',
          member_name: 'Chung',
          amount: 400000,
          is_paid: false,
          paid_at: '',
          transferContent: 'CK3',
          vietQrUrl: null,
        },
      ],
      guestDues: [
        {
          attendance_id: 'ATT_G1',
          session_id: 'SES_B1',
          session_date: '2026-11-10',
          session_title: 'Cầu cố định',
          member_id: 'MEM_KHACH',
          member_name: 'Khách Nam',
          amount: 60000,
          transferContent: 'CKG',
          vietQrUrl: null,
        },
      ],
      adhocDues: [
        {
          attendance_id: 'ATT_A1',
          session_id: 'SES_B2',
          session_date: '2026-11-20',
          session_title: 'Đánh lẻ',
          member_id: 'MEM_HA',
          member_name: 'Hà',
          member_type_snapshot: 'MAIN',
          creditor_id: 'MEM_VU',
          creditor_name: 'Vũ',
          creditorBank: null,
          amount: 100000,
          transferContent: 'CKA',
          vietQrUrl: null,
        },
      ],
      totalMonthlyUnpaid: 1400000,
      totalGuestUnpaid: 60000,
      totalAdhocUnpaid: 100000,
      totalOutstanding: 1560000,
    },
    drinking: {
      // Tổng netBalances = 0: Thảo (-200k => nợ +200k), Vũ (+100k => nhận -100k), Hà (-300k => nợ +300k), Chung (+400k => nhận -400k)
      netBalances: [
        { memberId: 'MEM_HA', name: 'Hà', balance: -300000 },
        { memberId: 'MEM_T', name: 'Thảo', balance: -200000 },
        { memberId: 'MEM_VU', name: 'Vũ', balance: 100000 },
        { memberId: 'MEM_CHUNG', name: 'Chung', balance: 400000 },
      ],
      simplifiedTransfers: [],
      unpaidAttendances: [
        {
          attendance_id: 'ATT_D_HA',
          session_id: 'SES_D1',
          session_date: '2026-11-15',
          session_type: 'DRINKING',
          member_id: 'MEM_HA',
          member_type_snapshot: 'MAIN',
          fee_amount: 200000,
          creditor_id: 'MEM_CHUNG',
          contributed_amount: 0,
          net_amount: 200000,
          is_paid: false,
          paid_at: '',
          settlement_id: '',
          note: '',
        },
        {
          attendance_id: 'ATT_D_THAO',
          session_id: 'SES_D1',
          session_date: '2026-11-15',
          session_type: 'DRINKING',
          member_id: 'MEM_T',
          member_type_snapshot: 'MAIN',
          fee_amount: 200000,
          creditor_id: 'MEM_CHUNG',
          contributed_amount: 0,
          net_amount: 200000,
          is_paid: false,
          paid_at: '',
          settlement_id: '',
          note: '',
        },
        {
          attendance_id: 'ATT_D_CHUNG',
          session_id: 'SES_D1',
          session_date: '2026-11-15',
          session_type: 'DRINKING',
          member_id: 'MEM_CHUNG',
          member_type_snapshot: 'MAIN',
          fee_amount: 200000,
          creditor_id: 'MEM_CHUNG',
          contributed_amount: 600000,
          net_amount: -400000,
          is_paid: false,
          paid_at: '',
          settlement_id: '',
          note: '',
        },
        {
          attendance_id: 'ATT_D2_HA',
          session_id: 'SES_D2',
          session_date: '2026-12-02',
          session_type: 'DRINKING',
          member_id: 'MEM_HA',
          member_type_snapshot: 'MAIN',
          fee_amount: 100000,
          creditor_id: 'MEM_VU',
          contributed_amount: 0,
          net_amount: 100000,
          is_paid: false,
          paid_at: '',
          settlement_id: '',
          note: '',
        },
        {
          attendance_id: 'ATT_D2_VU',
          session_id: 'SES_D2',
          session_date: '2026-12-02',
          session_type: 'DRINKING',
          member_id: 'MEM_VU',
          member_type_snapshot: 'MAIN',
          fee_amount: 100000,
          creditor_id: 'MEM_VU',
          contributed_amount: 200000,
          net_amount: -100000,
          is_paid: false,
          paid_at: '',
          settlement_id: '',
          note: '',
        },
      ],
      recentSettlements: [],
      unreconciledSettlements: [],
      totalOutstanding: 500000,
    },
  };

  it('gộp cặp đôi (Vũ + Hà), bảo toàn đồng nhất thức kế toán và đánh dấu 0đ cho dòng tự cân bằng', () => {
    const res = buildCombinedReconciliation({
      debts,
      members,
      sessions,
      treasurerMemberId: 'MEM_T',
      filterMonth: 'ALL',
      groupByCouple: true,
    });

    expect(res.hasCoupleConfig).toBe(true);
    // Vũ (500k - 100k adhoc - 100k nhậu = 300k) + Hà (500k + 100k adhoc + 300k nhậu = 900k) => 1.200.000đ
    const coupleRow = res.rows.find((r) => r.payerMemberId === 'MEM_VU')!;
    expect(coupleRow.displayName).toBe('Vũ + Hà');
    expect(coupleRow.isCoupleMerged).toBe(true);
    expect(coupleRow.col1Monthly).toBe(1000000);
    expect(coupleRow.col2Adhoc).toBe(0); // 100k Hà trả - 100k Vũ nhận tự triệt tiêu khi gộp
    expect(coupleRow.col3Drinking).toBe(200000);
    expect(coupleRow.netTotal).toBe(1200000);
    expect(coupleRow.vietQrUrl).toContain('amount=1200000');
    expect(coupleRow.qrReceiverName).toBe('Thảo');
    expect(coupleRow.hasNonTreasurerAdhoc).toBe(true);

    // Chung: 400k cầu tháng - 400k nhậu = 0đ (vẫn giữ dòng cân bằng, không tạo QR)
    const chungRow = res.rows.find((r) => r.payerMemberId === 'MEM_CHUNG')!;
    expect(chungRow.netTotal).toBe(0);
    expect(chungRow.vietQrUrl).toBeNull();

    // Kiểm tra đồng nhất thức kế toán: Thu về - Hoàn trả + Tự đóng của Thủ quỹ === Cầu tháng + Vãng lai
    expect(res.summary.totalCol1Monthly).toBe(1400000);
    expect(res.summary.totalCol2Guest).toBe(60000);
    expect(res.summary.netClubFundInflow).toBe(
      res.summary.totalCol1Monthly + res.summary.totalCol2Guest
    );
    expect(
      res.summary.totalCollectFromMembers -
        res.summary.totalRefundToMembers +
        res.summary.treasurerSelfNet
    ).toBe(1460000);
  });

  it('khi tắt gộp cặp đôi thì Vũ và Hà tách thành 2 dòng riêng, và tạo QR hoàn tiền về người nhận âm', () => {
    const debtsRefund: SeparatedDebtsData = {
      ...debts,
      badminton: {
        ...debts.badminton,
        monthlyDues: [],
        guestDues: [],
        adhocDues: [],
      },
    };
    const res = buildCombinedReconciliation({
      debts: debtsRefund,
      members,
      sessions,
      treasurerMemberId: 'MEM_T',
      filterMonth: 'ALL',
      groupByCouple: false,
    });

    const vuRow = res.rows.find((r) => r.payerMemberId === 'MEM_VU')!;
    const haRow = res.rows.find((r) => r.payerMemberId === 'MEM_HA')!;
    const chungRow = res.rows.find((r) => r.payerMemberId === 'MEM_CHUNG')!;
    expect(vuRow.netTotal).toBe(-100000);
    expect(vuRow.vietQrUrl).toContain('amount=100000');
    expect(vuRow.qrReceiverName).toBe('Vũ');
    expect(haRow.netTotal).toBe(300000);
    expect(chungRow.netTotal).toBe(-400000);
    expect(chungRow.vietQrUrl).toContain('1000MEM_CHUNG');
  });

  it('lọc theo 1 tháng tính riêng nhậu tháng đó và bật cảnh báo nhậu chéo tháng', () => {
    const months = extractAvailableReconciliationMonths(debts);
    expect(months).toEqual(['2026-12', '2026-11']);

    const novRes = buildCombinedReconciliation({
      debts,
      members,
      sessions,
      treasurerMemberId: 'MEM_T',
      filterMonth: '2026-11',
      groupByCouple: false,
    });

    // Ở T12 mới có buổi nhậu SES_D2 -> hasCrossMonthDrinkingWarning phải bật
    expect(novRes.hasCrossMonthDrinkingWarning).toBe(true);
    // Trong T11: Hà chỉ nợ 200k ở SES_D1 (không cộng 100k T12)
    const haNov = novRes.rows.find((r) => r.payerMemberId === 'MEM_HA')!;
    expect(haNov.col3Drinking).toBe(200000);
  });

  it('resolveBillingPayerId an toàn 1 cấp & buildCombinedReconciliationZaloMessage xuất đủ 3 nhóm', () => {
    const map = new Map(members.map((m) => [m.member_id, m]));
    expect(resolveBillingPayerId('MEM_HA', map)).toBe('MEM_VU');
    expect(resolveBillingPayerId('MEM_VU', map)).toBe('MEM_VU');

    const res = buildCombinedReconciliation({
      debts: {
        ...debts,
        badminton: {
          ...debts.badminton,
          monthlyDues: [debts.badminton.monthlyDues[0]], // Vũ 500k
          guestDues: [],
          adhocDues: [],
        },
      },
      members,
      sessions,
      treasurerMemberId: 'MEM_T',
      filterMonth: 'ALL',
      groupByCouple: false,
    });

    const zalo = buildCombinedReconciliationZaloMessage({
      clubName: 'CLB Test',
      result: res,
      treasurer: members[0],
      appUrl: 'https://clb.example.com',
    });

    expect(zalo).toContain('CẦN CHUYỂN CHO THỦ QUỸ');
    expect(zalo).toContain('THỦ QUỸ CHUYỂN TRẢ LẠI');
    expect(zalo).toContain('99998888');
    expect(zalo).toContain('https://clb.example.com');
  });
});
