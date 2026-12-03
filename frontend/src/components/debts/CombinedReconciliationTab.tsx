import { Fragment, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowDownLeft,
  ArrowUpRight,
  CheckCheck,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  Edit3,
  Info,
  Link2,
  Loader2,
  QrCode,
  Scale,
  UserCog,
  Users,
  X,
} from 'lucide-react';
import type { VietQRModalData } from '../VietQRModal';
import { useAuth } from '../../contexts/AuthContext';
import { useToast } from '../../contexts/ToastContext';
import { confirmPayment, markDuePaid, markManualDebtPaid } from '../../services/api';
import MemberDebtManagerModal, { FUND_LABELS } from './MemberDebtManagerModal';
import type {
  BadmintonAdhocDueItem,
  BootstrapData,
  FundAccountId,
  SeparatedDebtsData,
  Session,
} from '../../types';
import {
  buildCombinedReconciliation,
  extractAvailableReconciliationMonths,
  type CombinedReconciliationRow,
} from '../../utils/combinedReconciliation';
import { formatShortDateVN } from '../../utils/dateFilters';
import { formatVND } from '../../utils/vietqr';
import { buildCombinedReconciliationZaloMessage } from '../../utils/zaloShare';

interface CombinedReconciliationTabProps {
  bootstrap: BootstrapData | null;
  debts: SeparatedDebtsData | null;
  sessions: Session[];
  initialMonth?: string;
  onOpenQr: (data: VietQRModalData) => void;
  onRefreshAll: () => Promise<boolean>;
}

type ConfirmModalState =
  | { mode: 'ROW'; row: CombinedReconciliationRow }
  | { mode: 'BATCH_ALL' }
  | null;

function formatMonthLabel(monthStr: string): string {
  const [y, m] = monthStr.split('-');
  return m && y ? `Tháng ${m}/${y}` : monthStr;
}

function formatSignedVND(value: number): string {
  if (value === 0) return '0đ';
  return `${value > 0 ? '+' : '−'}${formatVND(Math.abs(value))}`;
}

