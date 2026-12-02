import { useMemo, useState } from 'react';
import {
  ArrowDownCircle,
  ArrowUpCircle,
  Clock,
  History,
  Layers,
  PackagePlus,
  SlidersHorizontal,
  Trash2,
  X,
} from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { useToast } from '../../contexts/ToastContext';
import { saveMonthlyContributions, saveMonthlyFundTransactions } from '../../services/api';
import type {
  ClubFundTransaction,
  Member,
  Session,
  SettingsMap,
  ShuttleContributionItem,
  ShuttleInventoryLot,
} from '../../types';
import { formatShuttleStock } from '../../utils/badmintonCost';
import { formatShortDateVN, getTodayDateStr } from '../../utils/dateFilters';
import { formatVND } from '../../utils/vietqr';

export type ShuttleActionMode = 'IMPORT' | 'EXPORT' | 'ADJUST';
export type ImportSourceType =
  | 'FUND_PURCHASE'
  | 'CONTRIB_NEXT_BILL'
  | 'CONTRIB_PAID_FROM_FUND';
export type AdjustMode = 'SET_ACTUAL' | 'DELTA';

export interface ShuttleRestockModalProps {
  activeMonth: string;
  currentStockQty: number;
  shuttleLots?: ShuttleInventoryLot[];
  settings?: SettingsMap;
  members: Member[];
  existingTransactions: ClubFundTransaction[];
  existingContributions: ShuttleContributionItem[];
  sessions?: Session[];
  isEditor?: boolean;
  onClose: () => void;
  onSuccess: () => Promise<boolean | void>;
}

interface ShuttleLedgerDisplayItem {
  id: string;
  sourceKind: 'TX' | 'CONTRIB' | 'SESSION';
  badgeLabel: string;
  badgeClass: string;
  dateStr: string;
  timeStr: string;
  sortKey: string;
  piecesDelta: number;
  amount: number;
  memberName?: string;
  note: string;
  canDelete: boolean;
}

function getCurrentTimeHHMM(): string {
  const d = new Date();
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
}

function extractTimeHHMM(isoStr?: string): string {
  if (!isoStr) return '';
  const m = isoStr.match(/T(\d{2}:\d{2})/);
  return m ? m[1] : '';
}

function formatPiecesDelta(delta: number, perTube: number): string {
  const sign = delta > 0 ? '+' : delta < 0 ? '−' : '';
  const abs = Math.abs(Math.round(delta));
  const tubes = Math.floor(abs / perTube);
  const rem = abs % perTube;
  if (tubes > 0 && rem > 0) return `${sign}${tubes} ống ${rem} cái (${sign}${abs})`;
  if (tubes > 0) return `${sign}${tubes} ống (${sign}${abs} cái)`;
  return `${sign}${abs} cái`;
}

/**
 * Modal quản lý toàn diện Kho cầu CLB:
 * - Nhập kho (Quỹ mua thêm / Thành viên góp cầu / Thành viên mua ngoài) theo Ống + Cái
 * - Xuất / Đã sử dụng theo Ống + Cái (kèm người dùng, ngày giờ, ghi chú)
 * - Chỉnh tay / Kiểm kê (đặt số Ống + Cái thực tế hoặc cộng/trừ chênh lệch)
 * - Nhật ký Kho cầu minh bạch (hợp nhất Thu/Chi kho + Góp/Mua ngoài + Buổi chơi dùng cầu kho)
 */
