import { useMemo, useState } from 'react';
import {
  Check,
  Edit3,
  History,
  Loader2,
  RotateCcw,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { useToast } from '../../contexts/ToastContext';
import {
  deleteMonthlyDue,
  markDuePaid,
  undoSettlement,
  updateMonthlyDue,
} from '../../services/api';
import type {
  BadmintonMonthlyDueItem,
  FundAccountId,
  ManualDebtItem,
  Member,
  SeparatedDebtsData,
  Settlement,
} from '../../types';
import { formatDateVN, formatShortDateVN, getTodayDateStr } from '../../utils/dateFilters';
import { normalizeViText } from '../../utils/debtFilters';
import { formatVND } from '../../utils/vietqr';
import { FUND_LABELS } from './MemberDebtManagerModal';

type HistoryCategory = 'ALL' | 'MONTHLY' | 'BADMINTON' | 'DRINKING' | 'MANUAL';

interface HistoryEntry {
  id: string;
  category: Exclude<HistoryCategory, 'ALL'>;
  sortDate: string;
  monthKey: string;
  amount: number;
  title: string;
  subtitle: string;
  searchText: string;
  debtorId: string;
  monthlyDue?: BadmintonMonthlyDueItem;
  settlement?: Settlement;
  manualItem?: ManualDebtItem;
}

export interface PaymentHistoryTabProps {
  debts: SeparatedDebtsData | null;
  members: Member[];
  treasurer?: Member;
  onRefreshAll: () => Promise<boolean>;
  onOpenMemberDebtManager: (
    memberId: string,
    tab?: 'OVERVIEW' | 'CREATE_MANUAL',
    manualDebt?: ManualDebtItem | null
  ) => void;
}

export function PaymentHistoryTab({
  debts,
  members,
  treasurer,
  onRefreshAll,
  onOpenMemberDebtManager,
}: PaymentHistoryTabProps) {
  const { isAdmin, idToken, handleApiError } = useAuth();
  const toast = useToast();
  const todayStr = getTodayDateStr();

  const [category, setCategory] = useState<HistoryCategory>('ALL');
  const [searchText, setSearchText] = useState<string>('');
  const [monthFilter, setMonthFilter] = useState<string>('');
  const [busyKey, setBusyKey] = useState<string | null>(null);

  // Inline edit state for paid monthly dues
  const [editingDueId, setEditingDueId] = useState<string | null>(null);
  const [editAmountStr, setEditAmountStr] = useState<string>('');
  const [editPaidAtStr, setEditPaidAtStr] = useState<string>('');
  const [editCreditNote, setEditCreditNote] = useState<string>('');

  const membersMap = useMemo(() => {
    const map = new Map<string, Member>();
    for (const m of members) map.set(m.member_id, m);
    return map;
  }, [members]);

  const paidManualById = useMemo(() => {
    const map = new Map<string, ManualDebtItem>();
    for (const item of debts?.manual?.paidItems || []) {
      map.set(item.debt_id, item);
    }
    return map;
  }, [debts?.manual?.paidItems]);

  const allEntries = useMemo<HistoryEntry[]>(() => {
    const entries: HistoryEntry[] = [];
    const treasurerName = treasurer?.name || 'Thủ quỹ';

    // [1] Cầu cố định đầu mỗi tháng
    for (const d of debts?.badminton.paidMonthlyDues || []) {
      const sortDate = d.paid_at || `${d.month}-01`;
      const monthLabel = d.month ? `Tháng ${d.month.slice(5, 7)}/${d.month.slice(0, 4)}` : '';
      const paidDateLabel = d.paid_at ? formatDateVN(d.paid_at) : monthLabel;
      entries.push({
        id: `MONTHLY:${d.due_id}`,
        category: 'MONTHLY',
        sortDate,
        monthKey: d.month || sortDate.slice(0, 7),
        amount: d.amount,
        title: `${d.member_name} → Thủ quỹ (${treasurerName})`,
        subtitle: `Cầu cố định ${monthLabel} • Đóng ngày ${paidDateLabel}${
          d.credit_note ? ` • ${d.credit_note}` : ''
        }`,
        searchText: normalizeViText(
          `${d.member_name} ${treasurerName} cau thang ${d.month} ${monthLabel} ${d.credit_note || ''}`
        ),
        debtorId: d.member_id,
        monthlyDue: d,
      });
    }

    // [2] Vãng lai & Phát sinh (Settlement BADMINTON)
    for (const st of debts?.badminton.recentSettlements || []) {
      const fromName = st.from_name || membersMap.get(st.from_member_id)?.name || st.from_member_id;
      const toName = st.to_name || membersMap.get(st.to_member_id)?.name || st.to_member_id;
      entries.push({
        id: `SETTLE:${st.settlement_id}`,
        category: 'BADMINTON',
        sortDate: st.settled_at || '',
        monthKey: String(st.settled_at || '').slice(0, 7),
        amount: st.amount,
        title: `${fromName} → ${toName}`,
        subtitle: `${formatDateVN(st.settled_at)} • ${st.method}${
          st.note ? ` • ${st.note}` : ''
        }`,
        searchText: normalizeViText(
          `${fromName} ${toName} vang lai phat sinh cau long ${st.note || ''} ${st.transfer_content || ''}`
        ),
        debtorId: st.from_member_id,
        settlement: st,
      });
    }

    // [3] Ăn nhậu (Settlement DRINKING)
    for (const st of debts?.drinking.recentSettlements || []) {
      const fromName = st.from_name || membersMap.get(st.from_member_id)?.name || st.from_member_id;
      const toName = st.to_name || membersMap.get(st.to_member_id)?.name || st.to_member_id;
      entries.push({
        id: `SETTLE:${st.settlement_id}`,
        category: 'DRINKING',
        sortDate: st.settled_at || '',
        monthKey: String(st.settled_at || '').slice(0, 7),
        amount: st.amount,
        title: `${fromName} → ${toName}`,
        subtitle: `${formatDateVN(st.settled_at)} • ${st.method}${
          st.note ? ` • ${st.note}` : ''
        }`,
        searchText: normalizeViText(
          `${fromName} ${toName} an nhau ${st.note || ''} ${st.transfer_content || ''}`
        ),
        debtorId: st.from_member_id,
        settlement: st,
      });
    }

    // [4] Quỹ khác / Nợ tùy chỉnh (Settlement MDB:*)
    for (const st of debts?.manual?.recentSettlements || []) {
      const rawRef = String(st.source_ledger_ids || '').trim();
      const debtId = rawRef.startsWith('MDB:') ? rawRef.slice(4).trim() : '';
      const manualItem = debtId ? paidManualById.get(debtId) : undefined;
      const fromName = st.from_name || membersMap.get(st.from_member_id)?.name || st.from_member_id;
      const toName = st.to_name || membersMap.get(st.to_member_id)?.name || st.to_member_id;
      const fundLabel =
        manualItem?.target_type === 'CLUB_FUND'
          ? FUND_LABELS[(manualItem.fund_id as FundAccountId) || 'OPERATING_FUND'] || 'Quỹ CLB'
          : '';
      const debtorId = manualItem?.member_id || st.from_member_id;

      entries.push({
        id: `SETTLE:${st.settlement_id}`,
        category: 'MANUAL',
        sortDate: st.settled_at || '',
        monthKey: String(st.settled_at || manualItem?.date || '').slice(0, 7),
        amount: st.amount,
        title: `${fromName} → ${toName}`,
        subtitle: `${manualItem ? `${manualItem.title} • ` : ''}${
          fundLabel ? `${fundLabel} • ` : ''
        }${formatDateVN(st.settled_at)} • ${st.method}${st.note ? ` • ${st.note}` : ''}`,
        searchText: normalizeViText(
          `${fromName} ${toName} ${manualItem?.title || ''} ${fundLabel} ${manualItem?.note || ''} ${st.note || ''}`
        ),
        debtorId,
        settlement: st,
        manualItem,
      });
    }

    entries.sort((a, b) => b.sortDate.localeCompare(a.sortDate));
    return entries;
  }, [debts, membersMap, treasurer, paidManualById]);

  const counts = useMemo(() => {
    const c = { ALL: allEntries.length, MONTHLY: 0, BADMINTON: 0, DRINKING: 0, MANUAL: 0 };
    for (const e of allEntries) c[e.category] += 1;
    return c;
  }, [allEntries]);

  const monthOptions = useMemo(() => {
    const set = new Set<string>();
    for (const e of allEntries) {
      if (/^\d{4}-\d{2}$/.test(e.monthKey)) set.add(e.monthKey);
    }
    return Array.from(set).sort((a, b) => b.localeCompare(a));
  }, [allEntries]);

  const filteredEntries = useMemo(() => {
    const q = normalizeViText(searchText);
    return allEntries.filter((e) => {
      if (category !== 'ALL' && e.category !== category) return false;
      if (monthFilter && e.monthKey !== monthFilter) return false;
      if (q && !e.searchText.includes(q)) return false;
      return true;
    });
  }, [allEntries, category, monthFilter, searchText]);

  const totalFilteredAmount = useMemo(
    () => filteredEntries.reduce((sum, e) => sum + e.amount, 0),
    [filteredEntries]
  );

  const handleUndoMonthlyDue = async (due: BadmintonMonthlyDueItem) => {
    if (!isAdmin || !idToken || busyKey) return;
    if (
      !window.confirm(
        `Hoàn tác khoản cầu tháng ${due.month.slice(5, 7)}/${due.month.slice(0, 4)} (${formatVND(
          due.amount
        )}) của ${due.member_name} về trạng thái chưa đóng?`
      )
    ) {
      return;
    }
    setBusyKey(`undo-due-${due.due_id}`);
    try {
      await markDuePaid(idToken, { dueId: due.due_id, isPaid: false });
      await onRefreshAll();
      toast.success(`Đã hoàn tác cầu tháng của ${due.member_name}.`);
    } catch (err) {
      handleApiError(err);
    } finally {
      setBusyKey(null);
    }
  };

  const handleSaveMonthlyDueEdit = async (due: BadmintonMonthlyDueItem) => {
    if (!isAdmin || !idToken || busyKey) return;
    const amount = Math.round(Number(editAmountStr));
    if (!Number.isFinite(amount) || amount < 0) {
      toast.error('Số tiền phải lớn hơn hoặc bằng 0.');
      return;
    }
    setBusyKey(`save-due-${due.due_id}`);
    try {
      await updateMonthlyDue(idToken, {
        dueId: due.due_id,
        amount,
        paidAt: editPaidAtStr || undefined,
        creditNote: editCreditNote.trim(),
      });
      await onRefreshAll();
      setEditingDueId(null);
      toast.success(`Đã cập nhật khoản cầu tháng của ${due.member_name}.`);
    } catch (err) {
      handleApiError(err);
    } finally {
      setBusyKey(null);
    }
  };

  const handleDeleteMonthlyDue = async (due: BadmintonMonthlyDueItem) => {
    if (!isAdmin || !idToken || busyKey) return;
    if (
      !window.confirm(
        `Xóa hẳn khoản cầu tháng ${due.month.slice(5, 7)}/${due.month.slice(0, 4)} (${formatVND(
          due.amount
        )}) của ${due.member_name}?`
      )
    ) {
      return;
    }
    setBusyKey(`del-due-${due.due_id}`);
    try {
      await deleteMonthlyDue(idToken, due.due_id);
      await onRefreshAll();
      if (editingDueId === due.due_id) setEditingDueId(null);
      toast.success(`Đã xóa khoản cầu tháng của ${due.member_name}.`);
    } catch (err) {
      handleApiError(err);
    } finally {
      setBusyKey(null);
    }
  };

  const handleUndoSettlement = async (entry: HistoryEntry, openEditorAfter: boolean) => {
    if (!isAdmin || !idToken || busyKey || !entry.settlement) return;
    const st = entry.settlement;
    const msg = openEditorAfter
      ? `Hoàn tác "${entry.title} (${formatVND(st.amount)})" về trạng thái chưa đóng để chỉnh sửa?`
      : `Hoàn tác giao dịch "${entry.title} (${formatVND(st.amount)})"?`;
    if (!window.confirm(msg)) return;

    setBusyKey(`undo-st-${st.settlement_id}`);
    try {
      const res = await undoSettlement(idToken, st.settlement_id);
      await onRefreshAll();
      toast.success(`Đã hoàn tác giao dịch ${formatVND(st.amount)}.`);
      if (openEditorAfter) {
        if (entry.category === 'MANUAL' && entry.manualItem) {
          const reverted =
            res.updatedDebts.manual?.items.find(
              (m) => m.debt_id === entry.manualItem?.debt_id
            ) || {
              ...entry.manualItem,
              is_paid: false,
              paid_at: '',
              settlement_id: '',
              fund_ledger_entry_id: '',
            };
          onOpenMemberDebtManager(entry.debtorId, 'CREATE_MANUAL', reverted);
        } else {
          onOpenMemberDebtManager(entry.debtorId, 'OVERVIEW', null);
        }
      }
    } catch (err) {
      handleApiError(err);
    } finally {
      setBusyKey(null);
    }
  };

  const renderBadge = (cat: Exclude<HistoryCategory, 'ALL'>) => {
    switch (cat) {
      case 'MONTHLY':
        return (
          <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800">
            Cầu cố định tháng
          </span>
        );
      case 'BADMINTON':
        return (
          <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-amber-100 text-amber-800">
            Vãng lai / Phát sinh
          </span>
        );
      case 'DRINKING':
        return (
          <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-orange-100 text-orange-800">
            Ăn nhậu
          </span>
        );
      case 'MANUAL':
        return (
          <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-indigo-100 text-indigo-800">
            Quỹ khác / Nợ lẻ
          </span>
        );
    }
  };

  return (
    <div className="space-y-3.5">
      {/* Bộ lọc theo nguồn & tìm kiếm */}
      <div className="bg-white rounded-2xl border border-slate-200 p-3.5 space-y-3 shadow-xs">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div className="flex items-center gap-2">
            <History className="w-4 h-4 text-[#113b66]" />
            <div>
              <h2 className="text-sm font-bold text-slate-900">
                Toàn bộ lịch sử đóng tiền từng mục
              </h2>
              <p className="text-[11px] text-slate-500">
                Xem đầy đủ lịch sử đã thu, chỉnh sửa số tiền/ngày đóng hoặc hoàn tác khi gạch nhầm
              </p>
            </div>
          </div>
          <div className="text-xs bg-slate-50 border border-slate-200 rounded-xl px-3 py-1.5 shrink-0">
            <span className="text-slate-500">{filteredEntries.length} mục • </span>
            <strong className="text-emerald-700">{formatVND(totalFilteredAmount)}</strong>
          </div>
        </div>

        <div className="flex flex-wrap gap-1.5">
          {(
            [
              { id: 'ALL', label: `Tất cả (${counts.ALL})` },
              { id: 'MONTHLY', label: `[1] Cầu cố định (${counts.MONTHLY})` },
              { id: 'BADMINTON', label: `[2] VL & Phát sinh (${counts.BADMINTON})` },
              { id: 'DRINKING', label: `[3] Ăn nhậu (${counts.DRINKING})` },
              { id: 'MANUAL', label: `[4] Quỹ khác (${counts.MANUAL})` },
            ] as const
          ).map((pill) => (
            <button
              key={pill.id}
              type="button"
              onClick={() => setCategory(pill.id)}
              className={`px-2.5 py-1.5 rounded-xl text-xs font-bold transition cursor-pointer ${
                category === pill.id
                  ? 'bg-[#113b66] text-white shadow-xs'
                  : 'bg-slate-100 hover:bg-slate-200 text-slate-700'
              }`}
            >
              {pill.label}
            </button>
          ))}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
          <div className="sm:col-span-2 relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchText}
              onChange={(e) => setSearchText(e.target.value)}
              placeholder="Tìm theo tên thành viên, tháng, ghi chú..."
              className="w-full rounded-xl border border-slate-200 pl-9 pr-8 py-2 text-xs sm:text-sm"
            />
            {searchText && (
              <button
                type="button"
                onClick={() => setSearchText('')}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
                aria-label="Xóa tìm kiếm"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          <select
            value={monthFilter}
            onChange={(e) => setMonthFilter(e.target.value)}
            className="rounded-xl border border-slate-200 px-3 py-2 text-xs sm:text-sm bg-white"
          >
            <option value="">Tất cả các tháng</option>
            {monthOptions.map((m) => (
              <option key={m} value={m}>
                Tháng {m.slice(5, 7)}/{m.slice(0, 4)}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Danh sách lịch sử */}
      <div className="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden">
        {filteredEntries.length === 0 ? (
          <div className="p-8 text-center text-xs sm:text-sm text-slate-500">
            Chưa có giao dịch đóng tiền nào khớp bộ lọc hiện tại.
          </div>
        ) : (
          <div className="divide-y divide-slate-100">
            {filteredEntries.map((entry) => {
              const due = entry.monthlyDue;
              const isEditingDue = Boolean(due && editingDueId === due.due_id);
              const isBusy =
                busyKey !== null &&
                (due
                  ? busyKey.endsWith(due.due_id)
                  : entry.settlement
                  ? busyKey.endsWith(entry.settlement.settlement_id)
                  : false);

              return (
                <div key={entry.id} className="px-4 py-3 space-y-2.5">
                  <div className="flex items-center justify-between gap-2.5 flex-wrap">
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="text-sm font-bold text-slate-900 truncate">
                          {entry.title}
                        </span>
                        {renderBadge(entry.category)}
                      </div>
                      <p className="text-xs text-slate-500 mt-0.5">{entry.subtitle}</p>
                      {due && due.paid_at && (
                        <p className="text-[11px] text-slate-400 mt-0.5">
                          Ghi nhận: {formatShortDateVN(due.paid_at.slice(0, 10))}
                          {due.confirmed_by ? ` · Bởi ${due.confirmed_by}` : ''}
                        </p>
                      )}
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0 flex-wrap">
                      <span className="text-sm font-extrabold text-emerald-700 mr-1">
                        {formatVND(entry.amount)}
                      </span>

                      {isAdmin && due && (
                        <>
                          <button
                            type="button"
                            disabled={Boolean(busyKey)}
                            onClick={() => {
                              if (isEditingDue) {
                                setEditingDueId(null);
                              } else {
                                setEditingDueId(due.due_id);
                                setEditAmountStr(String(Math.round(due.amount)));
                                setEditPaidAtStr(
                                  due.paid_at ? due.paid_at.slice(0, 10) : todayStr
                                );
                                setEditCreditNote(due.credit_note || '');
                              }
                            }}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-amber-50 hover:bg-amber-100 text-amber-800 text-xs font-semibold cursor-pointer disabled:opacity-50"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                            <span>{isEditingDue ? 'Đóng' : 'Sửa'}</span>
                          </button>
                          <button
                            type="button"
                            disabled={Boolean(busyKey)}
                            onClick={() => void handleUndoMonthlyDue(due)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-slate-100 hover:bg-rose-50 hover:text-rose-700 text-slate-700 text-xs font-bold cursor-pointer disabled:opacity-50"
                          >
                            {isBusy ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            ) : (
                              <RotateCcw className="w-3.5 h-3.5" />
                            )}
                            <span>Hoàn tác</span>
                          </button>
                          <button
                            type="button"
                            disabled={Boolean(busyKey)}
                            onClick={() => void handleDeleteMonthlyDue(due)}
                            className="p-1.5 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-600 cursor-pointer disabled:opacity-50"
                            title="Xóa khoản cầu tháng này"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </>
                      )}

                      {isAdmin && entry.settlement && (
                        <>
                          <button
                            type="button"
                            disabled={Boolean(busyKey)}
                            onClick={() => void handleUndoSettlement(entry, true)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-amber-50 hover:bg-amber-100 text-amber-800 text-xs font-semibold cursor-pointer disabled:opacity-50"
                            title="Hoàn tác giao dịch để sửa số tiền / nội dung"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                            <span>Hoàn tác &amp; Sửa</span>
                          </button>
                          <button
                            type="button"
                            disabled={Boolean(busyKey)}
                            onClick={() => void handleUndoSettlement(entry, false)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-slate-100 hover:bg-rose-50 hover:text-rose-700 text-slate-700 text-xs font-bold cursor-pointer disabled:opacity-50"
                          >
                            {isBusy ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            ) : (
                              <RotateCcw className="w-3.5 h-3.5" />
                            )}
                            <span>Hoàn tác</span>
                          </button>
                        </>
                      )}
                    </div>
                  </div>

                  {isAdmin && due && isEditingDue && (
                    <div className="rounded-xl bg-slate-50 border border-slate-200 p-3 grid grid-cols-1 sm:grid-cols-12 gap-2 items-end text-xs">
                      <div className="sm:col-span-3">
                        <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                          Số tiền (VNĐ)
                        </label>
                        <input
                          type="number"
                          min={0}
                          step={1000}
                          value={editAmountStr}
                          onChange={(e) => setEditAmountStr(e.target.value)}
                          className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-bold"
                        />
                      </div>
                      <div className="sm:col-span-3">
                        <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                          Ngày đóng
                        </label>
                        <input
                          type="date"
                          value={editPaidAtStr}
                          onChange={(e) => setEditPaidAtStr(e.target.value)}
                          className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                        />
                      </div>
                      <div className="sm:col-span-4">
                        <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                          Ghi chú
                        </label>
                        <input
                          type="text"
                          value={editCreditNote}
                          onChange={(e) => setEditCreditNote(e.target.value)}
                          placeholder="Ghi chú khớp Excel..."
                          className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                        />
                      </div>
                      <div className="sm:col-span-2 flex justify-end">
                        <button
                          type="button"
                          disabled={Boolean(busyKey)}
                          onClick={() => void handleSaveMonthlyDueEdit(due)}
                          className="w-full sm:w-auto inline-flex items-center justify-center gap-1 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-bold cursor-pointer disabled:opacity-60"
                        >
                          {busyKey === `save-due-${due.due_id}` ? (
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
      </div>
    </div>
  );
}