export function CombinedReconciliationTab({
  bootstrap,
  debts,
  sessions,
  initialMonth,
  onOpenQr,
  onRefreshAll,
}: CombinedReconciliationTabProps) {
  const { isAdmin, idToken, myMemberId, setMyMemberId, handleApiError } = useAuth();
  const navigate = useNavigate();
  const toast = useToast();
  const [editingMemberId, setEditingMemberId] = useState<string | null>(null);

  const members = bootstrap?.members || [];
  const activeCouples = useMemo(() => {
    const byId = new Map(members.map((m) => [m.member_id, m]));
    return members
      .filter((m) => m.is_active && String(m.billing_payer_id || '').trim())
      .map((m) => {
        const payer = byId.get(String(m.billing_payer_id || '').trim());
        return {
          dependentId: m.member_id,
          dependentName: m.name,
          payerId: payer?.member_id || String(m.billing_payer_id),
          payerName: payer?.name || String(m.billing_payer_id),
        };
      });
  }, [members]);
  const treasurerMemberId =
    debts?.treasurerMemberId || bootstrap?.settings.treasurer_member_id || '';
  const treasurer = useMemo(
    () => members.find((m) => m.member_id === treasurerMemberId),
    [members, treasurerMemberId]
  );

  const availableMonths = useMemo(
    () => extractAvailableReconciliationMonths(debts),
    [debts]
  );

  const [filterMonth, setFilterMonth] = useState<string>(() =>
    initialMonth && /^\d{4}-\d{2}$/.test(initialMonth) ? initialMonth : 'ALL'
  );
  const [viewMode, setViewMode] = useState<'ALL' | 'MINE'>('ALL');
  const [coupleToggledManually, setCoupleToggledManually] = useState(false);
  const [groupByCouple, setGroupByCouple] = useState<boolean>(() =>
    members.some((m) => Boolean(String(m.billing_payer_id || '').trim()))
  );
  const [expandedRowKey, setExpandedRowKey] = useState<string | null>(null);
  const [confirmModal, setConfirmModal] = useState<ConfirmModalState>(null);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  useEffect(() => {
    if (initialMonth && /^\d{4}-\d{2}$/.test(initialMonth)) {
      setFilterMonth(initialMonth);
    }
  }, [initialMonth]);

  const result = useMemo(
    () =>
      buildCombinedReconciliation({
        debts,
        members,
        sessions,
        treasurerMemberId,
        filterMonth,
        groupByCouple,
        transferPrefix: bootstrap?.settings.transfer_prefix,
        vietqrTemplate: bootstrap?.settings.vietqr_template,
      }),
    [
      debts,
      members,
      sessions,
      treasurerMemberId,
      filterMonth,
      groupByCouple,
      bootstrap?.settings.transfer_prefix,
      bootstrap?.settings.vietqr_template,
    ]
  );

  useEffect(() => {
    if (!coupleToggledManually) {
      setGroupByCouple(result.hasCoupleConfig);
    }
  }, [result.hasCoupleConfig, coupleToggledManually]);

  const monthOptions = useMemo(() => {
    if (filterMonth !== 'ALL' && !availableMonths.includes(filterMonth)) {
      return [filterMonth, ...availableMonths].sort((a, b) => b.localeCompare(a));
    }
    return availableMonths;
  }, [availableMonths, filterMonth]);

  const visibleRows = useMemo(() => {
    if (viewMode === 'MINE' && myMemberId) {
      return result.rows.filter(
        (r) => r.payerMemberId === myMemberId || r.memberIds.includes(myMemberId)
      );
    }
    return result.rows;
  }, [result.rows, viewMode, myMemberId]);

  const handleCopyZalo = async () => {
    const msg = buildCombinedReconciliationZaloMessage({
      clubName: bootstrap?.settings.club_name || 'Lông Ca Club',
      result,
      treasurer,
      appUrl: window.location.origin,
    });
    try {
      await navigator.clipboard.writeText(msg);
      toast.success('Đã copy bảng đối soát gộp (1+2+3) cho Zalo!');
    } catch {
      toast.error('Trình duyệt không cho phép copy tự động.');
    }
  };

  const canSettleSingleRow = (row: CombinedReconciliationRow): boolean => {
    const hasTreasurerBadmintonItems =
      row.monthlyDues.length > 0 ||
      row.guestDues.length > 0 ||
      row.adhocOwedDues.some((a) => a.creditor_id === treasurerMemberId);
    const hasNonTreasurerDrinking = row.memberBreakdowns.some(
      (b) => b.memberId !== treasurerMemberId && b.col3Drinking !== 0
    );
    const hasTreasurerManual = row.manualDebts.some(
      (d) =>
        d.target_type === 'CLUB_FUND' ||
        d.creditor_id === treasurerMemberId ||
        d.member_id === treasurerMemberId
    );
    return hasTreasurerBadmintonItems || hasNonTreasurerDrinking || hasTreasurerManual;
  };

  const executeSettleSingleRow = async (row: CombinedReconciliationRow) => {
    if (!isAdmin || !idToken || busy) return;
    setBusy(true);
    setActionError(null);
    try {
      // 1. Gạch nợ tiền Cầu lông tháng
      const seenDueIds = new Set<string>();
      for (const d of row.monthlyDues) {
        if (seenDueIds.has(d.due_id)) continue;
        seenDueIds.add(d.due_id);
        await markDuePaid(idToken, { dueId: d.due_id, isPaid: true });
      }

      // 2. Gạch nợ Vãng lai + Phát sinh có chủ nợ là Thủ quỹ
      const badmintonByMember = new Map<string, { attendanceIds: string[]; amount: number }>();
      for (const g of row.guestDues) {
        const entry = badmintonByMember.get(g.member_id) || { attendanceIds: [], amount: 0 };
        entry.attendanceIds.push(g.attendance_id);
        entry.amount += Math.round(Number(g.amount) || 0);
        badmintonByMember.set(g.member_id, entry);
      }
      for (const a of row.adhocOwedDues) {
        if (a.creditor_id !== treasurerMemberId) continue;
        const entry = badmintonByMember.get(a.member_id) || { attendanceIds: [], amount: 0 };
        entry.attendanceIds.push(a.attendance_id);
        entry.amount += Math.round(Number(a.amount) || 0);
        badmintonByMember.set(a.member_id, entry);
      }
      for (const [memberId, info] of badmintonByMember.entries()) {
        if (!memberId || !treasurerMemberId || info.attendanceIds.length === 0) continue;
        await confirmPayment(idToken, {
          category: 'BADMINTON',
          mode: 'ITEMS',
          fromMemberId: memberId,
          toMemberId: treasurerMemberId,
          attendanceIds: info.attendanceIds,
          amount: info.amount,
          method: 'VIETQR',
          note: 'Đối soát gộp 1+2+3',
        });
      }

      // 3. Ghi nhận đối soát phần Ăn nhậu cho từng cá nhân (trừ Thủ quỹ) qua Thủ quỹ
      for (const mb of row.memberBreakdowns) {
        if (!treasurerMemberId || mb.memberId === treasurerMemberId || mb.col3Drinking === 0) {
          continue;
        }
        if (mb.col3Drinking > 0) {
          await confirmPayment(idToken, {
            category: 'DRINKING',
            mode: 'SIMPLIFIED_TRANSFER',
            fromMemberId: mb.memberId,
            toMemberId: treasurerMemberId,
            amount: mb.col3Drinking,
            method: 'VIETQR',
            note: 'Đối soát gộp 1+2+3 qua Thủ quỹ',
          });
        } else {
          await confirmPayment(idToken, {
            category: 'DRINKING',
            mode: 'SIMPLIFIED_TRANSFER',
            fromMemberId: treasurerMemberId,
            toMemberId: mb.memberId,
            amount: Math.abs(mb.col3Drinking),
            method: 'VIETQR',
            note: 'Hoàn tiền đối soát gộp 1+2+3 từ Thủ quỹ',
          });
        }
      }

      // 4. Gạch các khoản Quỹ khác / Nợ tùy chỉnh qua Thủ quỹ trong dòng
      const seenManualIds = new Set<string>();
      for (const mDebt of row.manualDebts) {
        if (seenManualIds.has(mDebt.debt_id)) continue;
        const eligible =
          mDebt.target_type === 'CLUB_FUND' ||
          mDebt.creditor_id === treasurerMemberId ||
          mDebt.member_id === treasurerMemberId;
        if (!eligible) continue;
        seenManualIds.add(mDebt.debt_id);
        await markManualDebtPaid(idToken, {
          debtId: mDebt.debt_id,
          isPaid: true,
          method: 'VIETQR',
        });
      }

      setConfirmModal(null);
      toast.success(`Đã xác nhận đối soát gộp cho ${row.displayName}.`);
    } catch (err) {
      setActionError(handleApiError(err));
    } finally {
      await onRefreshAll();
      setBusy(false);
    }
  };

  const executeSettleBatchAll = async () => {
    if (!isAdmin || !idToken || busy || filterMonth !== 'ALL') return;
    setBusy(true);
    setActionError(null);
    try {
      // 1. Đóng tất cả Cầu tháng chưa thu
      const seenDueIds = new Set<string>();
      for (const d of debts?.badminton.monthlyDues || []) {
        if (seenDueIds.has(d.due_id)) continue;
        seenDueIds.add(d.due_id);
        await markDuePaid(idToken, { dueId: d.due_id, isPaid: true });
      }

      // 2. Gom toàn bộ Vãng lai + Phát sinh theo cặp (người nợ, chủ nợ)
      const groupedBadminton = new Map<
        string,
        { fromMemberId: string; toMemberId: string; attendanceIds: string[]; amount: number }
      >();
      const pushBadmintonItem = (
        fromMemberId: string,
        toMemberId: string,
        attendanceId: string,
        amount: number
      ) => {
        if (!fromMemberId || !toMemberId) return;
        const key = `${fromMemberId}|${toMemberId}`;
        const existing = groupedBadminton.get(key) || {
          fromMemberId,
          toMemberId,
          attendanceIds: [],
          amount: 0,
        };
        if (!existing.attendanceIds.includes(attendanceId)) {
          existing.attendanceIds.push(attendanceId);
          existing.amount += Math.round(Number(amount) || 0);
        }
        groupedBadminton.set(key, existing);
      };

      for (const g of debts?.badminton.guestDues || []) {
        pushBadmintonItem(g.member_id, treasurerMemberId, g.attendance_id, g.amount);
      }
      for (const a of debts?.badminton.adhocDues || []) {
        pushBadmintonItem(
          a.member_id,
          a.creditor_id || treasurerMemberId,
          a.attendance_id,
          a.amount
        );
      }
      for (const group of groupedBadminton.values()) {
        if (group.attendanceIds.length === 0) continue;
        await confirmPayment(idToken, {
          category: 'BADMINTON',
          mode: 'ITEMS',
          fromMemberId: group.fromMemberId,
          toMemberId: group.toMemberId,
          attendanceIds: group.attendanceIds,
          amount: group.amount,
          method: 'VIETQR',
          note: 'Chốt toàn bộ đợt đối soát gộp 1+2+3',
        });
      }

      // 3. Đối soát toàn bộ Ăn nhậu qua Thủ quỹ (từng cá nhân khác Thủ quỹ)
      for (const row of result.rows) {
        for (const mb of row.memberBreakdowns) {
          if (!treasurerMemberId || mb.memberId === treasurerMemberId || mb.col3Drinking === 0) {
            continue;
          }
          if (mb.col3Drinking > 0) {
            await confirmPayment(idToken, {
              category: 'DRINKING',
              mode: 'SIMPLIFIED_TRANSFER',
              fromMemberId: mb.memberId,
              toMemberId: treasurerMemberId,
              amount: mb.col3Drinking,
              method: 'VIETQR',
              note: 'Chốt đợt đối soát gộp 1+2+3 qua Thủ quỹ',
            });
          } else {
            await confirmPayment(idToken, {
              category: 'DRINKING',
              mode: 'SIMPLIFIED_TRANSFER',
              fromMemberId: treasurerMemberId,
              toMemberId: mb.memberId,
              amount: Math.abs(mb.col3Drinking),
              method: 'VIETQR',
              note: 'Hoàn tiền chốt đợt đối soát gộp 1+2+3',
            });
          }
        }
      }

      // 4. Gạch toàn bộ khoản Quỹ khác / Nợ tùy chỉnh đang mở
      const seenManualIds = new Set<string>();
      for (const mDebt of debts?.manual?.items || []) {
        if (seenManualIds.has(mDebt.debt_id)) continue;
        seenManualIds.add(mDebt.debt_id);
        await markManualDebtPaid(idToken, {
          debtId: mDebt.debt_id,
          isPaid: true,
          method: 'VIETQR',
        });
      }

      setConfirmModal(null);
      toast.success('Đã chốt toàn bộ đợt đối soát gộp!');
    } catch (err) {
      setActionError(handleApiError(err));
    } finally {
      await onRefreshAll();
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      {/* Tóm tắt gọn cơ chế Đối soát gộp */}
      <details className="rounded-2xl bg-sky-50/80 border border-sky-200 px-3.5 py-2 text-xs text-sky-900">
        <summary className="cursor-pointer font-semibold flex items-center gap-2 select-none">
          <Info className="w-4 h-4 text-sky-600 shrink-0" />
          <span>
            Đối soát cuối tháng qua Thủ quỹ ({result.treasurerName}) — gộp [1] Cầu tháng + [2] Vãng lai/Phát sinh + [3] Ăn nhậu thành 1 QR duy nhất
          </span>
        </summary>
        <p className="mt-1.5 pl-6 text-[11px] text-sky-800 leading-relaxed">
          Gộp 3 nguồn nợ từ tab Công nợ: <strong>[1] Cầu tháng</strong> + <strong>[2] Vãng lai &amp; Phát sinh</strong> + <strong>[3] Ăn nhậu</strong> → ra đúng 1 con số thực chuyển cuối cùng cho từng người (hoặc cặp đôi được ghép). Tiền cầu vẫn giữ nguyên vào Quỹ CLB; phần nhậu tự bù trừ qua Thủ quỹ.
        </p>
      </details>

      {/* Bộ lọc & nút thao tác */}
      <div className="bg-white rounded-2xl border border-slate-200 p-3 space-y-2.5 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 flex-wrap">
            <div className="inline-flex rounded-xl bg-slate-100 p-0.5 text-xs font-bold">
              <button
                type="button"
                onClick={() => setViewMode('ALL')}
                className={`px-3 py-1.5 rounded-lg transition cursor-pointer ${
                  viewMode === 'ALL'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Tất cả ({result.rows.length})
              </button>
              <button
                type="button"
                onClick={() => setViewMode('MINE')}
                className={`px-3 py-1.5 rounded-lg transition cursor-pointer ${
                  viewMode === 'MINE'
                    ? 'bg-white text-sky-700 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Của tôi
              </button>
            </div>

            {viewMode === 'MINE' && (
              <select
                aria-label="Chọn thành viên của bạn"
                value={myMemberId || ''}
                onChange={(e) => setMyMemberId(e.target.value)}
                className="rounded-xl border border-sky-200 bg-sky-50/60 px-2.5 py-1.5 text-xs font-semibold text-sky-900"
              >
                <option value="">-- Chọn tên của bạn --</option>
                {members
                  .filter((m) => m.is_active)
                  .map((m) => (
                    <option key={m.member_id} value={m.member_id}>
                      {m.name}
                    </option>
                  ))}
              </select>
            )}

            <select
              aria-label="Lọc theo tháng đối soát"
              value={filterMonth}
              onChange={(e) => setFilterMonth(e.target.value)}
              className="rounded-xl border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-semibold text-slate-800"
            >
              <option value="ALL">Tất cả nợ đang mở</option>
              {monthOptions.map((m) => (
                <option key={m} value={m}>
                  {formatMonthLabel(m)}
                </option>
              ))}
            </select>

            <button
              type="button"
              onClick={() => {
                setCoupleToggledManually(true);
                setGroupByCouple((prev) => !prev);
              }}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border text-xs font-bold transition cursor-pointer ${
                groupByCouple
                  ? 'bg-violet-50 border-violet-300 text-violet-800'
                  : 'bg-slate-50 border-slate-200 text-slate-600 hover:bg-slate-100'
              }`}
            >
              <Users className="w-3.5 h-3.5" />
              <span>Gộp cặp đôi: {groupByCouple ? 'Bật' : 'Tắt'}</span>
            </button>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            <button
              type="button"
              onClick={() => void handleCopyZalo()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-sky-50 hover:bg-sky-100 text-sky-800 border border-sky-200 text-xs font-bold cursor-pointer"
            >
              <Copy className="w-3.5 h-3.5" />
              <span>Copy Zalo bảng 1+2+3</span>
            </button>

            {isAdmin && filterMonth === 'ALL' && result.rows.length > 0 && (
              <button
                type="button"
                disabled={busy}
                onClick={() => setConfirmModal({ mode: 'BATCH_ALL' })}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold shadow-xs cursor-pointer disabled:opacity-50"
              >
                <CheckCheck className="w-3.5 h-3.5" />
                <span>Chốt toàn bộ đợt đối soát</span>
              </button>
            )}
          </div>
        </div>

        {/* Trạng thái & lối tắt cấu hình Gộp cặp đôi (1 người trả hộ cặp đôi) */}
        <div className="pt-2 border-t border-slate-100 flex items-center justify-between gap-2 flex-wrap text-[11px]">
          <div className="flex items-center gap-1.5 flex-wrap text-slate-600">
            <Link2 className="w-3.5 h-3.5 text-violet-600 shrink-0" />
            {activeCouples.length === 0 ? (
              <span>
                Chưa ghép cặp đôi nào (1 người trả hộ 2 người).{' '}
                {!isAdmin && 'Nhờ Thủ quỹ/Admin thiết lập trong Cài đặt → Thành viên.'}
              </span>
            ) : (
              <>
                <span className="font-semibold text-slate-700">Cặp đôi đã ghép:</span>
                {activeCouples.map((c) => (
                  <span
                    key={c.dependentId}
                    className="px-2 py-0.5 rounded-full bg-violet-50 border border-violet-200 text-violet-800 font-semibold"
                  >
                    {c.payerName} + {c.dependentName}
                  </span>
                ))}
              </>
            )}
          </div>
          {isAdmin && (
            <button
              type="button"
              onClick={() => navigate('/settings?tab=members&focus=couples')}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-violet-50 hover:bg-violet-100 text-violet-800 border border-violet-200 font-bold cursor-pointer shrink-0"
            >
              <span>{activeCouples.length === 0 ? 'Thiết lập cặp đôi →' : 'Sửa cặp đôi'}</span>
            </button>
          )}
        </div>
      </div>

      {/* Cảnh báo lọc 1 tháng khi có nhậu chéo tháng */}
      {result.hasCrossMonthDrinkingWarning && (
        <div className="rounded-2xl bg-amber-50 border border-amber-200 px-3.5 py-2.5 flex items-start gap-2.5 text-xs text-amber-900">
          <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
          <p>
            Đang lọc riêng <strong>{formatMonthLabel(filterMonth)}</strong>: số liệu Ăn nhậu chỉ
            tính các buổi trong tháng này (không gồm buổi nhậu tháng khác hoặc giao dịch trả trước
            chưa đối soát). Để chốt sạch sổ &amp; bấm <strong>Chốt toàn bộ đợt đối soát</strong>,
            hãy chọn lại <strong>&quot;Tất cả nợ đang mở&quot;</strong>.
          </p>
        </div>
      )}

      {actionError && (
        <div className="rounded-2xl bg-rose-50 border border-rose-200 p-3 flex items-start gap-2 text-xs text-rose-700">
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{actionError}</span>
        </div>
      )}

      {/* 3 thẻ tóm tắt */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
        <div className="rounded-2xl bg-white border border-rose-200 p-3.5 shadow-xs">
          <div className="flex items-center justify-between text-xs text-rose-700 font-semibold">
            <span>Thu về Thủ quỹ</span>
            <ArrowDownLeft className="w-4 h-4" />
          </div>
          <p className="text-lg font-extrabold text-rose-600 mt-1">
            {formatVND(result.summary.totalCollectFromMembers)}
          </p>
          <p className="text-[11px] text-slate-500 mt-0.5">
            Tổng tiền các thành viên chuyển về {result.treasurerName}
          </p>
        </div>

        <div className="rounded-2xl bg-white border border-emerald-200 p-3.5 shadow-xs">
          <div className="flex items-center justify-between text-xs text-emerald-700 font-semibold">
            <span>Thủ quỹ hoàn trả</span>
            <ArrowUpRight className="w-4 h-4" />
          </div>
          <p className="text-lg font-extrabold text-emerald-700 mt-1">
            {formatVND(result.summary.totalRefundToMembers)}
          </p>
          <p className="text-[11px] text-slate-500 mt-0.5">
            Hoàn cho người ứng tiền nhậu / sân phát sinh dư
          </p>
        </div>

        <div className="rounded-2xl bg-white border border-sky-200 p-3.5 shadow-xs">
          <div className="flex items-center justify-between text-xs text-sky-800 font-semibold">
            <span>Khớp Quỹ Cầu tháng + VL</span>
            <Scale className="w-4 h-4" />
          </div>
          <p className="text-lg font-extrabold text-sky-900 mt-1">
            {formatVND(result.summary.netClubFundInflow)}
          </p>
          <p className="text-[11px] text-slate-500 mt-0.5">
            Cầu tháng {formatVND(result.summary.totalCol1Monthly)} + VL{' '}
            {formatVND(result.summary.totalCol2Guest)}
            {result.summary.totalCol2ClubShuttle > 0 &&
              ` + Cầu Quỹ nhóm ${formatVND(result.summary.totalCol2ClubShuttle)}`}
          </p>
        </div>
      </div>

      {/* Danh sách đối soát */}
      {visibleRows.length === 0 ? (
        <div className="bg-white rounded-2xl border border-slate-200 p-8 text-center text-xs sm:text-sm text-slate-500">
          {viewMode === 'MINE' && !myMemberId
            ? 'Hãy chọn tên của bạn ở trên để xem khoản đối soát riêng.'
            : 'Hiện không có khoản nợ nào cần đối soát.'}
        </div>
      ) : (
        <div className="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden">
          {/* Desktop 6-column table */}
          <div className="hidden md:block overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-bold">
                <tr>
                  <th className="py-3 px-4">Thành viên / Cặp đôi</th>
                  <th className="py-3 px-3 text-right">1. Cầu tháng</th>
                  <th className="py-3 px-3 text-right">2. VL &amp; Phát sinh</th>
                  <th className="py-3 px-3 text-right">3. Ăn nhậu</th>
                  {result.summary.hasManualDebts && (
                    <th className="py-3 px-3 text-right text-indigo-700">4. Quỹ khác</th>
                  )}
                  <th className="py-3 px-3 text-right">
                    {result.summary.hasManualDebts
                      ? 'Thực chuyển (1+2+3+4)'
                      : 'Thực chuyển (1+2+3)'}
                  </th>
                  <th className="py-3 px-4 text-right">Thao tác</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {visibleRows.map((row) => {
                  const isExpanded = expandedRowKey === row.rowKey;
                  const isMine =
                    myMemberId !== null &&
                    myMemberId !== '' &&
                    (row.payerMemberId === myMemberId || row.memberIds.includes(myMemberId));
                  return (
                    <Fragment key={row.rowKey}>
                      <tr
                        className={`hover:bg-slate-50/70 ${
                          row.isTreasurerRow
                            ? 'bg-blue-50/35'
                            : isMine
                            ? 'bg-sky-50/45'
                            : ''
                        }`}
                      >
                        <td className="py-3 px-4">
                          <button
                            type="button"
                            onClick={() =>
                              setExpandedRowKey(isExpanded ? null : row.rowKey)
                            }
                            className="flex items-center gap-1.5 text-left font-bold text-slate-900 cursor-pointer"
                          >
                            {isExpanded ? (
                              <ChevronUp className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                            ) : (
                              <ChevronDown className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                            )}
                            <span>{row.displayName}</span>
                          </button>
                          <div className="flex items-center gap-1 flex-wrap mt-1 pl-5">
                            {row.isTreasurerRow && (
                              <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-blue-100 text-blue-800">
                                Thủ quỹ
                              </span>
                            )}
                            {row.isCoupleMerged && (
                              <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-violet-100 text-violet-800">
                                Gộp cặp đôi
                              </span>
                            )}
                            {row.hasNonTreasurerAdhoc && (
                              <span
                                title="Có buổi đánh lẻ do người khác ứng sân"
                                className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-amber-100 text-amber-800"
                              >
                                Có phát sinh ngoài Thủ quỹ
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="py-3 px-3 text-right font-medium text-slate-800">
                          {formatSignedVND(row.col1Monthly)}
                        </td>
                        <td className="py-3 px-3 text-right font-medium text-slate-800">
                          {formatSignedVND(row.col2BadmintonExtra)}
                        </td>
                        <td
                          className={`py-3 px-3 text-right font-medium ${
                            row.col3Drinking > 0
                              ? 'text-rose-700'
                              : row.col3Drinking < 0
                              ? 'text-emerald-700'
                              : 'text-slate-500'
                          }`}
                        >
                          {formatSignedVND(row.col3Drinking)}
                        </td>
                        {result.summary.hasManualDebts && (
                          <td
                            className={`py-3 px-3 text-right font-medium ${
                              row.col4Manual > 0
                                ? 'text-indigo-700'
                                : row.col4Manual < 0
                                ? 'text-emerald-700'
                                : 'text-slate-400'
                            }`}
                          >
                            {formatSignedVND(row.col4Manual)}
                          </td>
                        )}
                        <td className="py-3 px-3 text-right">
                          <span
                            className={`text-sm font-extrabold ${
                              row.netTotal > 0
                                ? 'text-rose-600'
                                : row.netTotal < 0
                                ? 'text-emerald-700'
                                : 'text-slate-600'
                            }`}
                          >
                            {row.netTotal > 0
                              ? `Trả ${formatVND(row.netTotal)}`
                              : row.netTotal < 0
                              ? `Nhận ${formatVND(Math.abs(row.netTotal))}`
                              : '0đ (Cân bằng)'}
                          </span>
                        </td>
                        <td className="py-3 px-4 text-right">
                          <div className="inline-flex items-center justify-end gap-1.5">
                            {row.vietQrUrl && row.qrReceiverBank && (
                              <button
                                type="button"
                                onClick={() =>
                                  onOpenQr({
                                    title:
                                      row.netTotal > 0
                                        ? `${row.payerName} → ${row.qrReceiverName}`
                                        : `${result.treasurerName} → ${row.qrReceiverName}`,
                                    subtitle: 'Đối soát gộp 1+2+3',
                                    amount: Math.abs(row.netTotal),
                                    transferContent: row.transferContent,
                                    bankName: row.qrReceiverBank!.bankName,
                                    bankBin: row.qrReceiverBank!.bankBin,
                                    accountNo: row.qrReceiverBank!.accountNo,
                                    accountName: row.qrReceiverBank!.accountName,
                                    vietQrUrl: row.vietQrUrl,
                                  })
                                }
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-[11px] font-bold cursor-pointer"
                              >
                                <QrCode className="w-3.5 h-3.5" />
                                <span>VietQR</span>
                              </button>
                            )}
                            {isAdmin && (
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => setEditingMemberId(row.payerMemberId)}
                                title="Sửa các khoản nợ / thêm nợ tùy chỉnh cho người này"
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-amber-50 hover:bg-amber-100 text-amber-800 text-[11px] font-bold cursor-pointer disabled:opacity-50"
                              >
                                <Edit3 className="w-3.5 h-3.5" />
                                <span>Sửa</span>
                              </button>
                            )}
                            {isAdmin && canSettleSingleRow(row) && (
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => setConfirmModal({ mode: 'ROW', row })}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold cursor-pointer disabled:opacity-50"
                              >
                                <CheckCircle2 className="w-3.5 h-3.5" />
                                <span>Xác nhận đã đối soát</span>
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                      {isExpanded && (
                        <tr key={`${row.rowKey}-detail`} className="bg-slate-50/90">
                          <td colSpan={result.summary.hasManualDebts ? 7 : 6} className="px-6 py-3">
                            <RowBreakdownDetail row={row} />
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Mobile cards */}
          <div className="md:hidden divide-y divide-slate-100">
            {visibleRows.map((row) => {
              const isExpanded = expandedRowKey === row.rowKey;
              return (
                <div
                  key={row.rowKey}
                  className={`p-3.5 space-y-2.5 ${row.isTreasurerRow ? 'bg-blue-50/35' : ''}`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <button
                        type="button"
                        onClick={() => setExpandedRowKey(isExpanded ? null : row.rowKey)}
                        className="flex items-center gap-1 text-sm font-bold text-slate-900 text-left cursor-pointer"
                      >
                        <span>{row.displayName}</span>
                        {isExpanded ? (
                          <ChevronUp className="w-4 h-4 text-slate-400 shrink-0" />
                        ) : (
                          <ChevronDown className="w-4 h-4 text-slate-400 shrink-0" />
                        )}
                      </button>
                      <div className="flex items-center gap-1 flex-wrap mt-1">
                        {row.isTreasurerRow && (
                          <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-blue-100 text-blue-800">
                            Thủ quỹ
                          </span>
                        )}
                        {row.isCoupleMerged && (
                          <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-violet-100 text-violet-800">
                            Gộp cặp đôi
                          </span>
                        )}
                        {row.hasNonTreasurerAdhoc && (
                          <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-amber-100 text-amber-800">
                            Có phát sinh ngoài Thủ quỹ
                          </span>
                        )}
                      </div>
                    </div>
                    <div className="text-right shrink-0">
                      <p
                        className={`text-sm font-extrabold ${
                          row.netTotal > 0
                            ? 'text-rose-600'
                            : row.netTotal < 0
                            ? 'text-emerald-700'
                            : 'text-slate-600'
                        }`}
                      >
                        {row.netTotal > 0
                          ? `Trả ${formatVND(row.netTotal)}`
                          : row.netTotal < 0
                          ? `Nhận ${formatVND(Math.abs(row.netTotal))}`
                          : '0đ (Cân bằng)'}
                      </p>
                    </div>
                  </div>

                  <div
                    className={`grid ${
                      result.summary.hasManualDebts ? 'grid-cols-2 sm:grid-cols-4' : 'grid-cols-3'
                    } gap-1.5 text-[11px] bg-slate-50 rounded-xl p-2 border border-slate-100`}
                  >
                    <div>
                      <p className="text-slate-500">1. Cầu tháng</p>
                      <p className="font-bold text-slate-800">{formatSignedVND(row.col1Monthly)}</p>
                    </div>
                    <div>
                      <p className="text-slate-500">2. VL/PS</p>
                      <p className="font-bold text-slate-800">
                        {formatSignedVND(row.col2BadmintonExtra)}
                      </p>
                    </div>
                    <div>
                      <p className="text-slate-500">3. Ăn nhậu</p>
                      <p className="font-bold text-slate-800">{formatSignedVND(row.col3Drinking)}</p>
                    </div>
                    {result.summary.hasManualDebts && (
                      <div>
                        <p className="text-indigo-700">4. Quỹ khác</p>
                        <p className="font-bold text-indigo-800">
                          {formatSignedVND(row.col4Manual)}
                        </p>
                      </div>
                    )}
                  </div>

                  {isExpanded && <RowBreakdownDetail row={row} />}

                  <div className="flex items-center justify-end gap-2">
                    {row.vietQrUrl && row.qrReceiverBank && (
                      <button
                        type="button"
                        onClick={() =>
                          onOpenQr({
                            title:
                              row.netTotal > 0
                                ? `${row.payerName} → ${row.qrReceiverName}`
                                : `${result.treasurerName} → ${row.qrReceiverName}`,
                            subtitle: 'Đối soát gộp 1+2+3',
                            amount: Math.abs(row.netTotal),
                            transferContent: row.transferContent,
                            bankName: row.qrReceiverBank!.bankName,
                            bankBin: row.qrReceiverBank!.bankBin,
                            accountNo: row.qrReceiverBank!.accountNo,
                            accountName: row.qrReceiverBank!.accountName,
                            vietQrUrl: row.vietQrUrl,
                          })
                        }
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-blue-600 text-white text-xs font-bold cursor-pointer"
                      >
                        <QrCode className="w-3.5 h-3.5" />
                        <span>VietQR</span>
                      </button>
                    )}
                    {isAdmin && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => setEditingMemberId(row.payerMemberId)}
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-amber-50 hover:bg-amber-100 text-amber-800 text-xs font-bold cursor-pointer disabled:opacity-50"
                      >
                        <UserCog className="w-3.5 h-3.5" />
                        <span>Sửa nợ</span>
                      </button>
                    )}
                    {isAdmin && canSettleSingleRow(row) && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => setConfirmModal({ mode: 'ROW', row })}
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-emerald-600 text-white text-xs font-bold cursor-pointer disabled:opacity-50"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        <span>Xác nhận đã đối soát</span>
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Modal xác nhận đối soát */}
      {confirmModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-md w-full p-5 space-y-3.5 shadow-xl border border-slate-200">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-base font-bold text-slate-900">
                {confirmModal.mode === 'ROW'
                  ? `Xác nhận đối soát: ${confirmModal.row.displayName}`
                  : 'Chốt toàn bộ đợt đối soát gộp (1+2+3)'}
              </h3>
              <button
                type="button"
                disabled={busy}
                onClick={() => setConfirmModal(null)}
                className="p-1 rounded-lg hover:bg-slate-100 text-slate-500 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {confirmModal.mode === 'ROW' ? (
              <div className="space-y-2.5 text-xs text-slate-700">
                <p>
                  Thực nhận/trả ròng:{' '}
                  <strong
                    className={
                      confirmModal.row.netTotal > 0
                        ? 'text-rose-600'
                        : confirmModal.row.netTotal < 0
                        ? 'text-emerald-700'
                        : 'text-slate-900'
                    }
                  >
                    {confirmModal.row.netTotal > 0
                      ? `Thu từ ${confirmModal.row.payerName} ${formatVND(confirmModal.row.netTotal)}`
                      : confirmModal.row.netTotal < 0
                      ? `Hoàn cho ${confirmModal.row.payerName} ${formatVND(Math.abs(confirmModal.row.netTotal))}`
                      : '0đ (tự bù trừ)'}
                  </strong>
                </p>
                <ul className="list-disc pl-4 space-y-1 text-slate-600">
                  {confirmModal.row.monthlyDues.length > 0 && (
                    <li>Đánh dấu đã đóng {confirmModal.row.monthlyDues.length} hóa đơn cầu tháng.</li>
                  )}
                  {(confirmModal.row.guestDues.length > 0 ||
                    confirmModal.row.adhocOwedDues.some(
                      (a) => a.creditor_id === treasurerMemberId
                    )) && (
                    <li>Gạch nợ vãng lai / cầu phát sinh thuộc Thủ quỹ.</li>
                  )}
                  {confirmModal.row.memberBreakdowns.some(
                    (b) => b.memberId !== treasurerMemberId && b.col3Drinking !== 0
                  ) && (
                    <li>
                      Ghi nhận giao dịch cân bằng Ăn nhậu qua Thủ quỹ {result.treasurerName}.
                    </li>
                  )}
                  {confirmModal.row.manualDebts.length > 0 && (
                    <li>
                      Gạch {confirmModal.row.manualDebts.length} khoản Quỹ khác / Nợ tùy chỉnh.
                    </li>
                  )}
                </ul>

                {confirmModal.row.hasNonTreasurerAdhoc && (
                  <div className="rounded-xl bg-amber-50 border border-amber-200 p-2.5 text-[11px] text-amber-900 flex items-start gap-2">
                    <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                    <p>
                      Dòng này có buổi <strong>cầu phát sinh do người khác ứng sân</strong> (không
                      phải Thủ quỹ). Khi đối soát lẻ từng người, các khoản đó sẽ{' '}
                      <strong>được giữ nguyên</strong> để không làm mất quyền thu của người ứng sân
                      — hãy dùng nút <strong>&quot;Chốt toàn bộ đợt đối soát&quot;</strong> hoặc
                      gạch riêng ở tab <strong>Công nợ tách biệt</strong>.
                    </p>
                  </div>
                )}
              </div>
            ) : (
              <div className="space-y-2 text-xs text-slate-700">
                <p>
                  Hệ thống sẽ lần lượt gạch sạch tất cả khoản đang mở trong{' '}
                  <strong>{result.rows.length} dòng</strong>:
                </p>
                <ul className="list-disc pl-4 space-y-1 text-slate-600">
                  <li>{debts?.badminton.monthlyDues.length || 0} hóa đơn cầu tháng</li>
                  <li>
                    {(debts?.badminton.guestDues.length || 0) +
                      (debts?.badminton.adhocDues.length || 0)}{' '}
                    khoản vãng lai &amp; cầu phát sinh
                  </li>
                  <li>Toàn bộ công nợ ăn nhậu đối soát qua Thủ quỹ {result.treasurerName}</li>
                  {(debts?.manual?.items.length || 0) > 0 && (
                    <li>{debts?.manual?.items.length || 0} khoản Quỹ khác / Nợ tùy chỉnh</li>
                  )}
                </ul>
              </div>
            )}

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => setConfirmModal(null)}
                className="px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold cursor-pointer"
              >
                Hủy
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() =>
                  confirmModal.mode === 'ROW'
                    ? void executeSettleSingleRow(confirmModal.row)
                    : void executeSettleBatchAll()
                }
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold cursor-pointer disabled:opacity-60"
              >
                {busy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>{busy ? 'Đang xử lý...' : 'Xác nhận chốt'}</span>
              </button>
            </div>
          </div>
        </div>
      )}
      {/* Modal chỉnh sửa nợ trực tiếp theo thành viên */}
      <MemberDebtManagerModal
        isOpen={Boolean(editingMemberId)}
        initialMemberId={editingMemberId || undefined}
        members={members}
        debts={debts}
        sessions={sessions}
        treasurerMemberId={treasurerMemberId}
        onClose={() => setEditingMemberId(null)}
        onSuccess={async () => {
          await onRefreshAll();
        }}
      />
    </div>
  );
}

function RowBreakdownDetail({ row }: { row: CombinedReconciliationRow }) {
  return (
    <div className="space-y-2.5 text-[11px] text-slate-700">
      {row.isCoupleMerged && row.memberBreakdowns.length > 0 && (
        <div className="space-y-1">
          <p className="font-bold text-slate-800">Chi tiết theo thành viên trong nhóm:</p>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
            {row.memberBreakdowns.map((mb) => (
              <div
                key={mb.memberId}
                className="rounded-lg bg-white border border-slate-200 px-2.5 py-1.5 flex items-center justify-between gap-2"
              >
                <div>
                  <span className="font-bold text-slate-900">{mb.memberName}</span>
                  <span className="text-slate-500 ml-1.5">
                    (Tháng {formatSignedVND(mb.col1Monthly)}, VL/PS{' '}
                    {formatSignedVND(mb.col2BadmintonExtra)}, Nhậu{' '}
                    {formatSignedVND(mb.col3Drinking)}
                    {mb.col4Manual !== 0 ? `, Quỹ khác ${formatSignedVND(mb.col4Manual)}` : ''})
                  </span>
                </div>
                <span className="font-extrabold text-slate-900">
                  {formatSignedVND(mb.netTotal)}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {row.monthlyDues.length > 0 && (
        <div>
          <p className="font-bold text-slate-800">1. Hóa đơn cầu tháng:</p>
          <ul className="list-disc pl-4 text-slate-600">
            {row.monthlyDues.map((d) => (
              <li key={d.due_id}>
                {d.member_name} — Tháng {d.month.slice(5, 7)}/{d.month.slice(0, 4)}:{' '}
                <strong>{formatVND(d.amount)}</strong>
              </li>
            ))}
          </ul>
        </div>
      )}

      {(row.guestDues.length > 0 ||
        row.adhocOwedDues.length > 0 ||
        row.adhocReceivableDues.length > 0) && (
        <div>
          <p className="font-bold text-slate-800">2. Vãng lai &amp; Cầu phát sinh:</p>
          <ul className="list-disc pl-4 text-slate-600">
            {row.guestDues.map((g) => (
              <li key={g.attendance_id}>
                Vãng lai {g.member_name} ({formatShortDateVN(g.session_date)} - {g.session_title}):{' '}
                <strong>+{formatVND(g.amount)}</strong>
              </li>
            ))}
            {row.adhocOwedDues.map((a: BadmintonAdhocDueItem) => (
              <li key={a.attendance_id}>
                {a.member_name} đánh phát sinh ({formatShortDateVN(a.session_date)} -{' '}
                {a.session_title}, ứng: {a.creditor_name}):{' '}
                <strong>+{formatVND(a.amount)}</strong>
              </li>
            ))}
            {row.adhocReceivableDues.map((a: BadmintonAdhocDueItem) => (
              <li key={`rec-${a.attendance_id}`}>
                Ứng sân phát sinh thu từ {a.member_name} ({formatShortDateVN(a.session_date)}):{' '}
                <strong className="text-emerald-700">−{formatVND(a.amount)}</strong>
              </li>
            ))}
          </ul>
        </div>
      )}

      {row.col3Drinking !== 0 && (
        <p className="text-slate-600">
          <strong>3. Ăn nhậu ròng:</strong>{' '}
          {row.col3Drinking > 0
            ? `Cần bù thêm ${formatVND(row.col3Drinking)}`
            : `Đã ứng dư được nhận lại ${formatVND(Math.abs(row.col3Drinking))}`}
        </p>
      )}

      {row.manualDebts.length > 0 && (
        <div>
          <p className="font-bold text-indigo-800">4. Khoản nợ tùy chỉnh / Quỹ khác:</p>
          <ul className="list-disc pl-4 text-slate-600">
            {row.manualDebts.map((m) => (
              <li key={m.debt_id}>
                {m.member_name} — {m.title} ({formatShortDateVN(m.date)},{' '}
                {m.target_type === 'CLUB_FUND'
                  ? FUND_LABELS[(m.fund_id as FundAccountId) || 'OPERATING_FUND'] || 'Quỹ CLB'
                  : m.creditor_name}
                ):{' '}
                <strong
                  className={
                    m.direction === 'CREDITOR_OWES' ? 'text-emerald-700' : 'text-rose-600'
                  }
                >
                  {m.direction === 'CREDITOR_OWES' ? '−' : '+'}
                  {formatVND(m.amount)}
                </strong>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