export function ShuttleRestockModal({
  activeMonth,
  currentStockQty,
  shuttleLots = [],
  settings,
  members,
  existingTransactions,
  existingContributions,
  sessions = [],
  isEditor = true,
  onClose,
  onSuccess,
}: ShuttleRestockModalProps) {
  const { idToken, handleApiError } = useAuth();
  const toast = useToast();

  const perTube = settings?.shuttles_per_tube === 10 ? 10 : 12;
  const defaultPiecePrice = Math.max(0, Math.round(Number(settings?.shuttle_price) || 25000));
  const defaultTubePrice = defaultPiecePrice * perTube;

  const activeMembers = useMemo(
    () => [...members.filter((m) => m.is_active)].sort((a, b) => a.name.localeCompare(b.name, 'vi')),
    [members]
  );
  const memberNameById = useMemo(
    () => new Map(members.map((m) => [m.member_id, m.name])),
    [members]
  );

  const [modalTab, setModalTab] = useState<'ACTION' | 'LOTS' | 'HISTORY'>(
    isEditor ? 'ACTION' : 'LOTS'
  );
  const [showAllLots, setShowAllLots] = useState<boolean>(false);
  const [actionMode, setActionMode] = useState<ShuttleActionMode>('IMPORT');
  const [importSource, setImportSource] = useState<ImportSourceType>('FUND_PURCHASE');
  const [adjustMode, setAdjustMode] = useState<AdjustMode>('SET_ACTUAL');
  const [deltaSign, setDeltaSign] = useState<1 | -1>(1);

  const initStockSafe = Math.max(0, Math.round(currentStockQty));
  const [tubesStr, setTubesStr] = useState<string>('4');
  const [piecesStr, setPiecesStr] = useState<string>('0');
  const [tubePriceStr, setTubePriceStr] = useState<string>(String(defaultTubePrice));
  const [customTotalStr, setCustomTotalStr] = useState<string>('');

  const [date, setDate] = useState<string>(() => {
    const today = getTodayDateStr();
    return today.startsWith(activeMonth) ? today : `${activeMonth}-01`;
  });
  const [time, setTime] = useState<string>(() => getCurrentTimeHHMM());
  const [memberId, setMemberId] = useState<string>('');
  const [note, setNote] = useState<string>('');
  const [busy, setBusy] = useState(false);

  const switchActionMode = (next: ShuttleActionMode) => {
    setActionMode(next);
    setCustomTotalStr('');
    if (next === 'IMPORT') {
      setTubesStr(importSource === 'FUND_PURCHASE' ? '4' : '1');
      setPiecesStr('0');
      setTubePriceStr(String(defaultTubePrice));
      if (importSource !== 'FUND_PURCHASE' && !memberId) {
        setMemberId(
          activeMembers.find((m) => m.type === 'MAIN')?.member_id ||
            activeMembers[0]?.member_id ||
            ''
        );
      }
    } else if (next === 'EXPORT') {
      setTubesStr('0');
      setPiecesStr('6');
    } else {
      if (adjustMode === 'SET_ACTUAL') {
        setTubesStr(String(Math.floor(initStockSafe / perTube)));
        setPiecesStr(String(initStockSafe % perTube));
      } else {
        setTubesStr('0');
        setPiecesStr('1');
      }
    }
  };

  const switchImportSource = (src: ImportSourceType) => {
    setImportSource(src);
    setCustomTotalStr('');
    setTubesStr(src === 'FUND_PURCHASE' ? '4' : '1');
    setPiecesStr('0');
    setTubePriceStr(String(defaultTubePrice));
    if (src !== 'FUND_PURCHASE' && !memberId) {
      setMemberId(
        activeMembers.find((m) => m.type === 'MAIN')?.member_id ||
          activeMembers[0]?.member_id ||
          ''
      );
    }
  };

  const switchAdjustMode = (next: AdjustMode) => {
    setAdjustMode(next);
    if (next === 'SET_ACTUAL') {
      setTubesStr(String(Math.floor(initStockSafe / perTube)));
      setPiecesStr(String(initStockSafe % perTube));
    } else {
      setTubesStr('0');
      setPiecesStr('1');
    }
  };

  const tubesNum = Math.max(0, Math.round(Number(tubesStr) || 0));
  const piecesNum = Math.max(0, Math.round(Number(piecesStr) || 0));
  const inputTotalPieces = tubesNum * perTube + piecesNum;
  const tubePriceNum = Math.max(0, Math.round(Number(tubePriceStr) || 0));

  const computedPiecesDelta = useMemo(() => {
    if (actionMode === 'IMPORT') return inputTotalPieces;
    if (actionMode === 'EXPORT') return -inputTotalPieces;
    if (adjustMode === 'SET_ACTUAL') return inputTotalPieces - currentStockQty;
    return deltaSign * inputTotalPieces;
  }, [actionMode, adjustMode, currentStockQty, deltaSign, inputTotalPieces]);

  const autoAmount = useMemo(() => {
    if (actionMode !== 'IMPORT' || inputTotalPieces <= 0) return 0;
    return Math.round((inputTotalPieces / perTube) * tubePriceNum);
  }, [actionMode, inputTotalPieces, perTube, tubePriceNum]);

  const computedAmount = useMemo(() => {
    if (actionMode !== 'IMPORT') return 0;
    if (customTotalStr.trim() !== '') {
      return Math.max(0, Math.round(Number(customTotalStr) || 0));
    }
    return autoAmount;
  }, [actionMode, autoAmount, customTotalStr]);

  const historyItems = useMemo<ShuttleLedgerDisplayItem[]>(() => {
    const items: ShuttleLedgerDisplayItem[] = [];

    // 1. Giao dịch Kho cầu trong fund_ledger (nhập mua, checklist đầu tháng, xuất dùng, chỉnh tay)
    for (const tx of existingTransactions) {
      if (tx.fund_id !== 'SHUTTLE_INVENTORY') continue;
      const delta = Math.round(Number(tx.shuttle_qty_delta) || 0);
      const tStr = extractTimeHHMM(tx.created_at);
      const mName = tx.member_id ? memberNameById.get(tx.member_id) || tx.member_id : undefined;
      const isManual = tx.entry_type !== 'TRANSFER_IN' && tx.entry_type !== 'TRANSFER_OUT';

      let badgeLabel = 'Kiểm kê / Chỉnh tay';
      let badgeClass = 'bg-slate-100 text-slate-700';
      if (tx.category === 'SHUTTLE_PURCHASE' && delta > 0) {
        badgeLabel = 'Nhập kho (Quỹ mua)';
        badgeClass = 'bg-emerald-100 text-emerald-800';
      } else if (delta < 0) {
        badgeLabel = 'Xuất / Đã sử dụng';
        badgeClass = 'bg-amber-100 text-amber-800';
      } else if (delta > 0) {
        badgeLabel = 'Chỉnh tăng kho';
        badgeClass = 'bg-teal-100 text-teal-800';
      }

      items.push({
        id: tx.id,
        sourceKind: 'TX',
        badgeLabel,
        badgeClass,
        dateStr: tx.date,
        timeStr: tStr,
        sortKey: `${tx.date}T${tStr || '00:00'}`,
        piecesDelta: delta,
        amount: tx.amount || 0,
        memberName: mName,
        note: tx.note || '',
        canDelete: Boolean(isEditor && isManual),
      });
    }

    // 2. Thành viên góp cầu / mua ngoài (shuttle_contributions trong Hóa đơn tháng)
    for (const c of existingContributions) {
      const tubes = Math.max(0, Number(c.tube_qty) || 0);
      const pieces = Math.round(tubes * perTube);
      if (pieces <= 0) continue;
      const cDate = c.created_at?.slice(0, 10) || `${activeMonth}-01`;
      const tStr = extractTimeHHMM(c.created_at);
      const isPaidFromFund = c.settlement_mode === 'PAID_FROM_FUND';
      const mName = c.member_name || memberNameById.get(c.member_id) || c.member_id;

      items.push({
        id: c.id,
        sourceKind: 'CONTRIB',
        badgeLabel: isPaidFromFund ? 'Mua ngoài (Quỹ hoàn)' : 'Góp cầu (Trừ T.sau)',
        badgeClass: isPaidFromFund
          ? 'bg-sky-100 text-sky-800'
          : 'bg-violet-100 text-violet-800',
        dateStr: cDate,
        timeStr: tStr,
        sortKey: `${cDate}T${tStr || '00:00'}`,
        piecesDelta: pieces,
        amount: Math.max(0, Math.round(Number(c.amount) || 0)),
        memberName: mName,
        note: c.note || '',
        canDelete: Boolean(isEditor),
      });
    }

    // 3. Các buổi đánh dùng cầu trong Kho CLB ở tháng đang xem
    for (const s of sessions) {
      if (s.type !== 'BADMINTON' || !s.date.startsWith(activeMonth)) continue;
      const qty = Math.max(0, Math.round(Number(s.shuttle_qty) || 0));
      if (qty <= 0 || !s.cost_detail) continue;
      try {
        const parsed = JSON.parse(s.cost_detail) as { shuttleSource?: string };
        if (parsed?.shuttleSource !== 'CLUB_FUND') continue;
      } catch {
        continue;
      }
      items.push({
        id: s.session_id,
        sourceKind: 'SESSION',
        badgeLabel: s.billing_mode === 'AD_HOC' ? 'Buổi Phát sinh' : 'Buổi Cố định',
        badgeClass: 'bg-rose-100 text-rose-800',
        dateStr: s.date,
        timeStr: '',
        sortKey: `${s.date}T20:00`,
        piecesDelta: -qty,
        amount: 0,
        memberName: s.payer_name || undefined,
        note: s.title,
        canDelete: false,
      });
    }

    return items.sort((a, b) => b.sortKey.localeCompare(a.sortKey));
  }, [activeMonth, existingContributions, existingTransactions, isEditor, memberNameById, perTube, sessions]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!idToken || !isEditor || busy) return;
    if (computedPiecesDelta === 0) {
      toast.error('Số lượng cầu thay đổi phải khác 0.');
      return;
    }
    setBusy(true);
    try {
      const chosenMember = memberId ? members.find((m) => m.member_id === memberId) : undefined;
      const timeLabel = `${formatShortDateVN(date)}${time ? ` ${time}` : ''}`;
      const actorPart = chosenMember ? ` · ${chosenMember.name}` : '';
      const isoCreatedAt = `${date}T${time || '12:00'}:00+07:00`;
      const userNote = note.trim();

      if (actionMode === 'IMPORT' && importSource !== 'FUND_PURCHASE') {
        if (!chosenMember) {
          toast.error('Vui lòng chọn thành viên góp / mua ngoài cầu.');
          setBusy(false);
          return;
        }
        const tubeQtyExact = Number((inputTotalPieces / perTube).toFixed(6));
        const modeLabel =
          importSource === 'CONTRIB_PAID_FROM_FUND' ? 'Mua ngoài (Quỹ hoàn)' : 'Góp cầu (trừ T.sau)';
        const qtyLabel = formatShuttleStock(inputTotalPieces, perTube);
        const fullNote = userNote
          ? `[${modeLabel} · ${timeLabel} · ${chosenMember.name}] ${userNote}`
          : `[${modeLabel} · ${timeLabel}] ${chosenMember.name} ${
              importSource === 'CONTRIB_PAID_FROM_FUND' ? 'mua ngoài' : 'góp'
            } ${qtyLabel}`;

        const newContrib: ShuttleContributionItem = {
          id: `CNT_${Date.now()}`,
          member_id: chosenMember.member_id,
          member_name: chosenMember.name,
          tube_qty: tubeQtyExact,
          unit_price: tubePriceNum,
          amount: computedAmount,
          contribution_timing: 'PREV_MONTH',
          settlement_mode:
            importSource === 'CONTRIB_PAID_FROM_FUND' ? 'PAID_FROM_FUND' : 'DEDUCT_NEXT_BILL',
          note: fullNote,
          created_at: isoCreatedAt,
        };
        await saveMonthlyContributions(idToken, {
          month: activeMonth,
          contributions: [...existingContributions, newContrib],
        });
      } else {
        const manualExisting = existingTransactions.filter(
          (t) => t.entry_type !== 'TRANSFER_IN' && t.entry_type !== 'TRANSFER_OUT'
        );

        let newTx: ClubFundTransaction;
        if (actionMode === 'IMPORT') {
          const qtyLabel = formatShuttleStock(Math.abs(computedPiecesDelta), perTube);
          const fullNote = userNote
            ? `[Quỹ mua thêm · ${timeLabel}${actorPart}] ${userNote}`
            : `[Quỹ mua thêm · ${timeLabel}${actorPart}] Nhập ${qtyLabel} vào Kho CLB`;
          newTx = {
            id: `FND_${Date.now()}`,
            date,
            type: 'EXPENSE',
            entry_type: 'EXPENSE',
            fund_id: 'SHUTTLE_INVENTORY',
            category: 'SHUTTLE_PURCHASE',
            amount: computedAmount,
            shuttle_qty_delta: Math.abs(computedPiecesDelta),
            shuttle_unit_price: Math.round(computedAmount / Math.max(1, Math.abs(computedPiecesDelta))),
            ...(chosenMember ? { member_id: chosenMember.member_id } : {}),
            note: fullNote,
            created_at: isoCreatedAt,
          };
        } else if (actionMode === 'EXPORT') {
          const qtyLabel = formatShuttleStock(Math.abs(computedPiecesDelta), perTube);
          const fullNote = userNote
            ? `[Xuất / Đã dùng · ${timeLabel}${actorPart}] ${userNote}`
            : `[Xuất / Đã dùng · ${timeLabel}${actorPart}] Xuất kho ${qtyLabel}`;
          newTx = {
            id: `FND_${Date.now()}`,
            date,
            type: 'EXPENSE',
            entry_type: 'ADJUSTMENT',
            fund_id: 'SHUTTLE_INVENTORY',
            category: 'SHUTTLE_USAGE',
            amount: 0,
            shuttle_qty_delta: -Math.abs(computedPiecesDelta),
            ...(chosenMember ? { member_id: chosenMember.member_id } : {}),
            note: fullNote,
            created_at: isoCreatedAt,
          };
        } else {
          const deltaLabel = formatPiecesDelta(computedPiecesDelta, perTube);
          const modeTag =
            adjustMode === 'SET_ACTUAL'
              ? `Chỉnh tay tồn -> ${formatShuttleStock(inputTotalPieces, perTube)}`
              : 'Kiểm kê chênh lệch';
          const fullNote = userNote
            ? `[${modeTag} · ${timeLabel}${actorPart}] ${userNote}`
            : `[${modeTag} · ${timeLabel}${actorPart}] Điều chỉnh ${deltaLabel}`;
          newTx = {
            id: `FND_${Date.now()}`,
            date,
            type: computedPiecesDelta >= 0 ? 'INCOME' : 'EXPENSE',
            entry_type: 'ADJUSTMENT',
            fund_id: 'SHUTTLE_INVENTORY',
            category: 'SHUTTLE_USAGE',
            amount: 0,
            shuttle_qty_delta: computedPiecesDelta,
            ...(chosenMember ? { member_id: chosenMember.member_id } : {}),
            note: fullNote,
            created_at: isoCreatedAt,
          };
        }

        await saveMonthlyFundTransactions(idToken, {
          month: activeMonth,
          transactions: [...manualExisting, newTx],
        });
      }

      await onSuccess();
      setNote('');
      setCustomTotalStr('');
      toast.success('Đã cập nhật Kho cầu CLB.');
      onClose();
    } catch (err) {
      handleApiError(err);
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteHistoryItem = async (item: ShuttleLedgerDisplayItem) => {
    if (!idToken || !isEditor || !item.canDelete || busy) return;
    if (!window.confirm(`Xóa dòng kho cầu "${item.note || item.badgeLabel}"?`)) return;
    setBusy(true);
    try {
      if (item.sourceKind === 'TX') {
        const nextTxs = existingTransactions.filter(
          (t) =>
            t.entry_type !== 'TRANSFER_IN' &&
            t.entry_type !== 'TRANSFER_OUT' &&
            t.id !== item.id
        );
        await saveMonthlyFundTransactions(idToken, {
          month: activeMonth,
          transactions: nextTxs,
        });
      } else if (item.sourceKind === 'CONTRIB') {
        const nextContribs = existingContributions.filter((c) => c.id !== item.id);
        await saveMonthlyContributions(idToken, {
          month: activeMonth,
          contributions: nextContribs,
        });
      }
      await onSuccess();
      toast.success('Đã xóa dòng nhật ký Kho cầu.');
    } catch (err) {
      handleApiError(err);
    } finally {
      setBusy(false);
    }
  };

  const nextStockQty = currentStockQty + computedPiecesDelta;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Quản lý Kho cầu CLB"
      className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full sm:max-w-xl bg-white rounded-t-3xl sm:rounded-2xl shadow-2xl p-5 pb-[calc(1.25rem+env(safe-area-inset-bottom))] space-y-3.5 max-h-[90vh] overflow-y-auto"
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-teal-50 text-teal-700 flex items-center justify-center shrink-0">
              <PackagePlus className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-base font-bold text-slate-900">Quản lý Kho cầu CLB</h3>
              <p className="text-[11px] text-slate-500">
                Hiện còn:{' '}
                <strong className={currentStockQty <= 0 ? 'text-rose-600' : 'text-teal-800'}>
                  {formatShuttleStock(currentStockQty, perTube)}
                </strong>{' '}
                · Quy ước {perTube} cái/ống
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-8 h-8 rounded-full bg-slate-100 hover:bg-slate-200 flex items-center justify-center text-slate-600 cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Modal tabs */}
        <div className={`grid gap-1 bg-slate-100 p-1 rounded-xl ${isEditor ? 'grid-cols-3' : 'grid-cols-2'}`}>
          {isEditor && (
            <button
              type="button"
              onClick={() => setModalTab('ACTION')}
              className={`py-1.5 px-2 rounded-lg text-[11px] sm:text-xs font-bold flex items-center justify-center gap-1 cursor-pointer transition ${
                modalTab === 'ACTION'
                  ? 'bg-white text-teal-800 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <SlidersHorizontal className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">Nhập / Xuất</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => setModalTab('LOTS')}
            className={`py-1.5 px-2 rounded-lg text-[11px] sm:text-xs font-bold flex items-center justify-center gap-1 cursor-pointer transition ${
              modalTab === 'LOTS'
                ? 'bg-white text-teal-800 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Layers className="w-3.5 h-3.5 shrink-0" />
            <span className="truncate">
              Lô cầu ({shuttleLots.filter((l) => l.remainingQty > 0).length})
            </span>
          </button>
          <button
            type="button"
            onClick={() => setModalTab('HISTORY')}
            className={`py-1.5 px-2 rounded-lg text-[11px] sm:text-xs font-bold flex items-center justify-center gap-1 cursor-pointer transition ${
              modalTab === 'HISTORY'
                ? 'bg-white text-teal-800 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <History className="w-3.5 h-3.5 shrink-0" />
            <span className="truncate">Nhật ký ({historyItems.length})</span>
          </button>
        </div>

        {/* TAB 1: NHẬP / XUẤT / CHỈNH TAY */}
        {modalTab === 'ACTION' && isEditor ? (
          <form onSubmit={handleSubmit} className="space-y-3.5">
            {/* 3 chế độ chính */}
            <div className="grid grid-cols-3 gap-1.5">
              {[
                {
                  id: 'IMPORT' as const,
                  label: 'Nhập kho (+)',
                  icon: ArrowDownCircle,
                  activeCls: 'bg-emerald-600 text-white border-emerald-600',
                },
                {
                  id: 'EXPORT' as const,
                  label: 'Xuất / Đã dùng (−)',
                  icon: ArrowUpCircle,
                  activeCls: 'bg-amber-600 text-white border-amber-600',
                },
                {
                  id: 'ADJUST' as const,
                  label: 'Chỉnh tay tồn',
                  icon: SlidersHorizontal,
                  activeCls: 'bg-teal-700 text-white border-teal-700',
                },
              ].map((m) => {
                const Icon = m.icon;
                const active = actionMode === m.id;
                return (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => switchActionMode(m.id)}
                    className={`py-2 px-2 rounded-xl border text-xs font-bold flex items-center justify-center gap-1 cursor-pointer transition ${
                      active
                        ? `${m.activeCls} shadow-xs`
                        : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5 shrink-0" />
                    <span className="truncate">{m.label}</span>
                  </button>
                );
              })}
            </div>

            {/* Nguồn nhập khi đang chọn Nhập kho */}
            {actionMode === 'IMPORT' && (
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-1.5">
                {[
                  {
                    id: 'FUND_PURCHASE' as const,
                    title: 'Quỹ CLB mua thêm',
                    sub: 'Trích tiền Kho cầu',
                  },
                  {
                    id: 'CONTRIB_NEXT_BILL' as const,
                    title: 'Thành viên góp cầu',
                    sub: 'Trừ vào hóa đơn T.sau',
                  },
                  {
                    id: 'CONTRIB_PAID_FROM_FUND' as const,
                    title: 'Mua ngoài / Mua hộ',
                    sub: 'Quỹ hoàn tiền ngay',
                  },
                ].map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => switchImportSource(opt.id)}
                    className={`text-left p-2.5 rounded-xl border transition cursor-pointer ${
                      importSource === opt.id
                        ? 'bg-emerald-50 border-emerald-400 text-emerald-950 ring-1 ring-emerald-300'
                        : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                    }`}
                  >
                    <p className="text-xs font-bold leading-snug">{opt.title}</p>
                    <p className="text-[10px] text-slate-500 mt-0.5">{opt.sub}</p>
                  </button>
                ))}
              </div>
            )}

            {/* Chế độ chỉnh tay khi đang chọn Chỉnh tay tồn */}
            {actionMode === 'ADJUST' && (
              <div className="space-y-2">
                <div className="grid grid-cols-2 gap-1.5 bg-slate-50 p-1 rounded-xl border border-slate-200">
                  <button
                    type="button"
                    onClick={() => switchAdjustMode('SET_ACTUAL')}
                    className={`py-1.5 px-2 rounded-lg text-xs font-bold cursor-pointer ${
                      adjustMode === 'SET_ACTUAL'
                        ? 'bg-teal-700 text-white'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Đặt tồn thực tế trong tủ
                  </button>
                  <button
                    type="button"
                    onClick={() => switchAdjustMode('DELTA')}
                    className={`py-1.5 px-2 rounded-lg text-xs font-bold cursor-pointer ${
                      adjustMode === 'DELTA'
                        ? 'bg-teal-700 text-white'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Cộng / Trừ chênh lệch
                  </button>
                </div>

                {adjustMode === 'DELTA' && (
                  <div className="grid grid-cols-2 gap-1.5">
                    <button
                      type="button"
                      onClick={() => setDeltaSign(1)}
                      className={`py-1.5 rounded-xl border text-xs font-bold cursor-pointer ${
                        deltaSign === 1
                          ? 'bg-emerald-600 text-white border-emerald-600'
                          : 'bg-white text-slate-700 border-slate-200'
                      }`}
                    >
                      + Cộng thêm vào kho
                    </button>
                    <button
                      type="button"
                      onClick={() => setDeltaSign(-1)}
                      className={`py-1.5 rounded-xl border text-xs font-bold cursor-pointer ${
                        deltaSign === -1
                          ? 'bg-rose-600 text-white border-rose-600'
                          : 'bg-white text-slate-700 border-slate-200'
                      }`}
                    >
                      − Trừ bớt khỏi kho
                    </button>
                  </div>
                )}
              </div>
            )}

            {/* Nhập đồng thời cả Ống + Cái */}
            <div className="rounded-xl bg-slate-50 border border-slate-200 p-3 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-bold text-slate-800">
                  {actionMode === 'ADJUST' && adjustMode === 'SET_ACTUAL'
                    ? 'Số lượng thực tế đếm được (Ống + Cái lẻ)'
                    : 'Số lượng cầu (Ống + Cái lẻ)'}
                </span>
                <span className="text-[11px] font-extrabold text-teal-800">
                  = {inputTotalPieces} cái
                </span>
              </div>
              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                    Số ống (×{perTube} cái)
                  </label>
                  <input
                    type="number"
                    min={0}
                    step={1}
                    value={tubesStr}
                    onChange={(e) => setTubesStr(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-extrabold"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                    Số cái lẻ
                  </label>
                  <input
                    type="number"
                    min={0}
                    step={1}
                    value={piecesStr}
                    onChange={(e) => setPiecesStr(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-extrabold"
                  />
                </div>
              </div>
            </div>

            {/* Đơn giá / Tổng tiền (chỉ khi Nhập kho) */}
            {actionMode === 'IMPORT' && (
              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                    Đơn giá / ống (đ)
                  </label>
                  <input
                    type="number"
                    min={0}
                    step={1000}
                    value={tubePriceStr}
                    onChange={(e) => setTubePriceStr(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm font-extrabold"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                    Tổng tiền (đ — để trống tự tính)
                  </label>
                  <input
                    type="number"
                    min={0}
                    step={1000}
                    value={customTotalStr}
                    placeholder={String(autoAmount)}
                    onChange={(e) => setCustomTotalStr(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm font-extrabold"
                  />
                </div>
              </div>
            )}

            {/* Người liên quan + Ngày + Giờ */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                  {actionMode === 'IMPORT' && importSource !== 'FUND_PURCHASE'
                    ? 'Ai góp / mua ngoài *'
                    : actionMode === 'IMPORT'
                    ? 'Người đi mua'
                    : actionMode === 'EXPORT'
                    ? 'Người dùng / xuất kho'
                    : 'Người kiểm kê'}
                </label>
                <select
                  value={memberId}
                  onChange={(e) => setMemberId(e.target.value)}
                  required={actionMode === 'IMPORT' && importSource !== 'FUND_PURCHASE'}
                  className="w-full rounded-xl border border-slate-200 bg-white px-2.5 py-2 text-xs font-bold"
                >
                  {(actionMode === 'EXPORT' ||
                    actionMode === 'ADJUST' ||
                    importSource === 'FUND_PURCHASE') && (
                    <option value="">-- Không ghi tên --</option>
                  )}
                  {activeMembers.map((m) => (
                    <option key={m.member_id} value={m.member_id}>
                      {m.name} ({m.type === 'GUEST' ? 'Vãng lai' : 'Cố định'})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">Ngày</label>
                <input
                  type="date"
                  value={date}
                  onChange={(e) => setDate(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 px-2.5 py-2 text-xs font-semibold"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">Giờ</label>
                <input
                  type="time"
                  value={time}
                  onChange={(e) => setTime(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 px-2.5 py-2 text-xs font-semibold"
                />
              </div>
            </div>

            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                Ghi chú chi tiết (loại cầu, ai góp/mua ngoài, lý do xuất/chỉnh...)
              </label>
              <input
                type="text"
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="VD: Góp 1 ống Hải Yến mua thêm lúc đánh giao lưu, Hoặc xuất 4 quả bị rách cánh..."
                className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs"
              />
            </div>

            {/* Preview kết quả */}
            <div className="rounded-xl bg-teal-50 border border-teal-200 p-3 text-xs space-y-1">
              <div className="flex items-center justify-between gap-2">
                <span className="text-teal-800">Biến động kho:</span>
                <strong
                  className={computedPiecesDelta >= 0 ? 'text-emerald-800' : 'text-rose-700'}
                >
                  {formatPiecesDelta(computedPiecesDelta, perTube)}
                </strong>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-teal-800">Tồn kho sau khi lưu:</span>
                <strong className={nextStockQty < 0 ? 'text-rose-700' : 'text-teal-950'}>
                  {formatShuttleStock(nextStockQty, perTube)}
                </strong>
              </div>
              {actionMode === 'IMPORT' && (
                <div className="flex items-center justify-between gap-2">
                  <span className="text-teal-800">Giá trị tiền:</span>
                  <strong className="text-teal-950">{formatVND(computedAmount)}</strong>
                </div>
              )}
            </div>

            <button
              type="submit"
              disabled={busy || computedPiecesDelta === 0}
              className="w-full py-3 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-sm font-bold cursor-pointer disabled:opacity-60"
            >
              {busy
                ? 'Đang lưu...'
                : actionMode === 'IMPORT'
                ? 'Xác nhận Nhập Kho cầu'
                : actionMode === 'EXPORT'
                ? 'Xác nhận Xuất / Đã sử dụng'
                : 'Xác nhận Chỉnh tay Kho cầu'}
            </button>
          </form>
        ) : modalTab === 'LOTS' ? (
          /* TAB 2: LÔ CẦU CHI TIẾT THEO CHỦ / GIÁ (FIFO) */
          (() => {
            const visibleLots = showAllLots
              ? [...shuttleLots].reverse()
              : shuttleLots.filter((l) => l.remainingQty > 0);
            const firstActiveId = shuttleLots.find((l) => l.remainingQty > 0)?.lotId;
            return (
              <div className="space-y-2.5">
                <div className="flex items-center justify-between gap-2 text-[11px]">
                  <span className="text-slate-600">
                    Định giá <strong>FIFO</strong> (dùng lô cũ trước, hiển thị đúng giá từng ống)
                  </span>
                  <label className="inline-flex items-center gap-1.5 font-semibold text-slate-700 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={showAllLots}
                      onChange={(e) => setShowAllLots(e.target.checked)}
                      className="accent-teal-700"
                    />
                    <span>Hiện cả lô đã hết</span>
                  </label>
                </div>

                {visibleLots.length === 0 ? (
                  <div className="rounded-2xl bg-slate-50 border border-slate-200 p-6 text-center text-xs text-slate-500">
                    {showAllLots
                      ? 'Chưa có lô cầu nào trong kho.'
                      : 'Hiện không còn lô cầu nào tồn trong kho.'}
                  </div>
                ) : (
                  <div className="space-y-2 max-h-[55vh] overflow-y-auto pr-0.5">
                    {visibleLots.map((lot) => {
                      const pct =
                        lot.initialQty > 0
                          ? Math.max(0, Math.min(100, Math.round((lot.remainingQty / lot.initialQty) * 100)))
                          : 0;
                      const isNextFifo = lot.lotId === firstActiveId;
                      return (
                        <div
                          key={lot.lotId}
                          className={`rounded-2xl border p-3 space-y-2 ${
                            lot.remainingQty <= 0
                              ? 'bg-slate-50/70 border-slate-200 opacity-75'
                              : isNextFifo
                              ? 'bg-teal-50/50 border-teal-300'
                              : 'bg-white border-slate-200'
                          }`}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0 space-y-1">
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <span className="text-xs font-extrabold text-slate-900">
                                  {lot.ownerName}
                                </span>
                                <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-slate-100 text-slate-700">
                                  {lot.sourceLabel}
                                </span>
                                {isNextFifo && (
                                  <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-teal-700 text-white">
                                    Dùng tiếp theo (FIFO)
                                  </span>
                                )}
                                {lot.remainingQty <= 0 && (
                                  <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-rose-100 text-rose-700">
                                    Đã hết
                                  </span>
                                )}
                              </div>
                              <p className="text-[11px] text-slate-500">
                                Nhập: {formatShortDateVN(lot.date)}
                                {lot.time ? ` ${lot.time}` : ''} · Giá:{' '}
                                <strong className="text-slate-700">
                                  {formatVND(lot.tubePrice)}/ống
                                </strong>{' '}
                                ({formatVND(Math.round(lot.unitPrice))}/cái)
                              </p>
                            </div>

                            <div className="text-right shrink-0">
                              <p
                                className={`text-xs font-extrabold ${
                                  lot.remainingQty > 0 ? 'text-teal-900' : 'text-slate-500'
                                }`}
                              >
                                Còn {lot.remainingQty}/{lot.initialQty} cái
                              </p>
                              <p className="text-[11px] font-bold text-emerald-700">
                                {formatVND(lot.remainingValue)}
                              </p>
                            </div>
                          </div>

                          <div className="h-1.5 rounded-full bg-slate-200 overflow-hidden">
                            <div
                              className={`h-full rounded-full ${
                                lot.remainingQty > 0 ? 'bg-teal-600' : 'bg-slate-400'
                              }`}
                              style={{ width: `${pct}%` }}
                            />
                          </div>

                          {lot.note && (
                            <p className="text-[11px] text-slate-600 leading-snug">{lot.note}</p>
                          )}

                          {lot.usages.length > 0 && (
                            <div className="rounded-xl bg-white/80 border border-slate-200/80 px-2.5 py-2 space-y-1">
                              <p className="text-[10px] font-bold text-slate-600 uppercase tracking-wide">
                                Đã sử dụng từ lô này ({lot.usages.length} lần)
                              </p>
                              {lot.usages.map((u) => (
                                <div
                                  key={`${lot.lotId}-${u.id}`}
                                  className="flex items-center justify-between gap-2 text-[11px] text-slate-700"
                                >
                                  <span className="truncate">
                                    {formatShortDateVN(u.date)}
                                    {u.time ? ` ${u.time}` : ''}: {u.label}
                                  </span>
                                  <span className="font-bold text-rose-600 shrink-0">
                                    −{u.qtyUsed} cái
                                  </span>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })()
        ) : (
          /* TAB 3: NHẬT KÝ KHO CẦU */
          <div className="space-y-2.5">
            {historyItems.length === 0 ? (
              <div className="rounded-2xl bg-slate-50 border border-slate-200 p-6 text-center text-xs text-slate-500">
                Chưa có phát sinh Kho cầu nào trong tháng này.
              </div>
            ) : (
              <div className="divide-y divide-slate-100 border border-slate-200 rounded-2xl overflow-hidden max-h-[55vh] overflow-y-auto">
                {historyItems.map((it) => (
                  <div
                    key={`${it.sourceKind}-${it.id}`}
                    className="p-3 bg-white flex items-start justify-between gap-2.5"
                  >
                    <div className="min-w-0 space-y-1">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span
                          className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${it.badgeClass}`}
                        >
                          {it.badgeLabel}
                        </span>
                        <span className="text-[11px] font-semibold text-slate-600 inline-flex items-center gap-1">
                          <Clock className="w-3 h-3 text-slate-400" />
                          {formatShortDateVN(it.dateStr)}
                          {it.timeStr ? ` ${it.timeStr}` : ''}
                        </span>
                        {it.memberName && (
                          <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-slate-100 text-slate-800">
                            {it.memberName}
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-slate-800 leading-snug break-words">
                        {it.note || '—'}
                      </p>
                    </div>

                    <div className="text-right shrink-0 flex items-start gap-2">
                      <div>
                        <p
                          className={`text-xs font-extrabold ${
                            it.piecesDelta >= 0 ? 'text-emerald-700' : 'text-rose-600'
                          }`}
                        >
                          {formatPiecesDelta(it.piecesDelta, perTube)}
                        </p>
                        {it.amount > 0 && (
                          <p className="text-[11px] font-semibold text-slate-500">
                            {formatVND(it.amount)}
                          </p>
                        )}
                      </div>
                      {it.canDelete && (
                        <button
                          type="button"
                          onClick={() => void handleDeleteHistoryItem(it)}
                          disabled={busy}
                          title="Xóa dòng này"
                          className="p-1.5 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-600 cursor-pointer disabled:opacity-50"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
