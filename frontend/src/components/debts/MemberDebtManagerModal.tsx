import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  ChevronDown,
  ChevronUp,
  Edit3,
  Loader2,
  Plus,
  RotateCcw,
  Trash2,
  UserCog,
  Wallet,
  X,
} from 'lucide-react';
import type {
  BadmintonMonthlyDueItem,
  FundAccountId,
  ManualDebtDirection,
  ManualDebtItem,
  ManualDebtTargetType,
  Member,
  SeparatedDebtsData,
  Session,
  Settlement,
} from '../../types';
import { useAuth } from '../../contexts/AuthContext';
import { useToast } from '../../contexts/ToastContext';
import {
  deleteManualDebt,
  deleteMonthlyDue,
  markDuePaid,
  markManualDebtPaid,
  undoSettlement,
  updateAttendanceDebt,
  updateMonthlyDue,
  upsertManualDebt,
} from '../../services/api';
import { formatShortDateVN, getTodayDateStr } from '../../utils/dateFilters';
import { formatVND } from '../../utils/vietqr';

export const FUND_LABELS: Record<FundAccountId, string> = {
  OPERATING_FUND: '1. Quỹ Sân tháng (Vận hành)',
  RESERVE_FUND: '2. Quỹ Dự phòng CLB',
  DEPOSIT_FUND: '3. Quỹ Tiền cọc / Hoàn cọc',
  SHUTTLE_INVENTORY: '4. Quỹ Kho cầu CLB',
  DRINKING_EVENT_FUND: '5. Quỹ Nhậu / Tiệc CLB',
};

const QUICK_TITLES = [
  'Dư nợ đầu kỳ Excel',
  'Nợ tiền quỹ sân còn thiếu',
  'Nợ tiền nhậu cũ',
  'Phạt / Bù sân',
  'Hoàn tiền góp quỹ',
];

export interface MemberDebtManagerModalProps {
  isOpen: boolean;
  initialMemberId?: string;
  initialTab?: 'OVERVIEW' | 'CREATE_MANUAL';
  initialEditingManualDebt?: ManualDebtItem | null;
  members: Member[];
  debts: SeparatedDebtsData | null;
  sessions: Session[];
  treasurerMemberId: string;
  onClose: () => void;
  onSuccess: () => Promise<void>;
}

