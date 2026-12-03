import { describe, expect, it } from 'vitest';
import {
  applyMutationPlanToDataset,
  buildAllData,
  buildDashboardData,
  buildDebtsData,
  buildGuestStatsData,
  buildMonthlyBillData,
  buildScheduleBundleData,
  computeResetTargetIds,
  planCloseMonth,
  planConfirmPayment,
  planCreateSession,
  planDeleteFundLedgerEntry,
  planDeleteManualDebt,
  planDeleteMonthlyDue,
  planDeleteSession,
  planIssueMonthlyBill,
  planLinkMemberEmail,
  planManageEditors,
  planMarkDuePaid,
  planMarkManualDebtPaid,
  planResetAccounting,
  planSaveMonthlyContributions,
  planSaveMonthlyFundTransactions,
  planTransferBetweenFunds,
  planUndoSettlement,
  planUpdateAttendanceDebt,
  planUpdateMonthlyBillChecklist,
  planUpdateMonthlyDue,
  planUpdateSession,
  planUpsertManualDebt,
  planUpsertMember,
} from './domainEngine';
import {
  initialMockAttendances,
  initialMockEditors,
  initialMockMembers,
  initialMockMonthlyBills,
  initialMockMonthlyDues,
  initialMockSchedule,
  initialMockSessionItems,
  initialMockSessions,
  initialMockSettings,
  initialMockSettlements,
} from './mockData';
import type { ClubDataset } from './providers/types';

function createTestDataset(): ClubDataset {
  return {
    settings: { ...initialMockSettings },
    members: structuredClone(initialMockMembers),
    schedule: structuredClone(initialMockSchedule),
    sessions: structuredClone(initialMockSessions),
    session_items: structuredClone(initialMockSessionItems),
    attendance: structuredClone(initialMockAttendances),
    monthly_bills: structuredClone(initialMockMonthlyBills),
    monthly_dues: structuredClone(initialMockMonthlyDues),
    settlements: structuredClone(initialMockSettlements),
    editors: structuredClone(initialMockEditors),
  };
}