export default function MemberDebtManagerModal({
  isOpen,
  initialMemberId,
  initialTab = 'OVERVIEW',
  initialEditingManualDebt = null,
  members,
  debts,
  sessions,
  treasurerMemberId,
  onClose,
  onSuccess,
}: MemberDebtManagerModalProps) {
  const { idToken, handleApiError } = useAuth();
  const toast = useToast();

  const sortedMembers = useMemo(() => {
    const active = members.filter((m) => m.is_active);
    const list = active.length > 0 ? active : members;
    return [...list].sort((a, b) => a.name.localeCompare(b.name, 'vi'));
  }, [members]);

  const membersMap = useMemo(() => {
    const map = new Map<string, Member>();
    for (const m of members) map.set(m.member_id, m);
    return map;
  }, [members]);

  const sessionsMap = useMemo(() => {
    const map = new Map<string, Session>();
    for (const s of sessions) map.set(s.session_id, s);
    return map;
  }, [sessions]);

  const defaultMemberId =
    initialEditingManualDebt?.member_id ||
    initialMemberId ||
    sortedMembers[0]?.member_id ||
    '';

  const [selectedMemberId, setSelectedMemberId] = useState<string>(defaultMemberId);
  const [modalTab, setModalTab] = useState<'OVERVIEW' | 'CREATE_MANUAL'>(initialTab);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [showPaidHistory, setShowPaidHistory] = useState<boolean>(false);

  // Inline edit: [1] Monthly due
  const [editingDueId, setEditingDueId] = useState<string | null>(null);
  const [dueAmountStr, setDueAmountStr] = useState<string>('');
  const [dueCreditNote, setDueCreditNote] = useState<string>('');

  // Inline edit: [2] Guest / Adhoc attendance
  const [editingBadmintonAttId, setEditingBadmintonAttId] = useState<string | null>(null);
  const [badmintonAmountStr, setBadmintonAmountStr] = useState<string>('');
  const [badmintonDateStr, setBadmintonDateStr] = useState<string>('');
  const [badmintonCreditorId, setBadmintonCreditorId] = useState<string>('');

  // Inline edit: [3] Drinking attendance
  const [editingDrinkingAttId, setEditingDrinkingAttId] = useState<string | null>(null);
  const [drinkingNetStr, setDrinkingNetStr] = useState<string>('');
  const [drinkingNoteStr, setDrinkingNoteStr] = useState<string>('');
  const [autoBalanceCreditor, setAutoBalanceCreditor] = useState<boolean>(true);

  // Create / Edit: [4] Manual debt form
  const [editingDebtId, setEditingDebtId] = useState<string | null>(null);
  const [formMemberId, setFormMemberId] = useState<string>(defaultMemberId);
  const [formDate, setFormDate] = useState<string>(() => getTodayDateStr());
  const [formTitle, setFormTitle] = useState<string>('');
  const [formTargetType, setFormTargetType] = useState<ManualDebtTargetType>('CLUB_FUND');
  const [formFundId, setFormFundId] = useState<FundAccountId>('OPERATING_FUND');
  const [formCreditorId, setFormCreditorId] = useState<string>(
    treasurerMemberId || sortedMembers[0]?.member_id || ''
  );
  const [formDirection, setFormDirection] = useState<ManualDebtDirection>('DEBTOR_OWES');
  const [formAmountStr, setFormAmountStr] = useState<string>('');
  const [formNote, setFormNote] = useState<string>('');

  useEffect(() => {
    if (!isOpen) return;
    const nextMember =
      initialEditingManualDebt?.member_id ||
      initialMemberId ||
      sortedMembers[0]?.member_id ||
      '';
    setSelectedMemberId(nextMember);
    setModalTab(initialEditingManualDebt ? 'CREATE_MANUAL' : initialTab);
    setShowPaidHistory(false);
    setEditingDueId(null);
    setEditingBadmintonAttId(null);
    setEditingDrinkingAttId(null);

    if (initialEditingManualDebt) {
      setEditingDebtId(initialEditingManualDebt.debt_id);
      setFormMemberId(initialEditingManualDebt.member_id);
      setFormDate(initialEditingManualDebt.date || getTodayDateStr());
      setFormTitle(initialEditingManualDebt.title || '');
      setFormTargetType(initialEditingManualDebt.target_type || 'CLUB_FUND');
      setFormFundId(
        (initialEditingManualDebt.fund_id as FundAccountId) || 'OPERATING_FUND'
      );
      setFormCreditorId(
        initialEditingManualDebt.creditor_id ||
          treasurerMemberId ||
          sortedMembers[0]?.member_id ||
          ''
      );
      setFormDirection(initialEditingManualDebt.direction || 'DEBTOR_OWES');
      setFormAmountStr(String(Math.round(initialEditingManualDebt.amount || 0)));
      setFormNote(initialEditingManualDebt.note || '');
    } else {
      setEditingDebtId(null);
      setFormMemberId(nextMember);
      setFormDate(getTodayDateStr());
      setFormTitle('');
      setFormTargetType('CLUB_FUND');
      setFormFundId('OPERATING_FUND');
      setFormCreditorId(treasurerMemberId || sortedMembers[0]?.member_id || '');
      setFormDirection('DEBTOR_OWES');
      setFormAmountStr('');
      setFormNote('');
    }
  }, [isOpen, initialMemberId, initialTab, initialEditingManualDebt, sortedMembers, treasurerMemberId]);

  const memberMonthlyDues = useMemo(
    () =>
      (debts?.badminton.monthlyDues || []).filter(
        (d) => d.member_id === selectedMemberId && !d.is_paid
      ),
    [debts, selectedMemberId]
  );

  const memberGuestDues = useMemo(
    () =>
      (debts?.badminton.guestDues || []).filter((g) => g.member_id === selectedMemberId),
    [debts, selectedMemberId]
  );

  const memberAdhocDues = useMemo(
    () =>
      (debts?.badminton.adhocDues || []).filter((a) => a.member_id === selectedMemberId),
    [debts, selectedMemberId]
  );

  const memberAdhocReceivables = useMemo(
    () =>
      (debts?.badminton.adhocDues || []).filter((a) => a.creditor_id === selectedMemberId),
    [debts, selectedMemberId]
  );

  const memberDrinkingAtts = useMemo(
    () =>
      (debts?.drinking.unpaidAttendances || []).filter(
        (a) => a.member_id === selectedMemberId && !a.is_paid
      ),
    [debts, selectedMemberId]
  );

  const memberManualDebts = useMemo(
    () =>
      (debts?.manual?.items || []).filter(
        (d) => d.member_id === selectedMemberId || d.creditor_id === selectedMemberId
      ),
    [debts, selectedMemberId]
  );

  const memberPaidMonthlyDues = useMemo(
    () =>
      (debts?.badminton.paidMonthlyDues || []).filter(
        (d) => d.member_id === selectedMemberId
      ),
    [debts, selectedMemberId]
  );

  const memberRecentSettlements = useMemo(() => {
    const groups: Array<{ categoryLabel: string; list: Settlement[] }> = [
      { categoryLabel: 'Cầu lông', list: debts?.badminton.recentSettlements || [] },
      { categoryLabel: 'Ăn nhậu', list: debts?.drinking.recentSettlements || [] },
      { categoryLabel: 'Quỹ khác', list: debts?.manual?.recentSettlements || [] },
    ];
    const seen = new Set<string>();
    const combined: Array<{ categoryLabel: string; settlement: Settlement }> = [];
    for (const g of groups) {
      for (const s of g.list) {
        if (seen.has(s.settlement_id)) continue;
        if (s.from_member_id !== selectedMemberId && s.to_member_id !== selectedMemberId) continue;
        seen.add(s.settlement_id);
        combined.push({ categoryLabel: g.categoryLabel, settlement: s });
      }
    }
    combined.sort((a, b) =>
      String(b.settlement.settled_at || '').localeCompare(String(a.settlement.settled_at || ''))
    );
    return combined;
  }, [debts, selectedMemberId]);

  const memberPaidManualStandalone = useMemo(
    () =>
      (debts?.manual?.paidItems || []).filter(
        (d) =>
          (d.member_id === selectedMemberId || d.creditor_id === selectedMemberId) &&
          !d.settlement_id
      ),
    [debts, selectedMemberId]
  );

  const paidHistoryCount =
    memberPaidMonthlyDues.length + memberRecentSettlements.length + memberPaidManualStandalone.length;

  const memberSummary = useMemo(() => {
    const col1 = memberMonthlyDues.reduce((sum, d) => sum + d.amount, 0);
    const col2 =
      memberGuestDues.reduce((sum, g) => sum + g.amount, 0) +
      memberAdhocDues.reduce((sum, a) => sum + a.amount, 0) -
      memberAdhocReceivables.reduce((sum, a) => sum + a.amount, 0);
    const col3 = memberDrinkingAtts.reduce(
      (sum, a) => sum + (a.net_amount ?? a.fee_amount ?? 0),
      0
    );
    const col4 = (debts?.manual?.items || []).reduce((sum, d) => {
      if (d.member_id === selectedMemberId) {
        return sum + (d.direction === 'CREDITOR_OWES' ? -d.amount : d.amount);
      }
      if (d.creditor_id === selectedMemberId && d.target_type === 'MEMBER') {
        return sum + (d.direction === 'CREDITOR_OWES' ? d.amount : -d.amount);
      }
      return sum;
    }, 0);
    return { col1, col2, col3, col4, total: col1 + col2 + col3 + col4 };
  }, [
    memberMonthlyDues,
    memberGuestDues,
    memberAdhocDues,
    memberAdhocReceivables,
    memberDrinkingAtts,
    debts,
    selectedMemberId,
  ]);

  // Cảnh báo trùng khi tạo/sửa khoản nợ thủ công
  const duplicateWarnings = useMemo(() => {
    if (modalTab !== 'CREATE_MANUAL' || !formMemberId) return [];
    const parsedAmount = Math.round(Number(formAmountStr) || 0);
    const warnings: string[] = [];

    for (const d of debts?.badminton.monthlyDues || []) {
      if (d.member_id !== formMemberId || d.is_paid) continue;
      if (parsedAmount > 0 && Math.abs(d.amount - parsedAmount) < 1) {
        warnings.push(`Cầu tháng ${d.month}: ${formatVND(d.amount)}`);
      }
    }
    for (const g of debts?.badminton.guestDues || []) {
      if (g.member_id !== formMemberId) continue;
      if (
        g.session_date === formDate ||
        (parsedAmount > 0 && Math.abs(g.amount - parsedAmount) < 1)
      ) {
        warnings.push(
          `Vãng lai ${formatShortDateVN(g.session_date)} (${g.session_title}): ${formatVND(g.amount)}`
        );
      }
    }
    for (const a of debts?.badminton.adhocDues || []) {
      if (a.member_id !== formMemberId) continue;
      if (
        a.session_date === formDate ||
        (parsedAmount > 0 && Math.abs(a.amount - parsedAmount) < 1)
      ) {
        warnings.push(
          `Cầu phát sinh ${formatShortDateVN(a.session_date)} (${a.session_title}): ${formatVND(a.amount)}`
        );
      }
    }
    for (const a of debts?.drinking.unpaidAttendances || []) {
      if (a.member_id !== formMemberId || a.is_paid) continue;
      const sess = sessionsMap.get(a.session_id);
      const val = Math.abs(a.net_amount ?? a.fee_amount ?? 0);
      if (
        (sess && sess.date === formDate) ||
        (parsedAmount > 0 && Math.abs(val - parsedAmount) < 1)
      ) {
        warnings.push(
          `Ăn nhậu ${sess ? formatShortDateVN(sess.date) : ''} (${sess?.title || a.session_id}): ${formatVND(val)}`
        );
      }
    }
    for (const m of debts?.manual?.items || []) {
      if (m.debt_id === editingDebtId) continue;
      if (m.member_id !== formMemberId) continue;
      if (
        m.date === formDate ||
        (parsedAmount > 0 && Math.abs(m.amount - parsedAmount) < 1)
      ) {
        warnings.push(
          `Khoản tùy chỉnh "${m.title}" (${formatShortDateVN(m.date)}): ${formatVND(m.amount)}`
        );
      }
    }
    return warnings;
  }, [modalTab, formMemberId, formDate, formAmountStr, debts, sessionsMap, editingDebtId]);

  if (!isOpen) return null;

  const handleSaveMonthlyDue = async (dueId: string) => {
    if (!idToken || busyKey) return;
    const amount = Math.round(Number(dueAmountStr));
    if (!Number.isFinite(amount) || amount < 0) {
      toast.error('Số tiền cầu tháng phải lớn hơn hoặc bằng 0.');
      return;
    }
    setBusyKey(`due-save-${dueId}`);
    try {
      await updateMonthlyDue(idToken, {
        dueId,
        amount,
        creditNote: dueCreditNote.trim(),
      });
      await onSuccess();
      setEditingDueId(null);
      toast.success('Đã cập nhật khoản cầu tháng.');
    } catch (err) {
      handleApiError(err);
    } finally {
      setBusyKey(null);
    }
  };

  const handleDeleteMonthlyDue = async (dueId: string, monthLabel: string) => {
    if (!idToken || busyKey) return;
    if (
      !window.confirm(
        `Xóa hóa đơn cầu tháng ${monthLabel} của ${membersMap.get(selectedMemberId)?.name || selectedMemberId}?`
      )
    ) {
      return;
    }
    setBusyKey(`due-del-${dueId}`);
    try {
      await deleteMonthlyDue(idToken, dueId);
      await onSuccess();
      setEditingDueId(null);
      toast.success('Đã xóa hóa đơn cầu tháng.');
    } catch (err) {
      handleApiError(err);
    } finally {
      setBusyKey(null);
    }
  };

  const handleSaveBadmintonAtt = async (attendanceId: string) => {
    if (!idToken || busyKey) return;
    const feeAmount = Math.round(Number(badmintonAmountStr));
    if (!Number.isFinite(feeAmount) || feeAmount < 0) {
      toast.error('Số tiền phải lớn hơn hoặc bằng 0.');
      return;
    }
    setBusyKey(`bad-save-${attendanceId}`);
    try {
      await updateAttendanceDebt(idToken, {
        attendanceId,
        feeAmount,
        sessionDate: badmintonDateStr || undefined,
        creditorId: badmintonCreditorId || undefined,
      });
      await onSuccess();
      setEditingBadmintonAttId(null);
      toast.success('Đã cập nhật khoản vãng lai / cầu phát sinh.');
    } catch (err) {
      handleApiError(err);
    } finally {
      setBusyKey(null);
    }
  };

  const handleSaveDrinkingAtt = async (attendanceId: string) => {
    if (!idToken || busyKey) return;
    const netAmount = Math.round(Number(drinkingNetStr));
    if (!Number.isFinite(netAmount)) {
      toast.error('Số tiền ăn nhậu không hợp lệ.');
      return;
    }
    setBusyKey(`drink-save-${attendanceId}`);
    try {
      await updateAttendanceDebt(idToken, {
        attendanceId,
        netAmount,
        note: drinkingNoteStr.trim(),
        autoBalanceCreditor,
      });
      await onSuccess();
      setEditingDrinkingAttId(null);
      toast.success('Đã cập nhật khoản nợ ăn nhậu.');
    } catch (err) {
      handleApiError(err);
    } finally {
      setBusyKey(null);
    }
  };

  const handleStartEditManual = (debt: ManualDebtItem) => {
    setEditingDebtId(debt.debt_id);
    setFormMemberId(debt.member_id);
    setFormDate(debt.date || getTodayDateStr());
    setFormTitle(debt.title || '');
    setFormTargetType(debt.target_type || 'CLUB_FUND');
    setFormFundId((debt.fund_id as FundAccountId) || 'OPERATING_FUND');
    setFormCreditorId(debt.creditor_id || treasurerMemberId || '');
    setFormDirection(debt.direction || 'DEBTOR_OWES');
    setFormAmountStr(String(Math.round(debt.amount || 0)));
    setFormNote(debt.note || '');
    setModalTab('CREATE_MANUAL');
  };

  const handleMarkManualPaid = async (debt: ManualDebtItem) => {
    if (!idToken || busyKey) return;
    setBusyKey(`man-pay-${debt.debt_id}`);
    try {
      await markManualDebtPaid(idToken, {
        debtId: debt.debt_id,
        isPaid: true,
        method: 'CASH',
      });
      await onSuccess();
      toast.success(`Đã gạch khoản "${debt.title}".`);
    } catch (err) {
      handleApiError(err);
    } finally {
      setBusyKey(null);
    }
  };

  const handleDeleteManual = async (debt: ManualDebtItem) => {
    if (!idToken || busyKey) return;
    if (!window.confirm(`Xóa khoản "${debt.title}" (${formatVND(debt.amount)})?`)) return;
    setBusyKey(`man-del-${debt.debt_id}`);
    try {
      await deleteManualDebt(idToken, debt.debt_id);
      await onSuccess();
      toast.success('Đã xóa khoản nợ tùy chỉnh.');
    } catch (err) {
      handleApiError(err);
    } finally {
      setBusyKey(null);
    }
  };

  const handleSubmitManualForm = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!idToken || busyKey) return;
    const amount = Math.round(Number(formAmountStr));
    if (!formMemberId) {
      toast.error('Vui lòng chọn thành viên.');
      return;
    }
    if (!formTitle.trim()) {
      toast.error('Vui lòng nhập nội dung khoản nợ / điều chỉnh.');
      return;
    }
    if (!Number.isFinite(amount) || amount <= 0) {
      toast.error('Số tiền phải lớn hơn 0.');
      return;
    }
    if (formTargetType === 'MEMBER' && (!formCreditorId || formCreditorId === formMemberId)) {
      toast.error('Người còn lại phải khác thành viên đang chọn.');
      return;
    }

    setBusyKey('man-submit');
    try {
      await upsertManualDebt(idToken, {
        debtId: editingDebtId || undefined,
        date: formDate || getTodayDateStr(),
        memberId: formMemberId,
        title: formTitle.trim(),
        targetType: formTargetType,
        fundId: formTargetType === 'CLUB_FUND' ? formFundId : '',
        creditorId:
          formTargetType === 'CLUB_FUND'
            ? treasurerMemberId || formCreditorId
            : formCreditorId,
        direction: formDirection,
        amount,
        note: formNote.trim(),
      });
      await onSuccess();
      setSelectedMemberId(formMemberId);
      setEditingDebtId(null);
      setFormTitle('');
      setFormAmountStr('');
      setFormNote('');
      setModalTab('OVERVIEW');
      toast.success(editingDebtId ? 'Đã cập nhật khoản nợ tùy chỉnh.' : 'Đã thêm khoản nợ tùy chỉnh.');
    } catch (err) {
      handleApiError(err);
    } finally {
      setBusyKey(null);
    }
  };

  const handleUndoMonthlyDuePaid = async (due: BadmintonMonthlyDueItem) => {
    if (!idToken || busyKey) return;
    const monthLabel = `${due.month.slice(5, 7)}/${due.month.slice(0, 4)}`;
    if (
      !window.confirm(
        `Hoàn tác trạng thái đã đóng cầu tháng ${monthLabel} (${formatVND(due.amount)}) về chưa đóng?`
      )
    ) {
      return;
    }
    setBusyKey(`due-undo-${due.due_id}`);
    try {
      await markDuePaid(idToken, { dueId: due.due_id, isPaid: false });
      await onSuccess();
      toast.success('Đã hoàn tác hóa đơn cầu tháng về chưa đóng.');
    } catch (err) {
      handleApiError(err);
    } finally {
      setBusyKey(null);
    }
  };

  const handleUndoSettlementItem = async (settlement: Settlement) => {
    if (!idToken || busyKey) return;
    const label = settlement.transfer_content || settlement.settlement_id;
    if (
      !window.confirm(
        `Hoàn tác giao dịch "${label}" (${formatVND(settlement.amount)}) về trạng thái chưa thanh toán?`
      )
    ) {
      return;
    }
    setBusyKey(`stl-undo-${settlement.settlement_id}`);
    try {
      await undoSettlement(idToken, settlement.settlement_id);
      await onSuccess();
      toast.success('Đã hoàn tác khoản đã thu.');
    } catch (err) {
      handleApiError(err);
    } finally {
      setBusyKey(null);
    }
  };

  const handleUndoPaidManualDebt = async (debt: ManualDebtItem) => {
    if (!idToken || busyKey) return;
    if (
      !window.confirm(
        `Hoàn tác trạng thái đã thu khoản "${debt.title}" (${formatVND(debt.amount)})?`
      )
    ) {
      return;
    }
    setBusyKey(`man-undo-${debt.debt_id}`);
    try {
      await markManualDebtPaid(idToken, { debtId: debt.debt_id, isPaid: false });
      await onSuccess();
      toast.success('Đã hoàn tác khoản nợ tùy chỉnh về chưa thu.');
    } catch (err) {
      handleApiError(err);
    } finally {
      setBusyKey(null);
    }
  };

  const renderMonthlyDueCard = (d: BadmintonMonthlyDueItem, isPaidCard: boolean) => {
    const isEditing = editingDueId === d.due_id;
    return (
      <div
        key={d.due_id}
        className={`rounded-xl border p-3 space-y-2 text-xs ${
          isPaidCard ? 'border-emerald-200 bg-emerald-50/30' : 'border-slate-200 bg-white'
        }`}
      >
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div>
            <p className="font-bold text-slate-900">
              Tháng {d.month.slice(5, 7)}/{d.month.slice(0, 4)}
              {isPaidCard && d.paid_at && (
                <span className="ml-1.5 text-[10px] font-semibold text-emerald-700 bg-emerald-100 px-1.5 py-0.5 rounded">
                  Đóng {formatShortDateVN(d.paid_at.slice(0, 10))}
                </span>
              )}
            </p>
            {d.credit_note && <p className="text-[11px] text-slate-500">{d.credit_note}</p>}
          </div>
          <div className="flex items-center gap-2 flex-wrap">
            <span className={`font-extrabold ${isPaidCard ? 'text-emerald-700' : 'text-rose-600'}`}>
              {formatVND(d.amount)}
            </span>
            <button
              type="button"
              onClick={() => {
                if (isEditing) {
                  setEditingDueId(null);
                } else {
                  setEditingDueId(d.due_id);
                  setDueAmountStr(String(Math.round(d.amount)));
                  setDueCreditNote(d.credit_note || '');
                }
              }}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-amber-50 hover:bg-amber-100 text-amber-800 font-semibold cursor-pointer"
            >
              <Edit3 className="w-3.5 h-3.5" />
              <span>{isEditing ? 'Đóng' : 'Sửa'}</span>
            </button>
            {isPaidCard ? (
              <button
                type="button"
                disabled={Boolean(busyKey)}
                onClick={() => void handleUndoMonthlyDuePaid(d)}
                className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-700 font-semibold cursor-pointer disabled:opacity-60"
                title="Hoàn tác về chưa đóng"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Hoàn tác</span>
              </button>
            ) : (
              <button
                type="button"
                disabled={Boolean(busyKey)}
                onClick={() => void handleDeleteMonthlyDue(d.due_id, d.month)}
                className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-600 font-semibold cursor-pointer"
                title="Xóa hóa đơn tháng này"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>

        {isEditing && (
          <div className="pt-2 border-t border-slate-100 grid grid-cols-1 sm:grid-cols-3 gap-2">
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                Số tiền mới (VNĐ)
              </label>
              <input
                type="number"
                min={0}
                step={1000}
                value={dueAmountStr}
                onChange={(e) => setDueAmountStr(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-bold"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                Ghi chú / Giảm trừ
              </label>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={dueCreditNote}
                  onChange={(e) => setDueCreditNote(e.target.value)}
                  placeholder="Ghi chú khớp Excel..."
                  className="flex-1 rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
                />
                <button
                  type="button"
                  disabled={busyKey === `due-save-${d.due_id}`}
                  onClick={() => void handleSaveMonthlyDue(d.due_id)}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-bold cursor-pointer disabled:opacity-60"
                >
                  {busyKey === `due-save-${d.due_id}` ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Check className="w-3.5 h-3.5" />
                  )}
                  <span>Lưu</span>
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    );
  };

  const selectedMember = membersMap.get(selectedMemberId);

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/55 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
      onClick={() => !busyKey && onClose()}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Quản lý & chỉnh sửa công nợ thành viên"
        onClick={(e) => e.stopPropagation()}
        className="bg-white w-full sm:max-w-3xl max-h-[92vh] rounded-t-3xl sm:rounded-2xl shadow-2xl border border-slate-200 flex flex-col overflow-hidden"
      >
        {/* Header */}
        <div className="px-4 sm:px-5 py-3.5 border-b border-slate-200 flex items-center justify-between gap-3 bg-slate-50/70">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="w-9 h-9 rounded-xl bg-[#113b66] text-white flex items-center justify-center shrink-0">
              <UserCog className="w-4 h-4" />
            </span>
            <div className="min-w-0">
              <h2 className="text-sm sm:text-base font-bold text-slate-900 truncate">
                Chỉnh sửa công nợ &amp; Khớp Excel Thủ quỹ
              </h2>
              <p className="text-[11px] text-slate-500 truncate">
                Sửa trực tiếp mục [1]–[3] hoặc thêm khoản quỹ/nợ lẻ [4] không trùng lặp
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={Boolean(busyKey)}
            onClick={onClose}
            aria-label="Đóng"
            className="w-8 h-8 rounded-full bg-white border border-slate-200 hover:bg-slate-100 flex items-center justify-center text-slate-600 cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Tab switch + Member filter */}
        <div className="px-4 sm:px-5 pt-3 pb-2.5 border-b border-slate-100 space-y-2.5">
          <div className="grid grid-cols-2 gap-1 bg-slate-200/70 p-1 rounded-xl">
            <button
              type="button"
              onClick={() => setModalTab('OVERVIEW')}
              className={`py-1.5 px-2.5 rounded-lg text-xs font-bold transition cursor-pointer ${
                modalTab === 'OVERVIEW'
                  ? 'bg-white text-[#113b66] shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Các khoản đang nợ ({selectedMember?.name || '...'})
            </button>
            <button
              type="button"
              onClick={() => {
                setFormMemberId(selectedMemberId);
                setModalTab('CREATE_MANUAL');
              }}
              className={`py-1.5 px-2.5 rounded-lg text-xs font-bold transition cursor-pointer inline-flex items-center justify-center gap-1 ${
                modalTab === 'CREATE_MANUAL'
                  ? 'bg-white text-indigo-700 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Plus className="w-3.5 h-3.5" />
              <span>{editingDebtId ? 'Sửa khoản tùy chỉnh' : 'Thêm khoản mới / Quỹ khác'}</span>
            </button>
          </div>

          {modalTab === 'OVERVIEW' && (
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div className="flex items-center gap-2 flex-1 min-w-0">
                <label className="text-xs font-bold text-slate-600 shrink-0">Thành viên:</label>
                <select
                  value={selectedMemberId}
                  onChange={(e) => {
                    setSelectedMemberId(e.target.value);
                    setEditingDueId(null);
                    setEditingBadmintonAttId(null);
                    setEditingDrinkingAttId(null);
                  }}
                  className="flex-1 min-w-0 rounded-xl border border-slate-200 px-3 py-1.5 text-xs sm:text-sm font-semibold bg-white"
                >
                  {sortedMembers.map((m) => (
                    <option key={m.member_id} value={m.member_id}>
                      {m.name} ({m.type === 'GUEST' ? 'Vãng lai' : 'MAIN'})
                    </option>
                  ))}
                </select>
              </div>
              <div className="flex items-center gap-2 text-xs bg-slate-50 border border-slate-200 rounded-xl px-3 py-1.5 shrink-0">
                <span className="text-slate-500">Tổng ròng chưa tất toán:</span>
                <span
                  className={`font-extrabold ${
                    memberSummary.total > 0
                      ? 'text-rose-600'
                      : memberSummary.total < 0
                      ? 'text-emerald-700'
                      : 'text-slate-700'
                  }`}
                >
                  {memberSummary.total > 0
                    ? `Nợ ${formatVND(memberSummary.total)}`
                    : memberSummary.total < 0
                    ? `Nhận ${formatVND(Math.abs(memberSummary.total))}`
                    : '0đ'}
                </span>
              </div>
            </div>
          )}
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-4">
          {modalTab === 'OVERVIEW' ? (
            <>
              {/* Quick 4-column summary */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
                <div className="rounded-xl bg-emerald-50/70 border border-emerald-200 p-2.5">
                  <p className="text-[11px] text-emerald-800 font-semibold">[1] Cầu tháng</p>
                  <p className="font-extrabold text-slate-900 mt-0.5">
                    {formatVND(memberSummary.col1)}
                  </p>
                </div>
                <div className="rounded-xl bg-sky-50/70 border border-sky-200 p-2.5">
                  <p className="text-[11px] text-sky-800 font-semibold">[2] VL / Phát sinh</p>
                  <p className="font-extrabold text-slate-900 mt-0.5">
                    {memberSummary.col2 < 0
                      ? `-${formatVND(Math.abs(memberSummary.col2))}`
                      : formatVND(memberSummary.col2)}
                  </p>
                </div>
                <div className="rounded-xl bg-orange-50/70 border border-orange-200 p-2.5">
                  <p className="text-[11px] text-orange-800 font-semibold">[3] Ăn nhậu ròng</p>
                  <p className="font-extrabold text-slate-900 mt-0.5">
                    {memberSummary.col3 < 0
                      ? `Nhận ${formatVND(Math.abs(memberSummary.col3))}`
                      : formatVND(memberSummary.col3)}
                  </p>
                </div>
                <div className="rounded-xl bg-indigo-50/70 border border-indigo-200 p-2.5">
                  <p className="text-[11px] text-indigo-800 font-semibold">[4] Quỹ khác / Nợ lẻ</p>
                  <p className="font-extrabold text-slate-900 mt-0.5">
                    {memberSummary.col4 < 0
                      ? `Nhận ${formatVND(Math.abs(memberSummary.col4))}`
                      : formatVND(memberSummary.col4)}
                  </p>
                </div>
              </div>

              {/* Section [1] Cầu tháng */}
              <section className="space-y-2">
                <h3 className="text-xs font-bold uppercase tracking-wide text-emerald-800">
                  [1] Cầu lông tháng ({memberMonthlyDues.length})
                </h3>
                {memberMonthlyDues.length === 0 ? (
                  <p className="text-xs text-slate-400 bg-slate-50 rounded-xl px-3 py-2">
                    Không có hóa đơn cầu tháng chưa đóng.
                  </p>
                ) : (
                  <div className="space-y-2">
                    {memberMonthlyDues.map((d) => renderMonthlyDueCard(d, false))}
                  </div>
                )}
              </section>

              {/* Section [2] Vãng lai & Phát sinh */}
              <section className="space-y-2">
                <h3 className="text-xs font-bold uppercase tracking-wide text-sky-800">
                  [2] Vãng lai &amp; Cầu phát sinh ({memberGuestDues.length + memberAdhocDues.length})
                </h3>
                {memberAdhocReceivables.length > 0 && (
                  <div className="rounded-xl bg-sky-50 border border-sky-200 px-3 py-2 text-[11px] text-sky-900">
                    Đang ứng tiền sân cho <strong>{memberAdhocReceivables.length}</strong> lượt người
                    khác chơi phát sinh (tổng thu:{' '}
                    <strong>
                      {formatVND(memberAdhocReceivables.reduce((s, a) => s + a.amount, 0))}
                    </strong>
                    ).
                  </div>
                )}
                {memberGuestDues.length + memberAdhocDues.length === 0 ? (
                  <p className="text-xs text-slate-400 bg-slate-50 rounded-xl px-3 py-2">
                    Không có khoản vãng lai / cầu phát sinh chưa đóng.
                  </p>
                ) : (
                  <div className="space-y-2">
                    {[
                      ...memberGuestDues.map((g) => ({
                        kind: 'GUEST' as const,
                        attendance_id: g.attendance_id,
                        session_date: g.session_date,
                        session_title: g.session_title,
                        amount: g.amount,
                        creditor_id: treasurerMemberId,
                        creditor_name: membersMap.get(treasurerMemberId)?.name || 'Thủ quỹ',
                      })),
                      ...memberAdhocDues.map((a) => ({
                        kind: 'ADHOC' as const,
                        attendance_id: a.attendance_id,
                        session_date: a.session_date,
                        session_title: a.session_title,
                        amount: a.amount,
                        creditor_id: a.creditor_id || treasurerMemberId,
                        creditor_name:
                          a.creditor_name || membersMap.get(a.creditor_id)?.name || 'Thủ quỹ',
                      })),
                    ].map((item) => {
                      const isEditing = editingBadmintonAttId === item.attendance_id;
                      return (
                        <div
                          key={item.attendance_id}
                          className="rounded-xl border border-slate-200 bg-white p-3 space-y-2 text-xs"
                        >
                          <div className="flex items-center justify-between gap-2 flex-wrap">
                            <div>
                              <p className="font-bold text-slate-900">
                                {item.session_title}{' '}
                                <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 ml-1">
                                  {item.kind === 'GUEST' ? 'Vãng lai' : 'Phát sinh'}
                                </span>
                              </p>
                              <p className="text-[11px] text-slate-500">
                                Ngày {formatShortDateVN(item.session_date)} · Trả cho:{' '}
                                <strong>{item.creditor_name}</strong>
                              </p>
                            </div>
                            <div className="flex items-center gap-2">
                              <span className="font-extrabold text-rose-600">
                                {formatVND(item.amount)}
                              </span>
                              <button
                                type="button"
                                onClick={() => {
                                  if (isEditing) {
                                    setEditingBadmintonAttId(null);
                                  } else {
                                    setEditingBadmintonAttId(item.attendance_id);
                                    setBadmintonAmountStr(String(Math.round(item.amount)));
                                    setBadmintonDateStr(item.session_date || '');
                                    setBadmintonCreditorId(item.creditor_id || treasurerMemberId);
                                  }
                                }}
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-amber-50 hover:bg-amber-100 text-amber-800 font-semibold cursor-pointer"
                              >
                                <Edit3 className="w-3.5 h-3.5" />
                                <span>{isEditing ? 'Đóng' : 'Sửa'}</span>
                              </button>
                            </div>
                          </div>

                          {isEditing && (
                            <div className="pt-2 border-t border-slate-100 grid grid-cols-1 sm:grid-cols-4 gap-2 items-end">
                              <div>
                                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                                  Số tiền (VNĐ)
                                </label>
                                <input
                                  type="number"
                                  min={0}
                                  step={1000}
                                  value={badmintonAmountStr}
                                  onChange={(e) => setBadmintonAmountStr(e.target.value)}
                                  className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-bold"
                                />
                              </div>
                              <div>
                                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                                  Ngày buổi chơi
                                </label>
                                <input
                                  type="date"
                                  value={badmintonDateStr}
                                  onChange={(e) => setBadmintonDateStr(e.target.value)}
                                  className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
                                />
                              </div>
                              <div>
                                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                                  Người thu / Chủ nợ
                                </label>
                                <select
                                  value={badmintonCreditorId}
                                  onChange={(e) => setBadmintonCreditorId(e.target.value)}
                                  className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs bg-white"
                                >
                                  {sortedMembers.map((m) => (
                                    <option key={m.member_id} value={m.member_id}>
                                      {m.name}
                                    </option>
                                  ))}
                                </select>
                              </div>
                              <div>
                                <button
                                  type="button"
                                  disabled={busyKey === `bad-save-${item.attendance_id}`}
                                  onClick={() => void handleSaveBadmintonAtt(item.attendance_id)}
                                  className="w-full inline-flex items-center justify-center gap-1 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-bold cursor-pointer disabled:opacity-60"
                                >
                                  {busyKey === `bad-save-${item.attendance_id}` ? (
                                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                  ) : (
                                    <Check className="w-3.5 h-3.5" />
                                  )}
                                  <span>Lưu</span>
                                </button>
                              </div>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </section>

              {/* Section [3] Ăn nhậu */}
              <section className="space-y-2">
                <h3 className="text-xs font-bold uppercase tracking-wide text-orange-800">
                  [3] Ăn nhậu chưa tất toán ({memberDrinkingAtts.length})
                </h3>
                {memberDrinkingAtts.length === 0 ? (
                  <p className="text-xs text-slate-400 bg-slate-50 rounded-xl px-3 py-2">
                    Không có khoản ăn nhậu đang mở.
                  </p>
                ) : (
                  <div className="space-y-2">
                    {memberDrinkingAtts.map((att) => {
                      const sess = sessionsMap.get(att.session_id);
                      const netVal = att.net_amount ?? att.fee_amount ?? 0;
                      const isEditing = editingDrinkingAttId === att.attendance_id;
                      return (
                        <div
                          key={att.attendance_id}
                          className="rounded-xl border border-slate-200 bg-white p-3 space-y-2 text-xs"
                        >
                          <div className="flex items-center justify-between gap-2 flex-wrap">
                            <div>
                              <p className="font-bold text-slate-900">
                                {sess?.title || att.session_id}
                              </p>
                              <p className="text-[11px] text-slate-500">
                                {sess ? formatShortDateVN(sess.date) : ''}
                                {att.note ? ` · ${att.note}` : ''}
                              </p>
                            </div>
                            <div className="flex items-center gap-2">
                              <span
                                className={`font-extrabold ${
                                  netVal > 0
                                    ? 'text-rose-600'
                                    : netVal < 0
                                    ? 'text-emerald-700'
                                    : 'text-slate-600'
                                }`}
                              >
                                {netVal > 0
                                  ? `Phải trả ${formatVND(netVal)}`
                                  : netVal < 0
                                  ? `Được nhận ${formatVND(Math.abs(netVal))}`
                                  : '0đ'}
                              </span>
                              <button
                                type="button"
                                onClick={() => {
                                  if (isEditing) {
                                    setEditingDrinkingAttId(null);
                                  } else {
                                    setEditingDrinkingAttId(att.attendance_id);
                                    setDrinkingNetStr(String(Math.round(netVal)));
                                    setDrinkingNoteStr(att.note || '');
                                    setAutoBalanceCreditor(true);
                                  }
                                }}
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-amber-50 hover:bg-amber-100 text-amber-800 font-semibold cursor-pointer"
                              >
                                <Edit3 className="w-3.5 h-3.5" />
                                <span>{isEditing ? 'Đóng' : 'Sửa'}</span>
                              </button>
                            </div>
                          </div>

                          {isEditing && (
                            <div className="pt-2 border-t border-slate-100 space-y-2">
                              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 items-end">
                                <div>
                                  <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                                    Số ròng (+ phải trả, − được nhận)
                                  </label>
                                  <input
                                    type="number"
                                    step={1000}
                                    value={drinkingNetStr}
                                    onChange={(e) => setDrinkingNetStr(e.target.value)}
                                    className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-bold"
                                  />
                                </div>
                                <div>
                                  <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                                    Ghi chú
                                  </label>
                                  <input
                                    type="text"
                                    value={drinkingNoteStr}
                                    onChange={(e) => setDrinkingNoteStr(e.target.value)}
                                    placeholder="Lý do chỉnh..."
                                    className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
                                  />
                                </div>
                                <button
                                  type="button"
                                  disabled={busyKey === `drink-save-${att.attendance_id}`}
                                  onClick={() => void handleSaveDrinkingAtt(att.attendance_id)}
                                  className="inline-flex items-center justify-center gap-1 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-bold cursor-pointer disabled:opacity-60"
                                >
                                  {busyKey === `drink-save-${att.attendance_id}` ? (
                                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                  ) : (
                                    <Check className="w-3.5 h-3.5" />
                                  )}
                                  <span>Lưu</span>
                                </button>
                              </div>
                              <label className="flex items-center gap-2 text-[11px] text-slate-600 cursor-pointer">
                                <input
                                  type="checkbox"
                                  checked={autoBalanceCreditor}
                                  onChange={(e) => setAutoBalanceCreditor(e.target.checked)}
                                  className="rounded border-slate-300"
                                />
                                <span>
                                  Tự cân bằng chênh lệch lên người ứng tiền chính để giữ tổng buổi
                                  = 0 (khuyên bật)
                                </span>
                              </label>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </section>

              {/* Section [4] Quỹ khác / Nợ tùy chỉnh */}
              <section className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-xs font-bold uppercase tracking-wide text-indigo-800">
                    [4] Khoản nợ tùy chỉnh / Quỹ khác ({memberManualDebts.length})
                  </h3>
                  <button
                    type="button"
                    onClick={() => {
                      setEditingDebtId(null);
                      setFormMemberId(selectedMemberId);
                      setFormDate(getTodayDateStr());
                      setFormTitle('');
                      setFormAmountStr('');
                      setFormNote('');
                      setModalTab('CREATE_MANUAL');
                    }}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-[11px] font-bold cursor-pointer"
                  >
                    <Plus className="w-3 h-3" />
                    <span>Thêm khoản</span>
                  </button>
                </div>

                {memberManualDebts.length === 0 ? (
                  <p className="text-xs text-slate-400 bg-slate-50 rounded-xl px-3 py-2">
                    Chưa có khoản nợ tùy chỉnh / quỹ khác nào cho {selectedMember?.name || 'thành viên này'}.
                  </p>
                ) : (
                  <div className="space-y-2">
                    {memberManualDebts.map((debt) => {
                      const targetLabel =
                        debt.target_type === 'CLUB_FUND'
                          ? FUND_LABELS[(debt.fund_id as FundAccountId) || 'OPERATING_FUND'] ||
                            'Quỹ CLB'
                          : `${debt.creditor_name}`;
                      const isCreditorView =
                        debt.creditor_id === selectedMemberId &&
                        debt.member_id !== selectedMemberId;
                      return (
                        <div
                          key={debt.debt_id}
                          className="rounded-xl border border-indigo-200 bg-indigo-50/30 p-3 text-xs flex items-center justify-between gap-2 flex-wrap"
                        >
                          <div className="min-w-0">
                            <p className="font-bold text-slate-900">
                              {debt.title}
                              <span className="ml-1.5 text-[10px] font-semibold px-1.5 py-0.5 rounded bg-indigo-100 text-indigo-800">
                                {debt.target_type === 'CLUB_FUND' ? 'Quỹ CLB' : 'Cá nhân'}
                              </span>
                            </p>
                            <p className="text-[11px] text-slate-600">
                              Ngày {formatShortDateVN(debt.date)} ·{' '}
                              {isCreditorView
                                ? `${debt.member_name} ${debt.direction === 'CREDITOR_OWES' ? 'nhận từ bạn' : 'nợ bạn'}`
                                : `${targetLabel} · ${
                                    debt.direction === 'CREDITOR_OWES'
                                      ? 'Quỹ/Chủ nợ hoàn lại'
                                      : 'Thành viên phải trả'
                                  }`}
                              {debt.note ? ` · ${debt.note}` : ''}
                            </p>
                          </div>
                          <div className="flex items-center gap-1.5 shrink-0">
                            <span
                              className={`font-extrabold mr-1 ${
                                debt.direction === 'CREDITOR_OWES'
                                  ? 'text-emerald-700'
                                  : 'text-rose-600'
                              }`}
                            >
                              {debt.direction === 'CREDITOR_OWES' ? '−' : '+'}
                              {formatVND(debt.amount)}
                            </span>
                            <button
                              type="button"
                              onClick={() => handleStartEditManual(debt)}
                              className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-amber-50 hover:bg-amber-100 text-amber-800 font-semibold cursor-pointer"
                            >
                              <Edit3 className="w-3.5 h-3.5" />
                              <span>Sửa</span>
                            </button>
                            <button
                              type="button"
                              disabled={Boolean(busyKey)}
                              onClick={() => void handleMarkManualPaid(debt)}
                              className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-bold cursor-pointer disabled:opacity-60"
                            >
                              <Check className="w-3.5 h-3.5" />
                              <span>{debt.direction === 'CREDITOR_OWES' ? 'Đã hoàn' : 'Đã thu'}</span>
                            </button>
                            <button
                              type="button"
                              disabled={Boolean(busyKey)}
                              onClick={() => void handleDeleteManual(debt)}
                              className="p-1.5 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-600 cursor-pointer"
                              title="Xóa"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </section>

              {/* Đã đóng của thành viên này */}
              <section className="rounded-2xl border border-emerald-200/80 bg-emerald-50/30 p-3 space-y-2.5">
                <button
                  type="button"
                  onClick={() => setShowPaidHistory((prev) => !prev)}
                  className="w-full flex items-center justify-between gap-2 text-left cursor-pointer"
                >
                  <span className="text-xs font-bold uppercase tracking-wide text-emerald-800">
                    Đã đóng của thành viên này ({paidHistoryCount})
                  </span>
                  <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700">
                    <span>{showPaidHistory ? 'Thu gọn' : 'Xem & hoàn tác'}</span>
                    {showPaidHistory ? (
                      <ChevronUp className="w-4 h-4" />
                    ) : (
                      <ChevronDown className="w-4 h-4" />
                    )}
                  </span>
                </button>

                {showPaidHistory && (
                  <div className="space-y-2 pt-1">
                    {paidHistoryCount === 0 ? (
                      <p className="text-xs text-slate-400 bg-white rounded-xl px-3 py-2 border border-slate-100">
                        Chưa ghi nhận khoản đã đóng gần đây cho thành viên này.
                      </p>
                    ) : (
                      <>
                        {memberPaidMonthlyDues.map((d) => renderMonthlyDueCard(d, true))}

                        {memberRecentSettlements.map(({ categoryLabel, settlement }) => {
                          const fromName =
                            settlement.from_name ||
                            membersMap.get(settlement.from_member_id)?.name ||
                            settlement.from_member_id;
                          const toName =
                            settlement.to_name ||
                            membersMap.get(settlement.to_member_id)?.name ||
                            settlement.to_member_id;
                          return (
                            <div
                              key={settlement.settlement_id}
                              className="rounded-xl border border-slate-200 bg-white p-3 flex items-center justify-between gap-2 flex-wrap text-xs"
                            >
                              <div className="min-w-0">
                                <p className="font-bold text-slate-900">
                                  {settlement.transfer_content || 'Thanh toán công nợ'}{' '}
                                  <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800 ml-1">
                                    {categoryLabel}
                                  </span>
                                </p>
                                <p className="text-[11px] text-slate-500">
                                  {fromName} → {toName} ·{' '}
                                  {settlement.settled_at
                                    ? formatShortDateVN(settlement.settled_at.slice(0, 10))
                                    : ''}{' '}
                                  · {settlement.method === 'CASH' ? 'Tiền mặt' : 'Chuyển khoản'}
                                </p>
                              </div>
                              <div className="flex items-center gap-2 shrink-0">
                                <span className="font-extrabold text-emerald-700">
                                  {formatVND(settlement.amount)}
                                </span>
                                <button
                                  type="button"
                                  disabled={Boolean(busyKey)}
                                  onClick={() => void handleUndoSettlementItem(settlement)}
                                  className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-700 font-semibold cursor-pointer disabled:opacity-60"
                                >
                                  <RotateCcw className="w-3.5 h-3.5" />
                                  <span>Hoàn tác</span>
                                </button>
                              </div>
                            </div>
                          );
                        })}

                        {memberPaidManualStandalone.map((debt) => (
                          <div
                            key={debt.debt_id}
                            className="rounded-xl border border-slate-200 bg-white p-3 flex items-center justify-between gap-2 flex-wrap text-xs"
                          >
                            <div className="min-w-0">
                              <p className="font-bold text-slate-900">
                                {debt.title}{' '}
                                <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-indigo-100 text-indigo-800 ml-1">
                                  Quỹ khác
                                </span>
                              </p>
                              <p className="text-[11px] text-slate-500">
                                Ngày {formatShortDateVN(debt.date)} ·{' '}
                                {debt.paid_at
                                  ? `Đã gạch ${formatShortDateVN(debt.paid_at.slice(0, 10))}`
                                  : 'Đã gạch'}
                              </p>
                            </div>
                            <div className="flex items-center gap-2 shrink-0">
                              <span className="font-extrabold text-emerald-700">
                                {formatVND(debt.amount)}
                              </span>
                              <button
                                type="button"
                                disabled={Boolean(busyKey)}
                                onClick={() => void handleUndoPaidManualDebt(debt)}
                                className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-700 font-semibold cursor-pointer disabled:opacity-60"
                              >
                                <RotateCcw className="w-3.5 h-3.5" />
                                <span>Hoàn tác</span>
                              </button>
                            </div>
                          </div>
                        ))}
                      </>
                    )}
                  </div>
                )}
              </section>
            </>
          ) : (
            <form onSubmit={handleSubmitManualForm} className="space-y-3.5 text-xs">
              <div className="rounded-xl bg-sky-50 border border-sky-200 p-3 flex items-start gap-2 text-[11px] text-sky-900">
                <Wallet className="w-4 h-4 text-sky-700 shrink-0 mt-0.5" />
                <div>
                  <p className="font-bold">Lưu ý để không chồng chéo với hệ thống có sẵn:</p>
                  <p className="mt-0.5">
                    Chỉ tạo <strong>Khoản nợ tùy chỉnh</strong> cho các khoản ngoài luồng buổi tự
                    động (dư nợ Excel đầu kỳ, nợ quỹ cũ, phạt, góp quỹ riêng). Khoản chưa thu sẽ
                    chưa ghi vào sổ quỹ tiền mặt cho đến khi bạn bấm <strong>Đã thu / Đã hoàn</strong>.
                  </p>
                </div>
              </div>

              {duplicateWarnings.length > 0 && (
                <div className="rounded-xl bg-amber-50 border border-amber-300 p-3 flex items-start gap-2 text-[11px] text-amber-950">
                  <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                  <div className="space-y-1">
                    <p className="font-bold">
                      Cảnh báo có khoản trùng ngày hoặc trùng số tiền của thành viên này:
                    </p>
                    <ul className="list-disc pl-4">
                      {duplicateWarnings.map((w, idx) => (
                        <li key={idx}>{w}</li>
                      ))}
                    </ul>
                    <p className="text-amber-800">
                      Kiểm tra lại để tránh tính trùng với mục [1]–[3] nếu khoản này đã ghi ở đó.
                    </p>
                  </div>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Thành viên *</label>
                  <select
                    value={formMemberId}
                    onChange={(e) => setFormMemberId(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm bg-white"
                  >
                    {sortedMembers.map((m) => (
                      <option key={m.member_id} value={m.member_id}>
                        {m.name} ({m.type === 'GUEST' ? 'Vãng lai' : 'MAIN'})
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block font-bold text-slate-700 mb-1">Ngày phát sinh *</label>
                  <input
                    type="date"
                    required
                    value={formDate}
                    onChange={(e) => setFormDate(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm"
                  />
                </div>
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1">Khoản nợ gì *</label>
                <input
                  type="text"
                  required
                  value={formTitle}
                  onChange={(e) => setFormTitle(e.target.value)}
                  placeholder="VD: Dư nợ Excel đầu kỳ T12, Tiền quỹ còn thiếu..."
                  className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm"
                />
                <div className="flex flex-wrap gap-1.5 mt-1.5">
                  {QUICK_TITLES.map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => setFormTitle(preset)}
                      className="px-2 py-0.5 rounded-full bg-slate-100 hover:bg-slate-200 text-slate-700 text-[11px] font-medium cursor-pointer"
                    >
                      + {preset}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Nợ quỹ hay nợ người?</label>
                  <select
                    value={formTargetType}
                    onChange={(e) => setFormTargetType(e.target.value as ManualDebtTargetType)}
                    className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm bg-white"
                  >
                    <option value="CLUB_FUND">Quỹ CLB (ghi sổ quỹ khi tất toán)</option>
                    <option value="MEMBER">Giữa 2 thành viên (không vào sổ quỹ)</option>
                  </select>
                </div>

                {formTargetType === 'CLUB_FUND' ? (
                  <div>
                    <label className="block font-bold text-slate-700 mb-1">Thuộc quỹ nào?</label>
                    <select
                      value={formFundId}
                      onChange={(e) => setFormFundId(e.target.value as FundAccountId)}
                      className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm bg-white"
                    >
                      {(Object.keys(FUND_LABELS) as FundAccountId[]).map((fid) => (
                        <option key={fid} value={fid}>
                          {FUND_LABELS[fid]}
                        </option>
                      ))}
                    </select>
                  </div>
                ) : (
                  <div>
                    <label className="block font-bold text-slate-700 mb-1">
                      Nợ ai / Người còn lại *
                    </label>
                    <select
                      value={formCreditorId}
                      onChange={(e) => setFormCreditorId(e.target.value)}
                      className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm bg-white"
                    >
                      {sortedMembers
                        .filter((m) => m.member_id !== formMemberId)
                        .map((m) => (
                          <option key={m.member_id} value={m.member_id}>
                            {m.name}
                          </option>
                        ))}
                    </select>
                  </div>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Chiều công nợ</label>
                  <select
                    value={formDirection}
                    onChange={(e) => setFormDirection(e.target.value as ManualDebtDirection)}
                    className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm bg-white"
                  >
                    <option value="DEBTOR_OWES">
                      Thành viên phải trả (+ vào công nợ phải đóng)
                    </option>
                    <option value="CREDITOR_OWES">
                      {formTargetType === 'CLUB_FUND'
                        ? 'Quỹ CLB phải hoàn lại thành viên (− giảm trừ)'
                        : 'Người kia nợ lại thành viên (− giảm trừ)'}
                    </option>
                  </select>
                </div>

                <div>
                  <label className="block font-bold text-slate-700 mb-1">
                    Số tiền (VNĐ) *{' '}
                    {Number(formAmountStr) > 0 && (
                      <span className="text-indigo-700 font-extrabold ml-1">
                        ({formatVND(Number(formAmountStr))})
                      </span>
                    )}
                  </label>
                  <input
                    type="number"
                    required
                    min={1000}
                    step={1000}
                    value={formAmountStr}
                    onChange={(e) => setFormAmountStr(e.target.value)}
                    placeholder="50000"
                    className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm font-bold"
                  />
                </div>
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1">Ghi chú thêm (Excel)</label>
                <input
                  type="text"
                  value={formNote}
                  onChange={(e) => setFormNote(e.target.value)}
                  placeholder="VD: Dòng 14 sheet Tháng 11..."
                  className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-2">
                {editingDebtId && (
                  <button
                    type="button"
                    onClick={() => {
                      setEditingDebtId(null);
                      setFormTitle('');
                      setFormAmountStr('');
                      setFormNote('');
                      setModalTab('OVERVIEW');
                    }}
                    className="px-3.5 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 font-semibold cursor-pointer"
                  >
                    Hủy sửa
                  </button>
                )}
                <button
                  type="submit"
                  disabled={busyKey === 'man-submit'}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-bold cursor-pointer disabled:opacity-60"
                >
                  {busyKey === 'man-submit' ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Check className="w-4 h-4" />
                  )}
                  <span>{editingDebtId ? 'Cập nhật khoản nợ' : 'Lưu khoản nợ tùy chỉnh'}</span>
                </button>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