describe('domainEngine - SheetService.gs Parity', () => {
  it('createSession (BADMINTON MONTHLY) tự động liên kết Schedule cùng ngày và tạo khách vãng lai mới', () => {
    const ds = createTestDataset();
    const plan = planCreateSession(
      ds,
      {
        date: '2026-11-27',
        type: 'BADMINTON',
        title: 'Cầu lông T6',
        totalAmount: 500000,
        attendeeIds: ['MEM_001', 'MEM_002'],
        new_guests: [{ name: 'Khách Mới', paidImmediately: false }],
      },
      'admin.demo@example.com'
    );

    expect(plan.result.session.plan_id).toBe('PLN_202611_03');
    expect(plan.result.createdMembers).toHaveLength(1);
    expect(plan.result.createdMembers[0].type).toBe('GUEST');

    const updatedSchedule = plan.upserts.schedule?.[0]?.data as { status: string; session_id: string };
    expect(updatedSchedule.status).toBe('DONE');
    expect(updatedSchedule.session_id).toBe(plan.result.session.session_id);

    const guestAtt = plan.result.attendances.find(
      (a) => a.member_id === plan.result.createdMembers[0].member_id
    );
    expect(guestAtt?.fee_amount).toBe(initialMockSettings.guest_fee);
    expect(guestAtt?.is_paid).toBe(false);
  });

  it('createSession (DRINKING) gộp người góp món và bù sai số làm tròn để sum(net_amount) === 0', () => {
    const ds = createTestDataset();
    const plan = planCreateSession(
      ds,
      {
        date: '2026-11-28',
        type: 'DRINKING',
        title: 'Nhậu cuối tuần',
        totalAmount: 100000,
        payerId: 'MEM_001',
        attendeeIds: ['MEM_001', 'MEM_002'],
        items: [{ member_id: 'MEM_003', kind: 'ITEM', item_name: 'Mồi', amount: 100000 }],
      },
      'admin.demo@example.com'
    );

    expect(plan.result.attendances).toHaveLength(3);
    expect(plan.result.session.payer_id).toBe('MEM_003');
    expect(plan.result.session.payer_name).toBe('Chung');
    const netSum = plan.result.attendances.reduce((s, a) => s + a.net_amount, 0);
    expect(netSum).toBe(0);
  });

  it('updateSession giữ nguyên created_at/plan_id và chặn sửa nếu đã đối soát settlement_id', () => {
    const ds = createTestDataset();
    // SES_20261118_001 có ATT_003 mang settlement_id = SET_BAD_001 -> phải chặn
    expect(() =>
      planUpdateSession(ds, {
        sessionId: 'SES_20261118_001',
        date: '2026-11-18',
        type: 'BADMINTON',
        title: 'Sửa trái phép',
        totalAmount: 510000,
        attendeeIds: ['MEM_001'],
      })
    ).toThrow(/đối soát/i);

    // SES_20261123_001 chưa có settlement_id -> cho phép sửa và giữ nguyên plan_id/created_at
    const plan = planUpdateSession(ds, {
      sessionId: 'SES_20261123_001',
      date: '2026-11-23',
      type: 'BADMINTON',
      title: 'Cầu lông T2 đã cập nhật',
      totalAmount: 800000,
      attendeeIds: ['MEM_001', 'MEM_002', 'MEM_005'],
    });
    expect(plan.result.session.plan_id).toBe('PLN_202611_02');
    expect(plan.result.session.created_at).toBe('2026-11-23T21:45:00+07:00');
    expect(plan.deletes.attendance?.length).toBeGreaterThan(0);
  });

  it('deleteSession trả trạng thái Schedule về PLANNED khi xóa buổi cố định', () => {
    const ds = createTestDataset();
    const plan = planDeleteSession(ds, 'SES_20261123_001');
    expect(plan.deletes.sessions).toEqual(['SES_20261123_001']);
    const resetSchedule = plan.upserts.schedule?.[0]?.data as { status: string; session_id: string };
    expect(resetSchedule.status).toBe('PLANNED');
    expect(resetSchedule.session_id).toBe('');
  });

  it('confirmPayment (DRINKING ITEMS) & undoSettlement khôi phục chính xác net_amount cho cả chủ nợ', () => {
    const ds = createTestDataset();
    // Quyên (ATT_D4, +250k) trả cho Thảo (ATT_D1, -300k)
    const payPlan = planConfirmPayment(
      ds,
      {
        category: 'DRINKING',
        mode: 'ITEMS',
        fromMemberId: 'MEM_004',
        toMemberId: 'MEM_001',
        attendanceIds: ['ATT_D4'],
        method: 'VIETQR',
      },
      'admin.demo@example.com'
    );

    const dsAfterPay = applyMutationPlanToDataset(ds, payPlan);
    const attThaoAfterPay = dsAfterPay.attendance.find((a) => a.attendance_id === 'ATT_D1');
    const attQuyenAfterPay = dsAfterPay.attendance.find((a) => a.attendance_id === 'ATT_D4');
    expect(attQuyenAfterPay?.is_paid).toBe(true);
    expect(attThaoAfterPay?.net_amount).toBe(-50000);

    // Hoàn tác giao dịch vừa tạo
    const undoPlan = planUndoSettlement(dsAfterPay, payPlan.result.settlement.settlement_id);
    const dsAfterUndo = applyMutationPlanToDataset(dsAfterPay, undoPlan);
    const attThaoUndo = dsAfterUndo.attendance.find((a) => a.attendance_id === 'ATT_D1');
    const attQuyenUndo = dsAfterUndo.attendance.find((a) => a.attendance_id === 'ATT_D4');
    expect(attQuyenUndo?.is_paid).toBe(false);
    expect(attQuyenUndo?.net_amount).toBe(250000);
    expect(attThaoUndo?.net_amount).toBe(-300000);
  });

  it('issueMonthlyBill bảo toàn trạng thái đã đóng, tạo carry_over_credits và closeMonth tính đúng carry_out', () => {
    const ds = createTestDataset();
    const issuePlan = planIssueMonthlyBill(
      ds,
      {
        month: '2026-11',
        estimate: 900000,
        courtFee: 900000,
        memberIds: ['MEM_001', 'MEM_002', 'MEM_003', 'MEM_004'],
        appliedCredits: [
          {
            id: 'CNT_BIG',
            member_id: 'MEM_002',
            tube_qty: 2,
            unit_price: 250000,
            amount: 500000,
          },
        ],
      },
      'admin.demo@example.com'
    );

    const dsAfterIssue = applyMutationPlanToDataset(ds, issuePlan);
    const billAfter = buildMonthlyBillData(dsAfterIssue, '2026-11');
    // MEM_001 đã đóng từ trước trong initialMockMonthlyDues -> vẫn giữ is_paid = true
    const dueThao = billAfter.dues.find((d) => d.member_id === 'MEM_001');
    const dueTuan = billAfter.dues.find((d) => d.member_id === 'MEM_002');
    expect(dueThao?.is_paid).toBe(true);
    // Tuấn góp 500k > per_member -> netAmount = 0 & tự động is_paid = true
    expect(dueTuan?.amount).toBe(0);
    expect(dueTuan?.is_paid).toBe(true);
    expect(JSON.parse(billAfter.bill.carry_over_credits || '[]').length).toBe(1);

    // Gạch nợ cho MEM_003 rồi chốt tháng
    const dueChung = billAfter.dues.find((d) => d.member_id === 'MEM_003')!;
    const markPlan = planMarkDuePaid(dsAfterIssue, { dueId: dueChung.due_id, isPaid: true }, 'admin.demo@example.com');
    const dsAfterMark = applyMutationPlanToDataset(dsAfterIssue, markPlan);
    const closePlan = planCloseMonth(dsAfterMark, { month: '2026-11', actualCostOverride: 1000000 }, 'admin.demo@example.com');
    expect(closePlan.result.bill.status).toBe('CLOSED');
    expect(closePlan.result.bill.carry_out).toBe(
      closePlan.result.bill.carry_in +
        closePlan.result.bill.billed_total +
        closePlan.result.bill.guest_income -
        1000000
    );
  });

  it('planCloseMonth hỗ trợ nhập thẳng carryOutOverride dương (+) và âm (−) chuyển sang tháng kế tiếp', () => {
    const ds = createTestDataset();
    const closePos = planCloseMonth(
      ds,
      { month: '2026-11', carryOutOverride: 250000 },
      'admin.demo@example.com'
    );
    expect(closePos.result.bill.status).toBe('CLOSED');
    expect(closePos.result.bill.carry_out).toBe(250000);
    const dsPos = applyMutationPlanToDataset(ds, closePos);
    expect(buildMonthlyBillData(dsPos, '2026-11').bill.carry_out).toBe(250000);
    expect(buildMonthlyBillData(dsPos, '2026-12').bill.carry_in).toBe(250000);

    const closeNeg = planCloseMonth(
      dsPos,
      { month: '2026-11', carryOutOverride: -180000 },
      'admin.demo@example.com'
    );
    expect(closeNeg.result.bill.carry_out).toBe(-180000);
    const dsNeg = applyMutationPlanToDataset(dsPos, closeNeg);
    expect(buildMonthlyBillData(dsNeg, '2026-11').bill.carry_out).toBe(-180000);
    expect(buildMonthlyBillData(dsNeg, '2026-12').bill.carry_in).toBe(-180000);
  });

  it('linkMemberEmail gỡ liên kết cũ vào members_private và chặn liên kết vào thành viên đã có Gmail khác', () => {
    const ds = createTestDataset();
    const p1 = planLinkMemberEmail(ds, 'MEM_003', 'chung@gmail.com');
    const ds1 = applyMutationPlanToDataset(ds, p1);
    expect(ds1.members_private?.find((m) => m.member_id === 'MEM_003')?.email).toBe('chung@gmail.com');
    expect(ds1.members.find((m) => m.member_id === 'MEM_003')?.has_email).toBe(true);
    expect(ds1.members.find((m) => m.member_id === 'MEM_003')?.email).toBeUndefined();

    // Người khác không thể chiếm MEM_003
    expect(() => planLinkMemberEmail(ds1, 'MEM_003', 'other@gmail.com')).toThrow();

    // Chính chung@gmail.com đổi sang MEM_004 -> MEM_003 được gỡ email
    const p2 = planLinkMemberEmail(ds1, 'MEM_004', 'chung@gmail.com');
    const ds2 = applyMutationPlanToDataset(ds1, p2);
    expect(ds2.members_private?.find((m) => m.member_id === 'MEM_003')?.email).toBe('');
    expect(ds2.members.find((m) => m.member_id === 'MEM_003')?.has_email).toBe(false);
    expect(ds2.members_private?.find((m) => m.member_id === 'MEM_004')?.email).toBe('chung@gmail.com');
    expect(ds2.members.find((m) => m.member_id === 'MEM_004')?.has_email).toBe(true);
  });

  it('manageEditors chỉ cho ADMIN và chặn tự xóa chính mình; buildAllData trả về cấu trúc đầy đủ', () => {
    const ds = createTestDataset();
    expect(() =>
      planManageEditors(ds, { operation: 'UPSERT', email: 'new@gmail.com' }, 'editor@gmail.com', 'EDITOR')
    ).toThrow();
    expect(() =>
      planManageEditors(ds, { operation: 'DELETE', email: 'admin.demo@example.com' }, 'admin.demo@example.com', 'ADMIN')
    ).toThrow();

    const all = buildAllData(ds, 'MONTH', '2026-11-26', '2026-11');
    expect(all.bootstrap.members).toHaveLength(6);
    expect(all.bootstrap.closedMonths).toBeDefined();
    expect(all.schedule.days.length).toBeGreaterThan(0);
  });

  it('planIssueMonthlyBill xử lý oldPaidMap đổi số tiền, refundCredits không thuộc MAIN, syncMemberTypes và scheduleConfig', () => {
    const ds = createTestDataset();
    // Phát hành lần 1
    const issue1 = planIssueMonthlyBill(
      ds,
      {
        month: '2026-11',
        estimate: 2000000,
        memberIds: ['MEM_001', 'MEM_002', 'MEM_003', 'MEM_004'],
        appliedCredits: [],
      },
      'admin.demo@example.com'
    );
    let dsCur = applyMutationPlanToDataset(ds, issue1);
    const due3 = dsCur.monthly_dues.find((d) => d.month === '2026-11' && d.member_id === 'MEM_003')!;
    dsCur = applyMutationPlanToDataset(
      dsCur,
      planMarkDuePaid(dsCur, { dueId: due3.due_id, isPaid: true }, 'admin.demo@example.com')
    );

    // Chia lại lần 2: tăng dự toán + đổi MEM_005 thành MAIN, MEM_004 thành GUEST + MEM_006 (GUEST) góp cầu
    const issue2 = planIssueMonthlyBill(
      dsCur,
      {
        month: '2026-11',
        estimate: 2400000,
        memberIds: ['MEM_001', 'MEM_002', 'MEM_003', 'MEM_005'],
        syncMemberTypes: true,
        appliedCredits: [
          { id: 'CR_G', member_id: 'MEM_006', tube_qty: 1, unit_price: 200000, amount: 200000 },
        ],
        scheduleConfig: { weekdays: [1, 3], startTime: '20:00', endTime: '21:30', courts: 2 },
      },
      'admin.demo@example.com'
    );
    const dsAfter = applyMutationPlanToDataset(dsCur, issue2);
    const reDue3 = dsAfter.monthly_dues.find((d) => d.month === '2026-11' && d.member_id === 'MEM_003')!;
    // Số tiền thay đổi -> reset is_paid=false và gắn ghi chú chênh lệch
    expect(reDue3.is_paid).toBe(false);
    expect(reDue3.credit_note).toContain('Đã đóng trước');

    // syncMemberTypes cập nhật type của MEM_005 -> MAIN, MEM_004 -> GUEST
    expect(dsAfter.members.find((m) => m.member_id === 'MEM_005')?.type).toBe('MAIN');
    expect(dsAfter.members.find((m) => m.member_id === 'MEM_004')?.type).toBe('GUEST');

    // refundCredits của MEM_006 được ghi nhận và trừ khi closeMonth
    expect(issue2.result.refundCredits).toHaveLength(1);
    expect(issue2.result.bill.refund_credits_total).toBe(200000);
    const closePlan = planCloseMonth(
      dsAfter,
      { month: '2026-11', actualCostOverride: 1000000 },
      'admin.demo@example.com'
    );
    expect(closePlan.result.bill.carry_out).toBe(
      closePlan.result.bill.carry_in +
        closePlan.result.bill.billed_total +
        closePlan.result.bill.guest_income -
        1000000 -
        200000
    );
  });

  it('confirmPayment (DRINKING ITEMS) phân bổ nhiều chủ nợ & undoSettlement replay đúng giao dịch còn lại', () => {
    const ds = createTestDataset();
    ds.settlements = [];
    ds.attendance = [];
    ds.sessions = [];
    ds.session_items = [];

    const createPlan = planCreateSession(
      ds,
      {
        date: '2026-11-28',
        type: 'DRINKING',
        title: 'Nhậu 2 chủ nợ',
        totalAmount: 400000,
        payerId: 'MEM_001',
        attendeeIds: ['MEM_001', 'MEM_002', 'MEM_003', 'MEM_004'],
        items: [
          { member_id: 'MEM_001', kind: 'BILL', item_name: 'Hóa đơn 1', amount: 150000 },
          { member_id: 'MEM_002', kind: 'ITEM', item_name: 'Mồi 2', amount: 250000 },
        ],
      },
      'admin.demo@example.com'
    );
    const ds1 = applyMutationPlanToDataset(ds, createPlan);
    // Mỗi người 100k -> MEM_001 (-50k), MEM_002 (-150k), MEM_003 (+100k), MEM_004 (+100k)
    const att3 = ds1.attendance.find((a) => a.member_id === 'MEM_003')!;
    const att4 = ds1.attendance.find((a) => a.member_id === 'MEM_004')!;

    // MEM_003 trả 100k, ưu tiên MEM_001 (-50k -> 0đ), dư 50k trừ sang MEM_002 (-150k -> -100k)
    const pay3 = planConfirmPayment(
      ds1,
      {
        category: 'DRINKING',
        mode: 'ITEMS',
        fromMemberId: 'MEM_003',
        toMemberId: 'MEM_001',
        attendanceIds: [att3.attendance_id],
        method: 'VIETQR',
      },
      'admin.demo@example.com'
    );
    const ds2 = applyMutationPlanToDataset(ds1, pay3);
    const sumAfterPay3 = ds2.attendance.reduce((s, a) => s + a.net_amount, 0);
    expect(sumAfterPay3).toBe(0);
    expect(ds2.attendance.find((a) => a.member_id === 'MEM_001')?.net_amount).toBe(0);
    expect(ds2.attendance.find((a) => a.member_id === 'MEM_002')?.net_amount).toBe(-100000);

    // MEM_004 trả 100k cho MEM_002 -> đóng toàn bộ buổi
    const pay4 = planConfirmPayment(
      ds2,
      {
        category: 'DRINKING',
        mode: 'ITEMS',
        fromMemberId: 'MEM_004',
        toMemberId: 'MEM_002',
        attendanceIds: [att4.attendance_id],
        method: 'VIETQR',
      },
      'admin.demo@example.com'
    );
    const ds3 = applyMutationPlanToDataset(ds2, pay4);
    expect(ds3.attendance.every((a) => a.is_paid)).toBe(true);

    // Hoàn tác pay3 -> replay pay4 -> MEM_004 vẫn paid, MEM_003 nợ 100k, MEM_001 (-50k) + MEM_002 (-50k)
    const undo3 = planUndoSettlement(ds3, pay3.result.settlement.settlement_id);
    const ds4 = applyMutationPlanToDataset(ds3, undo3);
    expect(ds4.attendance.find((a) => a.member_id === 'MEM_004')?.is_paid).toBe(true);
    expect(ds4.attendance.find((a) => a.member_id === 'MEM_003')?.is_paid).toBe(false);
    expect(ds4.attendance.find((a) => a.member_id === 'MEM_003')?.net_amount).toBe(100000);
    expect(ds4.attendance.find((a) => a.member_id === 'MEM_001')?.net_amount).toBe(-50000);
    expect(ds4.attendance.find((a) => a.member_id === 'MEM_002')?.net_amount).toBe(-50000);
    expect(ds4.attendance.reduce((s, a) => s + a.net_amount, 0)).toBe(0);
  });

  it('SIMPLIFIED_TRANSFER ghi REC: vào source_ledger_ids và undo mở lại cả đợt chốt', () => {
    const ds = createTestDataset();
    ds.settlements = [];
    ds.attendance = [];
    ds.sessions = [];
    ds.session_items = [];

    const sPlan = planCreateSession(
      ds,
      {
        date: '2026-11-28',
        type: 'DRINKING',
        title: 'Nhậu chốt đợt',
        totalAmount: 300000,
        payerId: 'MEM_001',
        attendeeIds: ['MEM_001', 'MEM_002', 'MEM_003'],
        items: [{ member_id: 'MEM_001', kind: 'BILL', item_name: 'Bill', amount: 300000 }],
      },
      'admin.demo@example.com'
    );
    const ds1 = applyMutationPlanToDataset(ds, sPlan);

    const p1 = planConfirmPayment(
      ds1,
      {
        category: 'DRINKING',
        mode: 'SIMPLIFIED_TRANSFER',
        fromMemberId: 'MEM_002',
        toMemberId: 'MEM_001',
        amount: 100000,
        method: 'VIETQR',
      },
      'admin.demo@example.com'
    );
    const ds2 = applyMutationPlanToDataset(ds1, p1);
    expect(p1.result.settlement.is_reconciled).toBe(false);

    const p2 = planConfirmPayment(
      ds2,
      {
        category: 'DRINKING',
        mode: 'SIMPLIFIED_TRANSFER',
        fromMemberId: 'MEM_003',
        toMemberId: 'MEM_001',
        amount: 100000,
        method: 'VIETQR',
      },
      'admin.demo@example.com'
    );
    const ds3 = applyMutationPlanToDataset(ds2, p2);
    expect(p2.result.settlement.is_reconciled).toBe(true);
    expect(p2.result.settlement.source_ledger_ids).toContain('REC:');
    expect(ds3.attendance.every((a) => a.is_paid)).toBe(true);

    // Hoàn tác p1 -> attendance mở lại và p2 quay về is_reconciled=false
    const u1 = planUndoSettlement(ds3, p1.result.settlement.settlement_id);
    const ds4 = applyMutationPlanToDataset(ds3, u1);
    expect(ds4.attendance.some((a) => !a.is_paid)).toBe(true);
    const sibling = ds4.settlements.find((s) => s.settlement_id === p2.result.settlement.settlement_id);
    expect(sibling?.is_reconciled).toBe(false);
    expect(buildDebtsData(ds4).drinking.totalOutstanding).toBe(100000);
  });

  it('planUpdateSession cho phép sửa tiêu đề/ghi chú/ảnh trên buổi đã đối soát', () => {
    const ds = createTestDataset();
    const settledSess = ds.sessions.find((s) => s.session_id === 'SES_20261118_001')!;
    const attIds = ds.attendance
      .filter((a) => a.session_id === 'SES_20261118_001')
      .map((a) => a.member_id);

    const metaPlan = planUpdateSession(ds, {
      sessionId: settledSess.session_id,
      date: settledSess.date,
      type: settledSess.type,
      billingMode: settledSess.billing_mode,
      totalAmount: settledSess.total_amount,
      guestFee: settledSess.guest_fee,
      payerId: settledSess.payer_id,
      attendeeIds: attIds,
      title: 'Tiêu đề đã sửa hợp lệ',
      note: 'Ghi chú mới',
      receiptUrl: 'https://example.com/receipt.jpg',
    });
    expect(metaPlan.result.session.title).toBe('Tiêu đề đã sửa hợp lệ');
    expect(metaPlan.deletes.attendance).toBeUndefined();
    const dsAfter = applyMutationPlanToDataset(ds, metaPlan);
    expect(dsAfter.attendance.find((a) => a.attendance_id === 'ATT_003')?.settlement_id).toBe(
      'SET_BAD_001'
    );
  });

  it('buildDashboardData tính monthlyBillCostInPeriod cho MONTH/QUARTER và bỏ qua WEEK; buildGuestStatsData tách collectedInMonthAmount', () => {
    const ds = createTestDataset();
    const issue = planIssueMonthlyBill(
      ds,
      {
        month: '2026-11',
        estimate: 2000000,
        courtFee: 2000000,
        memberIds: ['MEM_001', 'MEM_002', 'MEM_003', 'MEM_004'],
      },
      'admin.demo@example.com'
    );
    const dsIssued = applyMutationPlanToDataset(ds, issue);
    const dashMonth = buildDashboardData(dsIssued, 'MONTH', '2026-11-26');
    const dashWeek = buildDashboardData(dsIssued, 'WEEK', '2026-11-26');
    expect(dashMonth.badminton.monthlyBillCostInPeriod).toBeGreaterThan(0);
    expect(dashMonth.badminton.periodCost).toBeGreaterThanOrEqual(
      dashMonth.badminton.monthlyBillCostInPeriod!
    );
    expect(dashWeek.badminton.monthlyBillCostInPeriod).toBe(0);

    // Gán một guest attendance chơi tháng 2026-11 nhưng paid_at tháng 2026-12
    const novGuestAtt = dsIssued.attendance.find(
      (a) => a.session_type === 'BADMINTON' && a.member_type_snapshot === 'GUEST'
    );
    if (novGuestAtt) {
      novGuestAtt.is_paid = true;
      novGuestAtt.paid_at = '2026-12-03T10:00:00+07:00';
      const statsNov = buildGuestStatsData(dsIssued, '2026-11');
      const statsDec = buildGuestStatsData(dsIssued, '2026-12');
      expect(statsNov.summary.totalPaid).toBeGreaterThanOrEqual(novGuestAtt.fee_amount);
      expect(statsDec.summary.collectedInMonthAmount).toBeGreaterThanOrEqual(novGuestAtt.fee_amount);
    }
  });

  it('B2: buildDashboardData không đếm trùng buổi MONTHLY thuộc tháng đã phát hành hóa đơn', () => {
    const ds = createTestDataset();
    // Ghi thêm một buổi MONTHLY có total_amount = 500k trong tháng 2026-11
    const fixedSess = ds.sessions.find(
      (s) => s.type === 'BADMINTON' && s.billing_mode !== 'AD_HOC' && s.date.startsWith('2026-11')
    );
    if (fixedSess) fixedSess.total_amount = 500000;
    const issue = planIssueMonthlyBill(
      ds,
      {
        month: '2026-11',
        estimate: 2000000,
        courtFee: 2000000,
        memberIds: ['MEM_001', 'MEM_002', 'MEM_003', 'MEM_004'],
      },
      'admin.demo@example.com'
    );
    const dsIssued = applyMutationPlanToDataset(ds, issue);
    const dashMonth = buildDashboardData(dsIssued, 'MONTH', '2026-11-26');
    const adhocCost = dsIssued.sessions
      .filter((s) => s.type === 'BADMINTON' && s.billing_mode === 'AD_HOC' && s.date.startsWith('2026-11'))
      .reduce((sum, s) => sum + s.total_amount, 0);
    expect(dashMonth.badminton.monthlyBillCostInPeriod).toBe(2000000);
    expect(dashMonth.badminton.periodCost).toBe(2000000 + adhocCost);
  });

  it('B3 & B4: issueMonthlyBill cập nhật actual_cost/carry_out theo estimate mới và bảo toàn issued_at khi lưu góp cầu', () => {
    const ds = createTestDataset();
    ds.monthly_bills = [];
    ds.monthly_dues = [];
    const issueNov = planIssueMonthlyBill(
      ds,
      {
        month: '2026-11',
        estimate: 2000000,
        courtFee: 2000000,
        memberIds: ['MEM_001', 'MEM_002', 'MEM_003', 'MEM_004'],
      },
      'admin.demo@example.com'
    );
    expect(issueNov.result.bill.actual_cost).toBe(2000000);
    const ds1 = applyMutationPlanToDataset(ds, issueNov);
    const origIssuedAt = ds1.monthly_dues[0].issued_at;
    expect(origIssuedAt).toBeTruthy();

    // Lưu góp cầu làm thay đổi bill.updated_at -> issued_at của dues vẫn giữ nguyên
    const decPreview = buildMonthlyBillData(ds1, '2026-12');
    expect(decPreview.bill.carry_in).toBe(issueNov.result.bill.carry_out);
    ds1.monthly_bills[0].updated_at = '2026-12-20T10:00:00+07:00';
    const novAfterSaveContrib = buildMonthlyBillData(ds1, '2026-11');
    expect(novAfterSaveContrib.dues[0].issued_at).toBe(origIssuedAt);
  });

  it('B5, B6 & B7: confirmPayment chặn bấm đúp/chủ nợ & không mở lại dòng cũ khi undo; planCloseMonth bỏ qua chuỗi rỗng', () => {
    const ds = createTestDataset();
    const firstAtt = ds.attendance.find((a) => a.session_type === 'BADMINTON' && !a.is_paid)!;
    const paidAlready = ds.attendance.find((a) => a.session_type === 'BADMINTON' && a.is_paid)!;

    const p = planConfirmPayment(
      ds,
      {
        category: 'BADMINTON',
        mode: 'ITEMS',
        fromMemberId: firstAtt.member_id,
        toMemberId: 'MEM_002',
        attendanceIds: [firstAtt.attendance_id, paidAlready.attendance_id],
        method: 'VIETQR',
      },
      'admin.demo@example.com'
    );
    expect(p.result.settlement.source_attendance_ids).toBe(firstAtt.attendance_id);
    const ds1 = applyMutationPlanToDataset(ds, p);
    // Bấm đúp lại -> phải từ chối thay vì tạo settlement ảo
    expect(() =>
      planConfirmPayment(
        ds1,
        {
          category: 'BADMINTON',
          mode: 'ITEMS',
          fromMemberId: firstAtt.member_id,
          toMemberId: 'MEM_002',
          attendanceIds: [firstAtt.attendance_id],
          method: 'VIETQR',
        },
        'admin.demo@example.com'
      )
    ).toThrow();

    // Undo không làm ảnh hưởng paidAlready
    const u = planUndoSettlement(ds1, p.result.settlement.settlement_id);
    const ds2 = applyMutationPlanToDataset(ds1, u);
    expect(ds2.attendance.find((a) => a.attendance_id === paidAlready.attendance_id)?.is_paid).toBe(true);
    expect(ds2.attendance.find((a) => a.attendance_id === firstAtt.attendance_id)?.is_paid).toBe(false);

    // B7: chuỗi rỗng '' trong closeMonth không được biến thành 0
    const closeEmpty = planCloseMonth(
      ds,
      { month: '2026-11', actualCostOverride: '' as unknown as null, carryOutOverride: '' as unknown as null },
      'admin.demo@example.com'
    );
    expect(closeEmpty.result.bill.actual_cost_override).toBeNull();
  });

  it('P5 & Privacy: planDeleteSession chỉ reset Schedule cùng session_id; planUpsertMember tách SĐT/Email sang members_private', () => {
    const ds = createTestDataset();
    // Gắn 1 session mới ghi đè session_id trên PLN_202611_02
    const sched = ds.schedule.find((d) => d.plan_id === 'PLN_202611_02')!;
    sched.session_id = 'SES_OTHER';
    const delPlan = planDeleteSession(ds, 'SES_20261123_001');
    expect(delPlan.upserts.schedule).toBeUndefined();

    const up = planUpsertMember(ds, {
      memberId: 'MEM_001',
      name: 'Thảo Mới',
      type: 'MAIN',
      phone: '0988777666',
    });
    const pubUpsert = up.upserts.members?.[0]?.data as Record<string, unknown>;
    const privUpsert = up.upserts.members_private?.[0]?.data as Record<string, unknown>;
    expect(pubUpsert.phone).toBeUndefined();
    expect(pubUpsert.email).toBeUndefined();
    expect(privUpsert.phone).toBe('0988777666');
    expect(up.result.member.phone).toBe('0988777666');
  });

  it('buildMonthlyBillData gán mặc định PREV_MONTH cho góp cầu tháng trước & planIssueMonthlyBill chỉ cộng dồn START_OF_MONTH vào tiền sân', () => {
    const ds = createTestDataset();
    // Tháng 2026-12 lấy prevMonthContributions từ 2026-11
    const decBefore = buildMonthlyBillData(ds, '2026-12');
    expect(decBefore.prevMonthContributions?.length).toBeGreaterThan(0);
    for (const c of decBefore.prevMonthContributions || []) {
      expect(c.contribution_timing).toBe('PREV_MONTH');
    }

    const issuePlan = planIssueMonthlyBill(
      ds,
      {
        month: '2026-12',
        estimate: 2000000,
        courtFee: 2000000,
        carryIn: 0,
        memberIds: ['MEM_001', 'MEM_002', 'MEM_003', 'MEM_004'],
        appliedCredits: [
          {
            id: 'C_START',
            member_id: 'MEM_001',
            tube_qty: 1,
            unit_price: 400000,
            amount: 400000,
            contribution_timing: 'START_OF_MONTH',
          },
          {
            id: 'C_PREV',
            member_id: 'MEM_002',
            tube_qty: 1,
            unit_price: 200000,
            amount: 200000,
            contribution_timing: 'PREV_MONTH',
          },
        ],
      },
      'admin.demo@example.com'
    );

    const dsAfter = applyMutationPlanToDataset(ds, issuePlan);
    const decAfter = buildMonthlyBillData(dsAfter, '2026-12');
    // Tiền sân 2.000.000 + góp đầu tháng 400.000 = 2.400.000 / 4 = 600.000 (không cộng 200k góp tháng trước)
    expect(decAfter.bill.per_member).toBe(600000);
    expect(decAfter.dues.find((d) => d.member_id === 'MEM_001')?.amount).toBe(200000);
    expect(decAfter.dues.find((d) => d.member_id === 'MEM_002')?.amount).toBe(400000);
    expect(decAfter.dues.find((d) => d.member_id === 'MEM_003')?.amount).toBe(600000);
    const parsedDetail = JSON.parse(decAfter.bill.bill_detail || '{}');
    expect(parsedDetail.startOfMonthCreditsTotal).toBe(400000);
    expect(parsedDetail.prevMonthCreditsTotal).toBe(200000);
  });

  it('Phase 1B: AD_HOC với shuttleSource=CLUB_FUND cộng tiền cầu vào club_fund_shuttle_income và carry_out', () => {
    const ds = createTestDataset();
    ds.sessions = [];
    ds.attendance = [];
    ds.monthly_bills = [];
    ds.monthly_dues = [];
    ds.schedule = [];

    const createPlan = planCreateSession(
      ds,
      {
        date: '2026-12-05',
        type: 'BADMINTON',
        title: 'Đánh lẻ T7 dùng cầu quỹ',
        totalAmount: 400000, // 300k sân + 100k cầu
        billingMode: 'AD_HOC',
        payerId: 'MEM_002',
        attendeeIds: ['MEM_001', 'MEM_002', 'MEM_003', 'MEM_004'],
        courtAmount: 300000,
        shuttleQty: 4,
        shuttleAmount: 100000,
        otherAmount: 0,
        shuttleSource: 'CLUB_FUND',
      },
      'admin.demo@example.com'
    );

    const parsedCost = JSON.parse(createPlan.result.session.cost_detail || '{}');
    expect(parsedCost.shuttleSource).toBe('CLUB_FUND');
    expect(createPlan.result.session.shuttle_amount).toBe(100000);

    const dsAfter = applyMutationPlanToDataset(ds, createPlan);
    const decBill = buildMonthlyBillData(dsAfter, '2026-12');
    expect(decBill.bill.club_fund_shuttle_income).toBe(100000);
    expect(decBill.bill.club_fund_shuttle_collected).toBe(0);
    // carryIn=0, billed=0, guest=0, clubFundShuttleIncome=100k -> carry_out = 100k (dự thu)
    expect(decBill.bill.carry_out).toBe(100000);
    // cash_balance tính theo tiền mặt thực thu (cash-basis): chưa ai đóng nên = 0
    expect(decBill.bill.cash_balance).toBe(0);

    // Sau khi 3 người không phải chủ chi đóng đủ -> club_fund_shuttle_collected & cash_balance = 100k
    const unpaidAttIds = createPlan.result.attendances
      .filter((a) => !a.is_paid)
      .map((a) => a.attendance_id);
    const payPlan = planConfirmPayment(
      dsAfter,
      {
        category: 'BADMINTON',
        mode: 'ITEMS',
        fromMemberId: 'MEM_001',
        toMemberId: 'MEM_002',
        attendanceIds: unpaidAttIds,
        amount: 300000,
        method: 'CASH',
      },
      'admin.demo@example.com'
    );
    const dsPaid = applyMutationPlanToDataset(dsAfter, payPlan);
    const decBillPaid = buildMonthlyBillData(dsPaid, '2026-12');
    expect(decBillPaid.bill.club_fund_shuttle_collected).toBe(100000);
    expect(decBillPaid.bill.cash_balance).toBe(100000);
  });

  it('Phase 1C & 1D: Sổ Thu/Chi quỹ khác bảo toàn khi phát hành bill, OVERTIME_PAID giảm overtime gợi ý tháng sau, và PAID_FROM_FUND không trừ hóa đơn tháng sau', () => {
    const ds = createTestDataset();
    ds.sessions = [];
    ds.attendance = [];
    ds.monthly_bills = [];
    ds.monthly_dues = [];
    ds.schedule = [];

    // Tháng 2026-11: có 1 buổi phát sinh 300.000đ (MONTHLY, court_amount=300k, không cầu/khác)
    ds.sessions.push({
      session_id: 'SES_202611_OT',
      date: '2026-11-29',
      type: 'BADMINTON',
      title: 'Đánh thêm giờ T11',
      total_amount: 300000,
      guest_fee: 0,
      payer_id: 'MEM_001',
      payer_name: 'Thảo',
      per_person_amount: 75000,
      attendee_count: 4,
      receipt_drive_id: '',
      receipt_url: '',
      receipt_summary: '',
      note: '',
      court_amount: 300000,
      shuttle_qty: 0,
      shuttle_amount: 0,
      other_amount: 0,
      cost_detail: '',
      venue_type: '',
      plan_id: '',
      billing_mode: 'MONTHLY',
      created_by: 'admin.demo@example.com',
      created_at: '2026-11-29T21:00:00+07:00',
      updated_at: '2026-11-29T21:00:00+07:00',
    });

    // Chưa chi trả overtime -> tháng 2026-12 gợi ý 300k
    const decPreviewBeforePay = buildMonthlyBillData(ds, '2026-12');
    expect(decPreviewBeforePay.suggestedPrevOvertime).toBe(300000);

    // Lưu Thu/Chi quỹ khác ở 2026-11: +500k giao lưu (INTERCLUB), -100k chi nước (OTHER), -200k trả tiền sân phát sinh (OVERTIME_PAID)
    const txPlan = planSaveMonthlyFundTransactions(
      ds,
      {
        month: '2026-11',
        transactions: [
          {
            id: 'TX_1',
            date: '2026-11-10',
            type: 'INCOME',
            category: 'INTERCLUB',
            note: 'Thu giao lưu CLB bạn',
            amount: 500000,
          },
          {
            id: 'TX_2',
            date: '2026-11-15',
            type: 'EXPENSE',
            category: 'OTHER',
            note: 'Mua nước',
            amount: 100000,
          },
          {
            id: 'TX_3',
            date: '2026-11-29',
            type: 'EXPENSE',
            category: 'OVERTIME_PAID',
            note: 'Quỹ trả sân thêm giờ',
            amount: 200000,
          },
        ],
      },
      'admin.demo@example.com'
    );
    let dsState = applyMutationPlanToDataset(ds, txPlan);

    // Phát hành hóa đơn T11 (estimate=2.000.000): actual_cost phải giữ 2.000.000 (không bị cộng đúp 300k overtime vào T11)
    // đồng thời không làm mất fundTransactions vừa lưu!
    const issueNovPlan = planIssueMonthlyBill(
      dsState,
      {
        month: '2026-11',
        estimate: 2000000,
        courtFee: 2000000,
        carryIn: 0,
        memberIds: ['MEM_001', 'MEM_002', 'MEM_003', 'MEM_004'],
      },
      'admin.demo@example.com'
    );
    dsState = applyMutationPlanToDataset(dsState, issueNovPlan);

    // Lưu 2 người góp cầu T11: MEM_001 chọn DEDUCT_NEXT_BILL (200k), MEM_002 chọn PAID_FROM_FUND (150k)
    const contribPlan = planSaveMonthlyContributions(
      dsState,
      {
        month: '2026-11',
        contributions: [
          {
            member_id: 'MEM_001',
            member_name: 'Thảo',
            tube_qty: 1,
            unit_price: 200000,
            amount: 200000,
            contribution_timing: 'PREV_MONTH',
            settlement_mode: 'DEDUCT_NEXT_BILL',
          },
          {
            member_id: 'MEM_002',
            member_name: 'Tuấn',
            tube_qty: 1,
            unit_price: 150000,
            amount: 150000,
            contribution_timing: 'PREV_MONTH',
            settlement_mode: 'PAID_FROM_FUND',
          },
        ],
      },
      'admin.demo@example.com'
    );
    dsState = applyMutationPlanToDataset(dsState, contribPlan);

    const novData = buildMonthlyBillData(dsState, '2026-11');
    expect(novData.bill.actual_cost).toBe(2000000); // không double-count 300k EXTRA_OVERTIME
    expect(novData.fundTransactions).toHaveLength(3);
    expect(novData.bill.fund_income_total).toBe(500000);
    expect(novData.bill.fund_expense_total).toBe(300000);
    expect(novData.bill.fund_transactions_net).toBe(200000); // +500k - 300k
    expect(novData.bill.paid_from_fund_contribs_total).toBe(150000); // MEM_002
    // billed = 2.000.000, actual = 2.000.000, fund_net = +200k, paid_from_fund = -150k => carry_out = +50k
    expect(novData.bill.carry_out).toBe(50000);
    // Chưa ai đóng bill T11 => collected_main_total = 0, cash_balance = 0 - 2.000.000 + 200.000 - 150.000 = -1.950.000
    expect(novData.bill.collected_main_total).toBe(0);
    expect(novData.bill.unpaid_main_total).toBe(2000000);
    expect(novData.bill.cash_balance).toBe(-1950000);

    // Đánh dấu 2 người (1.000.000) đã đóng tiền T11 -> cash_balance tăng lên -950.000
    const due1 = novData.dues.find((d) => d.member_id === 'MEM_001')!;
    const due2 = novData.dues.find((d) => d.member_id === 'MEM_002')!;
    dsState = applyMutationPlanToDataset(dsState, planMarkDuePaid(dsState, { dueId: due1.due_id }, 'admin.demo@example.com'));
    dsState = applyMutationPlanToDataset(dsState, planMarkDuePaid(dsState, { dueId: due2.due_id }, 'admin.demo@example.com'));
    const novPaidData = buildMonthlyBillData(dsState, '2026-11');
    expect(novPaidData.bill.collected_main_total).toBe(1000000);
    expect(novPaidData.bill.unpaid_main_total).toBe(1000000);
    expect(novPaidData.bill.cash_balance).toBe(-950000);

    // Kiểm tra tháng 2026-12:
    // - suggestedPrevOvertime = 300k - 200k (OVERTIME_PAID) = 100k
    // - prevMonthContributions chỉ còn MEM_001 (200k), loại bỏ MEM_002 (PAID_FROM_FUND)
    // - prevMonthMemberIds chứa 4 thành viên T11
    const decPreview = buildMonthlyBillData(dsState, '2026-12');
    expect(decPreview.suggestedPrevOvertime).toBe(100000);
    expect(decPreview.prevMonthContributions || []).toHaveLength(1);
    expect((decPreview.prevMonthContributions || [])[0].member_id).toBe('MEM_001');
    expect(decPreview.prevMonthMemberIds).toEqual(['MEM_001', 'MEM_002', 'MEM_003', 'MEM_004']);
  });

  it('Phase 1A: Phát hành bill có newMemberIds tách riêng suất Người cũ / Người mới (miễn carryIn & prevOvertime)', () => {
    const ds = createTestDataset();
    ds.sessions = [];
    ds.attendance = [];
    ds.monthly_bills = [];
    ds.monthly_dues = [];
    ds.schedule = [];

    // Giả lập carryIn = +300.000 từ T11 và prevOvertimeFee = 600.000
    // Base = 2.000.000 / 4 = 500.000 (Người mới: 500.000)
    // Người cũ = 500.000 + (600.000 - 300.000) / 3 = 600.000
    ds.monthly_bills.push({
      month: '2026-11',
      estimate: 0,
      carry_in: 0,
      to_collect: 0,
      member_count: 3,
      per_member: 0,
      billed_total: 0,
      actual_cost: 0,
      actual_cost_override: null,
      guest_income: 0,
      carry_out: 300000,
      status: 'CLOSED',
      created_by: 'admin.demo@example.com',
      closed_at: '2026-11-30T23:00:00+07:00',
      bill_detail: JSON.stringify({ memberIds: ['MEM_001', 'MEM_002', 'MEM_003'] }),
    });

    const issuePlan = planIssueMonthlyBill(
      ds,
      {
        month: '2026-12',
        estimate: 2600000,
        courtFee: 2000000,
        prevOvertimeFee: 600000,
        carryIn: 300000,
        memberIds: ['MEM_001', 'MEM_002', 'MEM_003', 'MEM_004'],
        newMemberIds: ['MEM_004'],
      },
      'admin.demo@example.com'
    );
    const dsAfter = applyMutationPlanToDataset(ds, issuePlan);
    const decAfter = buildMonthlyBillData(dsAfter, '2026-12');

    // Người mới (MEM_004) = 500.000; Người cũ (MEM_001..003) = 500.000 + (600k - 300k)/3 = 600.000
    expect(decAfter.dues.find((d) => d.member_id === 'MEM_004')?.amount).toBe(500000);
    expect(decAfter.dues.find((d) => d.member_id === 'MEM_004')?.is_new_member).toBe(true);
    expect(decAfter.dues.find((d) => d.member_id === 'MEM_001')?.amount).toBe(600000);
    expect(decAfter.dues.find((d) => d.member_id === 'MEM_001')?.is_new_member).toBe(false);

    const parsedDetail = JSON.parse(decAfter.bill.bill_detail || '{}');
    expect(parsedDetail.newMemberIds).toEqual(['MEM_004']);
    expect(parsedDetail.perNewMember).toBe(500000);
    expect(parsedDetail.perOldMember).toBe(600000);
  });

  it('Đợt 3: planUpsertMember lưu & bảo toàn billing_payer_id, chặn tự đóng hộ / nối dây chuyền / đang đóng hộ cho người khác', () => {
    const ds = createTestDataset();

    // Tạo mới thành viên gộp thanh toán qua MEM_002
    const createPlan = planUpsertMember(ds, {
      name: 'Vợ Tuấn',
      type: 'MAIN',
      billingPayerId: 'MEM_002',
    });
    expect(createPlan.result.member.billing_payer_id).toBe('MEM_002');
    const createdId = createPlan.result.member.member_id;
    let dsState = applyMutationPlanToDataset(ds, createPlan);

    // Sửa tên nhưng không truyền billingPayerId -> phải bảo toàn 'MEM_002'
    const updatePreservePlan = planUpsertMember(dsState, {
      memberId: createdId,
      name: 'Vợ Tuấn (Mới)',
      type: 'MAIN',
    });
    expect(updatePreservePlan.result.member.billing_payer_id).toBe('MEM_002');
    dsState = applyMutationPlanToDataset(dsState, updatePreservePlan);

    // Chặn tự chọn chính mình
    expect(() =>
      planUpsertMember(dsState, {
        memberId: createdId,
        name: 'Vợ Tuấn (Mới)',
        type: 'MAIN',
        billingPayerId: createdId,
      })
    ).toThrow(/chính mình/i);

    // Chặn nối dây chuyền (MEM_003 gộp qua createdId vốn đang gộp qua MEM_002)
    expect(() =>
      planUpsertMember(dsState, {
        memberId: 'MEM_003',
        name: 'Chung',
        type: 'MAIN',
        billingPayerId: createdId,
      })
    ).toThrow(/dây chuyền/i);

    // Chặn người đang đóng hộ (MEM_002) đi gộp qua người khác khi chưa gỡ liên kết
    expect(() =>
      planUpsertMember(dsState, {
        memberId: 'MEM_002',
        name: 'Tuấn',
        type: 'MAIN',
        billingPayerId: 'MEM_001',
      })
    ).toThrow(/đóng hộ cho người khác/i);

    // Gỡ liên kết thành công khi truyền billingPayerId = ''
    const unlinkPlan = planUpsertMember(dsState, {
      memberId: createdId,
      name: 'Vợ Tuấn (Mới)',
      type: 'MAIN',
      billingPayerId: '',
    });
    expect(unlinkPlan.result.member.billing_payer_id).toBe('');
  });

  it('Đợt 3: Đối soát ăn nhậu kiểu hub-and-spoke qua Thủ quỹ (A -> T rồi T -> B) tự tất toán sạch sổ', () => {
    const ds = createTestDataset();
    ds.sessions = [];
    ds.attendance = [];
    ds.session_items = [];
    ds.settlements = [];
    ds.monthly_bills = [];
    ds.monthly_dues = [];

    // Buổi nhậu 300k: MEM_002 ứng trả hết cho [MEM_001 (Thủ quỹ), MEM_002, MEM_003] -> mỗi người 100k
    // Net ăn nhậu: MEM_003 nợ 100k, MEM_001 nợ 100k, MEM_002 được nhận 200k
    const sessPlan = planCreateSession(
      ds,
      {
        date: '2026-12-01',
        type: 'DRINKING',
        title: 'Nhậu đầu tháng',
        totalAmount: 300000,
        payerId: 'MEM_002',
        attendeeIds: ['MEM_001', 'MEM_002', 'MEM_003'],
      },
      'admin.demo@example.com'
    );
    let dsState = applyMutationPlanToDataset(ds, sessPlan);

    // Bước 1: MEM_003 trả 100k cho Thủ quỹ MEM_001
    const p1 = planConfirmPayment(
      dsState,
      {
        category: 'DRINKING',
        mode: 'SIMPLIFIED_TRANSFER',
        fromMemberId: 'MEM_003',
        toMemberId: 'MEM_001',
        amount: 100000,
        method: 'VIETQR',
      },
      'admin.demo@example.com'
    );
    dsState = applyMutationPlanToDataset(dsState, p1);
    expect(p1.result.updatedDebts.drinking.simplifiedTransfers.length).toBeGreaterThan(0);

    // Bước 2: Thủ quỹ MEM_001 chuyển 200k cho MEM_002 -> toàn bộ sổ nhậu tự tất toán sạch!
    const p2 = planConfirmPayment(
      dsState,
      {
        category: 'DRINKING',
        mode: 'SIMPLIFIED_TRANSFER',
        fromMemberId: 'MEM_001',
        toMemberId: 'MEM_002',
        amount: 200000,
        method: 'VIETQR',
      },
      'admin.demo@example.com'
    );
    dsState = applyMutationPlanToDataset(dsState, p2);
    expect(p2.result.updatedDebts.drinking.simplifiedTransfers).toHaveLength(0);
    expect(p2.result.updatedDebts.drinking.imbalanceAmount).toBe(0);
    expect(dsState.attendance.every((a) => a.is_paid)).toBe(true);
  });

  it('Quỹ Giai đoạn 1: Tách OPERATING_FUND và RESERVE_FUND không làm méo carry_out Quỹ Sân tháng', () => {
    const ds = createTestDataset();
    ds.sessions = [];
    ds.attendance = [];
    ds.monthly_bills = [];
    ds.monthly_dues = [];
    ds.fund_ledger = [];

    const issuePlan = planIssueMonthlyBill(
      ds,
      {
        month: '2026-11',
        estimate: 1000000,
        courtFee: 1000000,
        memberIds: ['MEM_001', 'MEM_002'],
      },
      'admin.demo@example.com'
    );
    let dsState = applyMutationPlanToDataset(ds, issuePlan);

    // Lưu 1 khoản Quỹ Dự phòng (+500k, -150k -> net +350k) và 1 khoản Quỹ Sân (-100k)
    const txPlan = planSaveMonthlyFundTransactions(
      dsState,
      {
        month: '2026-11',
        transactions: [
          {
            date: '2026-11-05',
            type: 'INCOME',
            fund_id: 'RESERVE_FUND',
            category: 'RESERVE_TOPUP',
            amount: 500000,
            note: 'Thu quỹ dự phòng',
          },
          {
            date: '2026-11-12',
            type: 'EXPENSE',
            fund_id: 'RESERVE_FUND',
            category: 'GIFT_EVENT',
            amount: 150000,
            note: 'Bánh sinh nhật',
          },
          {
            date: '2026-11-20',
            type: 'EXPENSE',
            fund_id: 'OPERATING_FUND',
            category: 'OVERTIME_PAID',
            amount: 100000,
            note: 'Chi thêm giờ sân',
          },
        ],
      },
      'admin.demo@example.com'
    );
    dsState = applyMutationPlanToDataset(dsState, txPlan);

    const novData = buildMonthlyBillData(dsState, '2026-11');
    // RESERVE_FUND = +500k - 150k = 350k, hoàn toàn tách khỏi carry_out Quỹ Sân
    expect(novData.fundSummary?.reserveBalance).toBe(350000);
    expect(novData.fundSummary?.reserveMonthIncome).toBe(500000);
    expect(novData.fundSummary?.reserveMonthExpense).toBe(150000);
    // Quỹ Sân: billed 1.000.000 - actual 1.000.000 - operating expense 100.000 = -100.000
    expect(novData.bill.carry_out).toBe(-100000);

    // Sang T12: Quỹ Dự phòng vẫn giữ nguyên 350.000đ xuyên tháng
    const decData = buildMonthlyBillData(dsState, '2026-12');
    expect(decData.fundSummary?.reserveBalance).toBe(350000);
    expect(decData.bill.carry_in).toBe(-100000);
  });

  it('Quỹ Giai đoạn 1: Tương thích ngược bill_detail.fundTransactions cũ và tự migrate sạch sang fund_ledger', () => {
    const ds = createTestDataset();
    ds.sessions = [];
    ds.attendance = [];
    ds.monthly_dues = [];
    ds.fund_ledger = [];
    ds.monthly_bills = [
      {
        ...initialMockMonthlyBills[0],
        month: '2026-11',
        estimate: 1000000,
        carry_in: 0,
        billed_total: 1000000,
        actual_cost: 1000000,
        guest_income: 0,
        carry_out: 200000,
        bill_detail: JSON.stringify({
          fundTransactions: [
            {
              id: 'FND_LEGACY_1',
              date: '2026-11-10',
              type: 'INCOME',
              category: 'INTERCLUB',
              amount: 200000,
              note: 'Giao lưu cũ',
            },
          ],
        }),
      },
    ];

    const beforeSave = buildMonthlyBillData(ds, '2026-11');
    expect(beforeSave.fundTransactions).toHaveLength(1);
    expect(beforeSave.bill.fund_transactions_net).toBe(200000);

    // Khi lưu lại sổ quỹ, dữ liệu được ghi vào fund_ledger và dọn bill_detail.fundTransactions để không đếm trùng
    const savePlan = planSaveMonthlyFundTransactions(
      ds,
      {
        month: '2026-11',
        transactions: [
          {
            id: 'FND_LEGACY_1',
            date: '2026-11-10',
            type: 'INCOME',
            fund_id: 'OPERATING_FUND',
            category: 'INTERCLUB',
            amount: 200000,
            note: 'Giao lưu cũ',
          },
        ],
      },
      'admin.demo@example.com'
    );
    const dsAfter = applyMutationPlanToDataset(ds, savePlan);
    expect(dsAfter.fund_ledger).toHaveLength(1);
    const afterBillDetail = JSON.parse(dsAfter.monthly_bills[0].bill_detail || '{}') as {
      fundTransactions?: unknown[];
    };
    expect(afterBillDetail.fundTransactions).toEqual([]);
    const afterData = buildMonthlyBillData(dsAfter, '2026-11');
    expect(afterData.fundTransactions).toHaveLength(1);
    expect(afterData.bill.fund_transactions_net).toBe(200000);
  });

  it('Quỹ Giai đoạn 1: planCloseMonth hỗ trợ kết chuyển dư sang Quỹ Dự phòng & rút bù thiếu idempotent', () => {
    const ds = createTestDataset();
    ds.sessions = [];
    ds.attendance = [];
    ds.monthly_bills = [];
    ds.monthly_dues = [];
    ds.fund_ledger = [];

    const issuePlan = planIssueMonthlyBill(
      ds,
      {
        month: '2026-11',
        estimate: 1000000,
        courtFee: 1000000,
        memberIds: ['MEM_001', 'MEM_002'],
      },
      'admin.demo@example.com'
    );
    let dsState = applyMutationPlanToDataset(ds, issuePlan);

    // Thực chi chỉ 717.000đ -> dư sân 283.000đ; kết chuyển toàn bộ 283.000đ sang Quỹ Dự phòng
    const close1 = planCloseMonth(
      dsState,
      { month: '2026-11', actualCostOverride: 717000, transferToReserve: 283000 },
      'admin.demo@example.com'
    );
    dsState = applyMutationPlanToDataset(dsState, close1);
    expect(close1.result.bill.carry_out).toBe(0);
    expect(close1.result.fundSummary?.reserveBalance).toBe(283000);
    expect(close1.result.fundSummary?.operatingCarryOutBeforeTransfer).toBe(283000);
    expect(close1.result.fundSummary?.monthCloseTransferToReserve).toBe(283000);

    // Chốt lại cùng tháng: chỉ giữ 183.000đ vào Dự phòng, còn 100.000đ chuyển sân tháng sau (idempotent)
    const close2 = planCloseMonth(
      dsState,
      { month: '2026-11', actualCostOverride: 717000, transferToReserve: 183000 },
      'admin.demo@example.com'
    );
    dsState = applyMutationPlanToDataset(dsState, close2);
    expect(close2.result.bill.carry_out).toBe(100000);
    expect(close2.result.fundSummary?.reserveBalance).toBe(183000);
    expect(close2.result.fundSummary?.totalClubProjectedBalance).toBe(283000);

    // Tháng 12 thiếu 150.000đ -> rút 50.000đ từ Quỹ Dự phòng bù thiếu
    const issueDec = planIssueMonthlyBill(
      dsState,
      {
        month: '2026-12',
        estimate: 1000000,
        courtFee: 1000000,
        memberIds: ['MEM_001', 'MEM_002'],
      },
      'admin.demo@example.com'
    );
    dsState = applyMutationPlanToDataset(dsState, issueDec);
    const closeDec = planCloseMonth(
      dsState,
      { month: '2026-12', actualCostOverride: 1150000, transferToReserve: -50000 },
      'admin.demo@example.com'
    );
    expect(closeDec.result.fundSummary?.reserveBalance).toBe(133000); // 183k - 50k
    // carryIn 100k + billed 900k - actual 1150k + rút 50k = -100k
    expect(closeDec.result.bill.carry_out).toBe(-100000);
  });

  it('Quỹ Giai đoạn 1: planTransferBetweenFunds tạo cặp bút toán cân bằng & planDeleteFundLedgerEntry xóa cả cặp', () => {
    const ds = createTestDataset();
    ds.sessions = [];
    ds.attendance = [];
    ds.monthly_bills = [];
    ds.monthly_dues = [];
    ds.fund_ledger = [];

    const xfrPlan = planTransferBetweenFunds(
      ds,
      {
        date: '2026-11-25',
        month: '2026-11',
        fromFundId: 'OPERATING_FUND',
        toFundId: 'RESERVE_FUND',
        amount: 200000,
        note: 'Trích quỹ dự phòng',
      },
      'admin.demo@example.com'
    );
    const dsAfterXfr = applyMutationPlanToDataset(ds, xfrPlan);
    expect(dsAfterXfr.fund_ledger).toHaveLength(2);
    expect(xfrPlan.result.fundSummary?.reserveBalance).toBe(200000);
    expect(xfrPlan.result.bill.fund_transactions_net).toBe(-200000);

    const outId = dsAfterXfr.fund_ledger![0].entry_id;
    const delPlan = planDeleteFundLedgerEntry(dsAfterXfr, outId, '2026-11');
    const dsAfterDel = applyMutationPlanToDataset(dsAfterXfr, delPlan);
    expect(dsAfterDel.fund_ledger).toHaveLength(0);
    expect(delPlan.result.fundSummary?.reserveBalance).toBe(0);
    expect(delPlan.result.bill.fund_transactions_net).toBe(0);
  });

  it('Sửa lỗi AD_HOC + CLUB_FUND sân 0đ: khóa creditor = Thủ quỹ, không cho người tạo miễn phí', () => {
    const ds = createTestDataset();
    ds.sessions = [];
    ds.attendance = [];
    ds.monthly_bills = [];
    ds.monthly_dues = [];
    ds.fund_ledger = [];
    ds.settings.treasurer_member_id = 'MEM_001';

    const createPlan = planCreateSession(
      ds,
      {
        date: '2026-11-29',
        type: 'BADMINTON',
        title: 'Sân miễn phí dùng cầu Quỹ CLB',
        totalAmount: 250000,
        billingMode: 'AD_HOC',
        payerId: 'MEM_002', // Cố tình truyền MEM_002 làm payer nhưng sân=0 -> phải ép về Thủ quỹ MEM_001
        attendeeIds: ['MEM_001', 'MEM_002', 'MEM_003', 'MEM_004', 'MEM_005'],
        courtAmount: 0,
        shuttleQty: 10,
        shuttleAmount: 250000,
        otherAmount: 0,
        shuttleSource: 'CLUB_FUND',
      },
      'admin.demo@example.com'
    );

    expect(createPlan.result.session.payer_id).toBe('MEM_001');
    expect(createPlan.result.attendances).toHaveLength(5);
    // Tất cả 5 người (kể cả MEM_001 và MEM_002) đều phải trả 50k (không ai is_paid = true free)
    expect(createPlan.result.attendances.every((a) => !a.is_paid && a.net_amount === 50000)).toBe(true);
    expect(createPlan.result.attendances.every((a) => a.creditor_id === 'MEM_001')).toBe(true);
  });

  it('Quỹ Giai đoạn 2: DEPOSIT_FUND (cọc TV & cọc sân), carry_over_credits & TREASURER_CLEARING cân bằng Ngân hàng', () => {
    const ds = createTestDataset();
    ds.sessions = [];
    ds.attendance = [];
    ds.monthly_bills = [];
    ds.monthly_dues = [];
    ds.settlements = [];
    ds.fund_ledger = [];
    ds.settings.treasurer_member_id = 'MEM_001';

    // Tháng 12 phát hành hóa đơn và đóng 1 phần -> carry_over_credits = 150k, member MEM_002 đã đóng 500k
    ds.monthly_bills = [
      {
        month: '2026-12',
        estimate: 400000,
        carry_in: 0,
        to_collect: 400000,
        member_count: 1,
        per_member: 400000,
        billed_total: 400000,
        actual_cost: 400000,
        logged_sessions_cost: 0,
        is_projected_cost: false,
        actual_cost_override: null,
        guest_income: 0,
        carry_out: 0,
        status: 'OPEN',
        created_by: 'admin.demo@example.com',
        closed_at: '',
        updated_at: '2026-12-01T08:00:00+07:00',
        carry_over_credits: JSON.stringify([
          { member_id: 'MEM_003', member_name: 'Chung', amount: 150000, settlement_mode: 'CARRY_OVER' },
        ]),
      },
    ];
    ds.monthly_dues = [
      {
        due_id: 'DUE_DEC_2',
        month: '2026-12',
        member_id: 'MEM_002',
        amount: 400000,
        is_paid: true,
        paid_at: '2026-12-02T09:00:00+07:00',
        confirmed_by: 'admin.demo@example.com',
      },
    ];
    // Cọc TV +300k, Đặt cọc chủ sân -500k (tiền mặt DEPOSIT_FUND = -200k; Nợ TV=300k; Tài sản sân=500k)
    ds.fund_ledger = [
      {
        entry_id: 'FL_DEP_1',
        date: '2026-12-02',
        month: '2026-12',
        fund_id: 'DEPOSIT_FUND',
        entry_type: 'INCOME',
        category: 'MEMBER_DEPOSIT',
        amount: 300000,
        transfer_group_id: '',
        ref_month: '',
        member_id: 'MEM_004',
        note: 'Nạp cọc TV',
        created_by: 'admin.demo@example.com',
        created_at: '2026-12-02T08:00:00+07:00',
        updated_at: '2026-12-02T08:00:00+07:00',
      },
      {
        entry_id: 'FL_DEP_2',
        date: '2026-12-03',
        month: '2026-12',
        fund_id: 'DEPOSIT_FUND',
        entry_type: 'EXPENSE',
        category: 'VENUE_DEPOSIT',
        amount: 500000,
        transfer_group_id: '',
        ref_month: '',
        note: 'Đặt cọc chủ sân',
        created_by: 'admin.demo@example.com',
        created_at: '2026-12-03T08:00:00+07:00',
        updated_at: '2026-12-03T08:00:00+07:00',
      },
    ];
    // Trung chuyển Thủ quỹ: nhận hộ nhậu +250k chưa đối soát, ứng trả trước -100k chưa đối soát -> giữ +150k
    ds.settlements = [
      {
        settlement_id: 'SET_CLR_IN',
        from_member_id: 'MEM_002',
        to_member_id: 'MEM_001',
        amount: 250000,
        settled_at: '2026-12-05T10:00:00+07:00',
        method: 'VIETQR',
        category: 'DRINKING',
        source_attendance_ids: 'ATT_X',
        source_ledger_ids: '',
        is_reconciled: false,
        transfer_content: 'TT_NH_1',
        note: 'Thu hộ nhậu',
        confirmed_by: 'admin.demo@example.com',
      },
      {
        settlement_id: 'SET_CLR_OUT',
        from_member_id: 'MEM_001',
        to_member_id: 'MEM_003',
        amount: 100000,
        settled_at: '2026-12-05T11:00:00+07:00',
        method: 'VIETQR',
        category: 'DRINKING',
        source_attendance_ids: 'ATT_Y',
        source_ledger_ids: '',
        is_reconciled: false,
        transfer_content: 'TT_NH_2',
        note: 'Ứng trả nhậu',
        confirmed_by: 'admin.demo@example.com',
      },
    ];

    const res = buildMonthlyBillData(ds, '2026-12');
    const fs = res.fundSummary!;
    // Operating cash = 400k thu - 400k chi = 0
    expect(fs.operatingCashBalance).toBe(0);
    expect(fs.depositFundNetCash).toBe(-200000);
    expect(fs.memberDepositLiability).toBe(300000);
    expect(fs.venueDepositAsset).toBe(500000);
    expect(fs.carryOverCreditsLiability).toBe(150000);
    expect(fs.clearingUnreconciledIn).toBe(250000);
    expect(fs.clearingUnreconciledOut).toBe(100000);
    expect(fs.clearingNetHeld).toBe(150000);
    // expectedTreasurerBankCash = 0 + 0 - 200k + 0 + 0 + 150k = -50k
    expect(fs.expectedTreasurerBankCash).toBe(-50000);
    // totalClubNetWorth = -50k (bank) + 0 (recv) + 500k (venue deposit) - 300k (member dep) - 150k (carry_over) - 150k (clearing) = -150k
    expect(fs.totalClubNetWorth).toBe(-150000);
  });

  it('Quỹ Giai đoạn 3: SHUTTLE_INVENTORY tự trừ tồn kho từ AD_HOC CLUB_FUND & DRINKING_EVENT_FUND tách riêng', () => {
    const ds = createTestDataset();
    ds.sessions = [];
    ds.attendance = [];
    ds.monthly_bills = [];
    ds.monthly_dues = [];
    ds.settlements = [];
    ds.fund_ledger = [];
    ds.settings.treasurer_member_id = 'MEM_001';

    // Mua 6 ống cầu (72 quả) hết 1.800.000đ (25k/quả) + Nạp Quỹ Liên hoan 500k
    const savePlan = planSaveMonthlyFundTransactions(
      ds,
      {
        month: '2026-12',
        transactions: [
          {
            id: 'FND_INV_1',
            date: '2026-12-01',
            type: 'EXPENSE',
            entry_type: 'EXPENSE',
            fund_id: 'SHUTTLE_INVENTORY',
            category: 'SHUTTLE_PURCHASE',
            amount: 1800000,
            shuttle_qty_delta: 72,
            note: 'Mua 6 ống cầu T12',
          },
          {
            id: 'FND_DRK_1',
            date: '2026-12-04',
            type: 'INCOME',
            entry_type: 'INCOME',
            fund_id: 'DRINKING_EVENT_FUND',
            category: 'DRINKING_SURPLUS',
            amount: 500000,
            note: 'Thu quỹ tất niên',
          },
        ],
      },
      'admin.demo@example.com'
    );
    let dsState = applyMutationPlanToDataset(ds, savePlan);

    // Đánh lẻ dùng 4 quả cầu Quỹ nhóm -> tồn kho phải tự giảm 72 - 4 = 68 quả
    const sesPlan = planCreateSession(
      dsState,
      {
        date: '2026-12-06',
        type: 'BADMINTON',
        title: 'Đánh lẻ trừ kho',
        totalAmount: 400000,
        billingMode: 'AD_HOC',
        payerId: 'MEM_002',
        attendeeIds: ['MEM_001', 'MEM_002', 'MEM_003', 'MEM_004'],
        courtAmount: 300000,
        shuttleQty: 4,
        shuttleAmount: 100000,
        otherAmount: 0,
        shuttleSource: 'CLUB_FUND',
      },
      'admin.demo@example.com'
    );
    dsState = applyMutationPlanToDataset(dsState, sesPlan);

    const dec = buildMonthlyBillData(dsState, '2026-12');
    const fs = dec.fundSummary!;
    expect(fs.shuttleInventoryCashNet).toBe(-1800000);
    expect(fs.shuttleInventoryQty).toBe(68);
    expect(fs.shuttleInventoryAvgPrice).toBe(25000);
    expect(fs.shuttleInventoryValue).toBe(68 * 25000);
    expect(fs.drinkingEventBalance).toBe(500000);
    // Quỹ Liên hoan & Kho cầu không lẫn vào carry_out Quỹ Sân
    expect(dec.bill.carry_out).toBe(100000);
    // expectedBank = 0 (operatingCashBalance) + 0 (reserve) + 0 (deposit) - 1800k (kho) + 500k (nhậu) = -1300k
    expect(fs.expectedTreasurerBankCash).toBe(-1300000);
  });

  it('Chính sách #1 & #2: planUpdateMonthlyBillChecklist chống trừ trùng khi mua cầu đầu tháng & MONTHLY trừ Kho cầu (10/12 cái)', () => {
    const ds = createTestDataset();
    ds.sessions = [];
    ds.attendance = [];
    ds.monthly_bills = [];
    ds.monthly_dues = [];
    ds.settlements = [];
    ds.fund_ledger = [];
    ds.settings.treasurer_member_id = 'MEM_001';
    ds.settings.shuttles_per_tube = 10;

    // Phát hành hóa đơn T12: 2.000k tiền sân + 4 ống cầu (300k/ống = 1.200k) -> tổng 3.200k cho 4 MAIN = 800k/người
    const issuePlan = planIssueMonthlyBill(
      ds,
      {
        month: '2026-12',
        estimate: 3200000,
        courtFee: 2000000,
        shuttleTubeQty: 4,
        shuttleTubePrice: 300000,
        shuttleTubeAmount: 1200000,
        memberIds: ['MEM_001', 'MEM_002', 'MEM_003', 'MEM_004'],
      },
      'admin.demo@example.com'
    );
    let dsState = applyMutationPlanToDataset(ds, issuePlan);

    // Đánh dấu 4/4 MAIN đã đóng đủ 3.200k
    for (const d of issuePlan.result.dues) {
      const p = planMarkDuePaid(dsState, { dueId: d.due_id, isPaid: true }, 'admin.demo@example.com');
      dsState = applyMutationPlanToDataset(dsState, p);
    }

    // Check 1: bật shuttleStockPurchased=true (chưa trả chủ sân) -> nhập 40 cái (4 ống × 10) & trừ 1.200k ở SHUTTLE_INVENTORY
    const stockCheckPlan = planUpdateMonthlyBillChecklist(
      dsState,
      { month: '2026-12', shuttleStockPurchased: true },
      'admin.demo@example.com'
    );
    dsState = applyMutationPlanToDataset(dsState, stockCheckPlan);
    let billData = buildMonthlyBillData(dsState, '2026-12');
    expect(billData.fundSummary?.shuttleInventoryQty).toBe(40);
    expect(billData.fundSummary?.shuttleInventoryCashNet).toBe(-1200000);
    expect(billData.bill.cash_balance).toBe(3200000); // Chưa bấm Đã trả chủ sân
    expect(billData.fundSummary?.expectedTreasurerBankCash).toBe(2000000); // 3.200k - 1.200k = 2.000k tiền sân giữ trả chủ sân

    // Check 2: bật venuePaid=true -> Ví 1 trừ đúng 2.000k tiền sân -> TK Ngân hàng = 0đ (khớp hoàn hảo, không trừ trùng 1.200k)
    const venueCheckPlan = planUpdateMonthlyBillChecklist(
      dsState,
      { month: '2026-12', venuePaid: true },
      'admin.demo@example.com'
    );
    dsState = applyMutationPlanToDataset(dsState, venueCheckPlan);
    billData = buildMonthlyBillData(dsState, '2026-12');
    expect(billData.bill.cash_balance).toBe(1200000); // 3.200k - 2.000k (tiền sân)
    expect(billData.fundSummary?.expectedTreasurerBankCash).toBe(0); // +1.200k - 1.200k = 0đ
    expect(billData.bill.carry_out).toBe(0);

    // Check 3: buổi cố định MONTHLY dùng 6 cái cầu từ Kho (CLUB_FUND) -> tồn kho giảm còn 40 - 6 = 34 cái
    const monthlySesPlan = planCreateSession(
      dsState,
      {
        date: '2026-12-08',
        type: 'BADMINTON',
        title: 'Buổi cố định T12',
        totalAmount: 0,
        billingMode: 'MONTHLY',
        attendeeIds: ['MEM_001', 'MEM_002'],
        shuttleQty: 6,
        shuttleSource: 'CLUB_FUND',
        costDetail: {
          courtLines: [],
          shuttlePrice: 30000,
          courtOverride: false,
          shuttleOverride: false,
          totalOverride: false,
          shuttleSource: 'CLUB_FUND',
          shuttleUnit: 'PIECE',
          shuttlesPerTube: 10,
        },
      },
      'admin.demo@example.com'
    );
    dsState = applyMutationPlanToDataset(dsState, monthlySesPlan);
    billData = buildMonthlyBillData(dsState, '2026-12');
    expect(billData.fundSummary?.shuttleInventoryQty).toBe(34);

    // Check 4: thành viên góp thêm 1 ống (10 cái) -> tồn kho tự cộng lên 44 cái
    const contribPlan = planSaveMonthlyContributions(
      dsState,
      {
        month: '2026-12',
        contributions: [
          {
            id: 'CNT_T12_1',
            member_id: 'MEM_002',
            tube_qty: 1,
            unit_price: 300000,
            contribution_timing: 'PREV_MONTH',
            settlement_mode: 'DEDUCT_NEXT_BILL',
          },
        ],
      },
      'admin.demo@example.com'
    );
    dsState = applyMutationPlanToDataset(dsState, contribPlan);
    billData = buildMonthlyBillData(dsState, '2026-12');
    expect(billData.fundSummary?.shuttleInventoryQty).toBe(44);

    // Check 5: Chốt tháng CLOSED vẫn không trừ trùng 1.200k cầu trong expectedTreasurerBankCash
    const closePlan = planCloseMonth(dsState, { month: '2026-12' }, 'admin.demo@example.com');
    dsState = applyMutationPlanToDataset(dsState, closePlan);
    const closedBillData = buildMonthlyBillData(dsState, '2026-12');
    expect(closedBillData.bill.status).toBe('CLOSED');
    expect(closedBillData.fundSummary?.expectedTreasurerBankCash).toBe(0);
    expect(closedBillData.bill.carry_out).toBe(0);
  });

  it('Quản lý Kho cầu chi tiết Ống + Cái: Góp lẻ (1 ống 3 cái), Xuất dùng (-5) & Chỉnh tay (+2) giữ nguyên timestamp và ghi chú', () => {
    let dsState = createTestDataset();
    dsState.monthly_bills = [];
    dsState.monthly_dues = [];
    dsState.fund_ledger = [];
    dsState.sessions = [];
    dsState.attendance = [];
    dsState.settings = {
      ...dsState.settings,
      shuttles_per_tube: 12,
      shuttle_price: 25000,
    };

    // 1. Thành viên góp 1 ống 3 cái (15 cái = 1.25 ống) kèm created_at & ghi chú chi tiết
    const contribPlan = planSaveMonthlyContributions(
      dsState,
      {
        month: '2026-12',
        contributions: [
          {
            id: 'CNT_MIX_1',
            member_id: 'MEM_002',
            member_name: 'Tuấn',
            tube_qty: 1.25,
            unit_price: 300000,
            amount: 375000,
            contribution_timing: 'PREV_MONTH',
            settlement_mode: 'DEDUCT_NEXT_BILL',
            note: '[Góp cầu (trừ T.sau) · 02/12 11:30 · Tuấn] Góp 1 ống 3 cái Hải Yến',
            created_at: '2026-12-02T11:30:00+07:00',
          },
        ],
      },
      'admin.demo@example.com'
    );
    dsState = applyMutationPlanToDataset(dsState, contribPlan);

    // 2. Xuất / Đã sử dụng 5 cái + Chỉnh tay tăng 2 cái (tổng biến động ledger: -5 + 2 = -3 cái)
    const txPlan = planSaveMonthlyFundTransactions(
      dsState,
      {
        month: '2026-12',
        transactions: [
          {
            id: 'FND_OUT_1',
            date: '2026-12-02',
            type: 'EXPENSE',
            entry_type: 'ADJUSTMENT',
            fund_id: 'SHUTTLE_INVENTORY',
            category: 'SHUTTLE_USAGE',
            amount: 0,
            shuttle_qty_delta: -5,
            member_id: 'MEM_001',
            note: '[Xuất / Đã dùng · 02/12 19:00 · Thảo] Mang 5 quả đánh giao lưu',
            created_at: '2026-12-02T19:00:00+07:00',
          },
          {
            id: 'FND_ADJ_1',
            date: '2026-12-02',
            type: 'INCOME',
            entry_type: 'ADJUSTMENT',
            fund_id: 'SHUTTLE_INVENTORY',
            category: 'SHUTTLE_USAGE',
            amount: 0,
            shuttle_qty_delta: 2,
            member_id: 'MEM_002',
            note: '[Chỉnh tay tồn · 02/12 21:00 · Tuấn] Tìm thấy 2 quả còn mới trong túi',
            created_at: '2026-12-02T21:00:00+07:00',
          },
        ],
      },
      'admin.demo@example.com'
    );
    dsState = applyMutationPlanToDataset(dsState, txPlan);

    const billData = buildMonthlyBillData(dsState, '2026-12');
    // 15 (góp) - 5 (xuất) + 2 (chỉnh tăng) = 12 cái (đúng 1 ống)
    expect(billData.fundSummary?.shuttleInventoryQty).toBe(12);
    expect(billData.contributions?.[0].created_at).toBe('2026-12-02T11:30:00+07:00');
    expect(billData.contributions?.[0].note).toContain('Góp 1 ống 3 cái');
    expect(billData.fundTransactions).toHaveLength(2);
    expect(billData.fundTransactions?.[0].member_id).toBe('MEM_001');
    expect(billData.fundTransactions?.[0].created_at).toBe('2026-12-02T19:00:00+07:00');
    expect(billData.fundTransactions?.[1].shuttle_qty_delta).toBe(2);
  });

  it('FIFO Kho cầu tách riêng giá từng lô: hết 2 ống 240k và còn nguyên 6 ống 310k = 1.860.000đ', () => {
    const ds = createTestDataset();
    ds.sessions = [];
    ds.attendance = [];
    ds.session_items = [];
    ds.monthly_bills = [];
    ds.monthly_dues = [];
    ds.settlements = [];
    ds.fund_ledger = [
      {
        entry_id: 'FLG_LOT_OLD',
        date: '2026-11-05',
        month: '2026-11',
        fund_id: 'SHUTTLE_INVENTORY',
        entry_type: 'EXPENSE',
        category: 'SHUTTLE_PURCHASE',
        amount: 480000,
        transfer_group_id: '',
        ref_month: '',
        shuttle_qty_delta: 24,
        shuttle_unit_price: 20000,
        note: 'Mua 2 ống lô cũ 240k/ống',
        created_by: 'admin.demo@example.com',
        created_at: '2026-11-05T10:00:00+07:00',
        updated_at: '2026-11-05T10:00:00+07:00',
      },
      {
        entry_id: 'FLG_LOT_NEW',
        date: '2026-12-01',
        month: '2026-12',
        fund_id: 'SHUTTLE_INVENTORY',
        entry_type: 'EXPENSE',
        category: 'SHUTTLE_PURCHASE',
        amount: 1860000,
        transfer_group_id: '',
        ref_month: '',
        shuttle_qty_delta: 72,
        shuttle_unit_price: 25833,
        note: 'Mua 6 ống lô mới 310k/ống',
        created_by: 'admin.demo@example.com',
        created_at: '2026-12-01T10:00:00+07:00',
        updated_at: '2026-12-01T10:00:00+07:00',
      },
    ];

    const sessionPlan = planCreateSession(
      ds,
      {
        date: '2026-11-20',
        type: 'BADMINTON',
        title: 'Buổi tiêu thụ hết lô 240k',
        billingMode: 'MONTHLY',
        totalAmount: 200000,
        attendeeIds: ['MEM_001', 'MEM_002'],
        payerId: 'MEM_001',
        shuttleQty: 24,
        shuttleSource: 'CLUB_FUND',
        courtAmount: 200000,
        costDetail: {
          courtLines: [],
          shuttlePrice: 20000,
          courtOverride: false,
          shuttleOverride: false,
          totalOverride: false,
          shuttleSource: 'CLUB_FUND',
          shuttleUnit: 'PIECE',
          shuttlesPerTube: 12,
        },
      },
      'admin.demo@example.com'
    );
    const nextDs = applyMutationPlanToDataset(ds, sessionPlan);
    const billData = buildMonthlyBillData(nextDs, '2026-12');

    expect(billData.fundSummary?.shuttleInventoryQty).toBe(72);
    expect(billData.fundSummary?.shuttleInventoryValue).toBe(1860000);
    const lots = billData.fundSummary?.shuttleInventoryLots || [];
    expect(lots).toHaveLength(2);
    expect(lots[0].lotId).toBe('FLG_LOT_OLD');
    expect(lots[0].remainingQty).toBe(0);
    expect(lots[0].usages.length).toBeGreaterThan(0);
    expect(lots[1].lotId).toBe('FLG_LOT_NEW');
    expect(lots[1].remainingQty).toBe(72);
    expect(lots[1].remainingValue).toBe(1860000);
  });

  it('planResetAccounting (FULL_GOLIVE) xóa sổ demo, giữ thành viên/cài đặt và mở sổ sạch 2027-01', () => {
    const ds = createTestDataset();
    const origMemberCount = ds.members.length;
    const origEditorCount = ds.editors.length;

    const resetPlan = planResetAccounting(
      ds,
      {
        mode: 'FULL_GOLIVE',
        includeSchedule: true,
        openingDate: '2027-01-01',
        openingOperatingCash: 500000,
        openingReserveBalance: 1200000,
        openingDrinkingBalance: 300000,
        openingShuttleTubes: 6,
        openingShuttlePieces: 0,
        openingShuttleTubePrice: 310000,
        openingShuttleDeductCash: false,
      },
      'admin.demo@example.com',
      'ADMIN'
    );
    const nextDs = applyMutationPlanToDataset(ds, resetPlan);

    expect(nextDs.members).toHaveLength(origMemberCount);
    expect(nextDs.editors).toHaveLength(origEditorCount);
    expect(nextDs.settings.club_name).toBe(ds.settings.club_name);
    expect(nextDs.sessions).toHaveLength(0);
    expect(nextDs.attendance).toHaveLength(0);
    expect(nextDs.settlements).toHaveLength(0);
    expect(nextDs.monthly_dues).toHaveLength(0);
    expect(nextDs.schedule).toHaveLength(0);

    const jan2027 = buildMonthlyBillData(nextDs, '2027-01');
    expect(jan2027.bill.carry_in).toBe(500000);
    expect(jan2027.fundSummary?.reserveBalance).toBe(1200000);
    expect(jan2027.fundSummary?.drinkingEventBalance).toBe(300000);
    expect(jan2027.fundSummary?.shuttleInventoryQty).toBe(72);
    expect(jan2027.fundSummary?.shuttleInventoryCashNet).toBe(0);
    expect(jan2027.fundSummary?.shuttleInventoryValue).toBeGreaterThan(0);
  });

  it('planResetAccounting chặn EDITOR và BY_PERIOD tách đúng phạm vi Ngày vs Tháng', () => {
    const ds = createTestDataset();
    expect(() =>
      planResetAccounting(
        ds,
        { mode: 'FULL_GOLIVE', openingDate: '2027-01-01' },
        'editor@example.com',
        'EDITOR'
      )
    ).toThrow(/FORBIDDEN/);

    const sampleDate = ds.sessions[0]?.date || '2026-11-23';
    const sampleMonth = sampleDate.slice(0, 7);

    // Xóa 1 Ngày: không xóa monthly_bills & monthly_dues của tháng đó
    const dayTargets = computeResetTargetIds(ds, {
      mode: 'BY_PERIOD',
      startDate: sampleDate,
      endDate: sampleDate,
      includeSchedule: false,
    });
    expect(dayTargets.sessions.length).toBeGreaterThan(0);
    expect(dayTargets.monthly_bills).toHaveLength(0);
    expect(dayTargets.monthly_dues).toHaveLength(0);

    // Xóa trọn Tháng: xóa luôn monthly_bills & monthly_dues thuộc tháng đó
    const monthTargets = computeResetTargetIds(ds, {
      mode: 'BY_PERIOD',
      startDate: `${sampleMonth}-01`,
      endDate: `${sampleMonth}-31`,
      includeSchedule: true,
    });
    expect(monthTargets.monthly_bills).toContain(sampleMonth);
  });

  it('ManualDebt: không double-count tiền mặt khi chưa thu, ghi nhận sổ quỹ khi thu & hoàn tác sạch', () => {
    let ds = createTestDataset();
    ds.manual_debts = [];
    const billBefore = buildMonthlyBillData(ds, '2026-11');
    const netWorthBefore = billBefore.fundSummary!.totalClubNetWorth;
    const cashBefore = billBefore.fundSummary!.expectedTreasurerBankCash;

    // 1. Tạo khoản nợ tùy chỉnh vào Quỹ Vận hành CLB
    const upsertPlan = planUpsertManualDebt(
      ds,
      {
        date: '2026-11-28',
        memberId: 'MEM_002',
        title: 'Dư nợ Excel đầu kỳ',
        targetType: 'CLUB_FUND',
        fundId: 'OPERATING_FUND',
        direction: 'DEBTOR_OWES',
        amount: 120000,
        note: 'Dòng 5 Excel',
      },
      'admin.demo@example.com'
    );
    ds = applyMutationPlanToDataset(ds, upsertPlan);

    // Chưa thu -> không đổi expectedTreasurerBankCash, tăng receivables và net worth thêm 120k
    const debtsAfterCreate = buildDebtsData(ds);
    expect(debtsAfterCreate.manual?.items).toHaveLength(1);
    expect(debtsAfterCreate.manual?.totalMemberOwes).toBe(120000);
    const billAfterCreate = buildMonthlyBillData(ds, '2026-11');
    expect(billAfterCreate.fundSummary!.expectedTreasurerBankCash).toBe(cashBefore);
    expect(billAfterCreate.fundSummary!.totalClubNetWorth).toBe(netWorthBefore + 120000);

    // 2. Đánh dấu đã thu -> tạo Settlement (MDB:) + FundLedgerEntry (FLG_MDB_), giữ nguyên totalClubNetWorth
    const debtId = upsertPlan.result.debt.debt_id;
    const payPlan = planMarkManualDebtPaid(
      ds,
      { debtId, isPaid: true, method: 'VIETQR', paidDate: '2026-11-29' },
      'admin.demo@example.com'
    );
    ds = applyMutationPlanToDataset(ds, payPlan);

    const billAfterPay = buildMonthlyBillData(ds, '2026-11');
    expect(billAfterPay.fundSummary!.expectedTreasurerBankCash).toBe(cashBefore + 120000);
    expect(billAfterPay.fundSummary!.totalClubNetWorth).toBe(netWorthBefore + 120000);
    expect(buildDebtsData(ds).manual?.items).toHaveLength(0);
    expect(buildDebtsData(ds).manual?.recentSettlements).toHaveLength(1);

    // 3. Hoàn tác settlement -> xóa bút toán quỹ, trả về nợ chưa thu
    const undoPlan = planUndoSettlement(ds, payPlan.result.debt.settlement_id);
    ds = applyMutationPlanToDataset(ds, undoPlan);
    expect(buildDebtsData(ds).manual?.items).toHaveLength(1);
    expect(buildMonthlyBillData(ds, '2026-11').fundSummary!.expectedTreasurerBankCash).toBe(cashBefore);

    // 4. Xóa khoản nợ thủ công
    const delPlan = planDeleteManualDebt(ds, debtId);
    ds = applyMutationPlanToDataset(ds, delPlan);
    expect(ds.manual_debts).toHaveLength(0);
  });

  it('updateMonthlyDue, deleteMonthlyDue & updateAttendanceDebt cập nhật đúng số tiền và auto-balance', () => {
    let ds = createTestDataset();
    const firstDue = ds.monthly_dues.find((d) => !d.is_paid)!;
    const updDuePlan = planUpdateMonthlyDue(
      ds,
      { dueId: firstDue.due_id, amount: firstDue.amount + 50000, creditNote: 'Khớp Excel' },
      'admin.demo@example.com'
    );
    ds = applyMutationPlanToDataset(ds, updDuePlan);
    expect(ds.monthly_dues.find((d) => d.due_id === firstDue.due_id)?.amount).toBe(
      firstDue.amount + 50000
    );

    const drinkingSession = ds.sessions.find((s) => s.type === 'DRINKING')!;
    const drinkingAtts = ds.attendance.filter(
      (a) => a.session_id === drinkingSession.session_id && !a.is_paid
    );
    if (drinkingAtts.length >= 2) {
      const targetAtt = drinkingAtts[0];
      const updDrinkPlan = planUpdateAttendanceDebt(ds, {
        attendanceId: targetAtt.attendance_id,
        netAmount: (targetAtt.net_amount ?? 0) + 30000,
        autoBalanceCreditor: true,
      });
      ds = applyMutationPlanToDataset(ds, updDrinkPlan);
      const sumNet = ds.attendance
        .filter((a) => a.session_id === drinkingSession.session_id)
        .reduce((sum, a) => sum + (a.net_amount ?? 0), 0);
      expect(sumNet).toBe(0);
    }

    const delDuePlan = planDeleteMonthlyDue(ds, firstDue.due_id);
    ds = applyMutationPlanToDataset(ds, delDuePlan);
    expect(ds.monthly_dues.some((d) => d.due_id === firstDue.due_id)).toBe(false);

    // Kiểm tra buildScheduleBundleData cho MEMBER (không kèm sessions) vs EDITOR (kèm sessions)
    const memberBundle = buildScheduleBundleData(ds, '2026-11', false);
    expect(memberBundle.schedule.month).toBe('2026-11');
    expect(memberBundle.bootstrap.members.length).toBeGreaterThan(0);
    expect(memberBundle.sessions).toEqual([]);

    const editorBundle = buildScheduleBundleData(ds, '2026-11', true);
    expect(editorBundle.sessions!.length).toBe(ds.sessions.length);
  });

  it('buildDebtsData trả đầy đủ paidMonthlyDues, manual.paidItems, recentSettlements và sửa/hoàn tác paidAt cho cầu tháng', () => {
    let ds = createTestDataset();
    ds.manual_debts = [];

    // Đảm bảo có ít nhất 1 cầu tháng đã đóng & test update paidAt / isPaid: false
    const due = ds.monthly_dues[0];
    const markPaidPlan = planMarkDuePaid(ds, { dueId: due.due_id, isPaid: true }, 'admin@test.com');
    ds = applyMutationPlanToDataset(ds, markPaidPlan);

    // Sửa trực tiếp số tiền và ngày đóng trên khoản đã đóng
    const editPaidPlan = planUpdateMonthlyDue(
      ds,
      {
        dueId: due.due_id,
        amount: 275000,
        paidAt: '2026-11-18',
        creditNote: 'Đã điều chỉnh khớp Excel',
      },
      'admin@test.com'
    );
    ds = applyMutationPlanToDataset(ds, editPaidPlan);

    // Thêm >30 settlement để kiểm tra không bị cắt .slice(0, 30)
    const extraSettlements = Array.from({ length: 35 }, (_, idx) => ({
      settlement_id: `SET_HIST_${idx}`,
      from_member_id: 'MEM_002',
      to_member_id: 'MEM_001',
      amount: 10000 + idx * 1000,
      settled_at: `2026-10-${String((idx % 28) + 1).padStart(2, '0')}T10:00:00+07:00`,
      method: 'CASH' as const,
      category: 'BADMINTON' as const,
      source_attendance_ids: '',
      source_ledger_ids: '',
      is_reconciled: true,
      transfer_content: '',
      note: '',
      confirmed_by: 'admin@test.com',
    }));
    ds.settlements = [...ds.settlements, ...extraSettlements];

    // Thêm 1 manual debt đã thu để kiểm tra manual.paidItems
    const mPlan = planUpsertManualDebt(
      ds,
      {
        date: '2026-11-12',
        memberId: 'MEM_002',
        title: 'Bù tiền quỹ sân cũ',
        targetType: 'CLUB_FUND',
        fundId: 'OPERATING_FUND',
        direction: 'DEBTOR_OWES',
        amount: 60000,
      },
      'admin@test.com'
    );
    ds = applyMutationPlanToDataset(ds, mPlan);
    ds = applyMutationPlanToDataset(
      ds,
      planMarkManualDebtPaid(
        ds,
        { debtId: mPlan.result.debt.debt_id, isPaid: true, method: 'CASH', paidDate: '2026-11-15' },
        'admin@test.com'
      )
    );

    const debts = buildDebtsData(ds);
    const paidDueEntry = debts.badminton.paidMonthlyDues?.find((d) => d.due_id === due.due_id);
    expect(paidDueEntry).toBeDefined();
    expect(paidDueEntry?.amount).toBe(275000);
    expect(paidDueEntry?.paid_at.startsWith('2026-11-18')).toBe(true);
    expect(paidDueEntry?.credit_note).toBe('Đã điều chỉnh khớp Excel');
    expect(debts.badminton.recentSettlements!.length).toBeGreaterThanOrEqual(35);
    expect(debts.manual?.paidItems?.some((m) => m.debt_id === mPlan.result.debt.debt_id)).toBe(true);

    // Hoàn tác cầu tháng đã đóng về chưa đóng
    const undoPaidPlan = planUpdateMonthlyDue(
      ds,
      { dueId: due.due_id, amount: 275000, isPaid: false },
      'admin@test.com'
    );
    ds = applyMutationPlanToDataset(ds, undoPaidPlan);
    const debtsAfterUndo = buildDebtsData(ds);
    expect(debtsAfterUndo.badminton.paidMonthlyDues?.some((d) => d.due_id === due.due_id)).toBe(false);
    expect(debtsAfterUndo.badminton.monthlyDues.some((d) => d.due_id === due.due_id)).toBe(true);
  });

  it('planUpdateAttendanceDebt với isPaid: false hoàn tác được khoản đã thu ngay (settlement_id rỗng) về chưa thu', () => {
    let ds = createTestDataset();

    // Tạo buổi cầu với khách vãng lai đã đóng ngay tại chỗ (paidImmediately: true -> settlement_id rỗng)
    const sessionPlan = planCreateSession(
      ds,
      {
        type: 'BADMINTON',
        date: '2026-11-20',
        title: 'Test buổi hoàn tác nhanh',
        totalAmount: 200000,
        attendeeIds: ['MEM_001'],
        new_guests: [{ name: 'Khách Vãng Lai Test Undo', paidImmediately: true }],
      },
      'admin@test.com'
    );
    ds = applyMutationPlanToDataset(ds, sessionPlan);
    const guestId = sessionPlan.result.createdMembers[0].member_id;
    const createdAtt = ds.attendance.find(
      (a) => a.session_id === sessionPlan.result.session.session_id && a.member_id === guestId
    )!;
    expect(createdAtt).toBeDefined();
    expect(createdAtt.is_paid).toBe(true);
    expect(createdAtt.settlement_id).toBe('');

    const debtsBefore = buildDebtsData(ds);
    expect(debtsBefore.badminton.guestDues.some((g) => g.attendance_id === createdAtt.attendance_id)).toBe(false);

    // Hoàn tác trạng thái đã đóng trực tiếp từ chi tiết buổi
    const undoPlan = planUpdateAttendanceDebt(ds, {
      attendanceId: createdAtt.attendance_id,
      isPaid: false,
    });
    ds = applyMutationPlanToDataset(ds, undoPlan);

    const updatedAtt = ds.attendance.find((a) => a.attendance_id === createdAtt.attendance_id)!;
    expect(updatedAtt.is_paid).toBe(false);
    expect(updatedAtt.paid_at).toBe('');

    const debtsAfter = buildDebtsData(ds);
    expect(debtsAfter.badminton.guestDues.some((g) => g.attendance_id === createdAtt.attendance_id)).toBe(true);
  });
});
