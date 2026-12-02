import { useState } from 'react';
import { ArrowLeftRight, ArrowRightLeft, X } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { useToast } from '../../contexts/ToastContext';
import { transferBetweenFunds } from '../../services/api';
import type { FundAccountId } from '../../types';
import { getTodayDateStr } from '../../utils/dateFilters';
import { formatVND } from '../../utils/vietqr';

export interface TransferFundsModalProps {
  activeMonth: string;
  operatingBalance: number;
  reserveBalance: number;
  fundBalances?: Partial<Record<FundAccountId, number>>;
  onClose: () => void;
  onSuccess: () => Promise<boolean | void>;
}

const FUND_OPTIONS: Array<{ id: FundAccountId; label: string }> = [
  { id: 'OPERATING_FUND', label: '1. Quỹ Sân tháng (vận hành)' },
  { id: 'RESERVE_FUND', label: '2. Quỹ Dự phòng CLB' },
  { id: 'DEPOSIT_FUND', label: '3. Quỹ Cọc & Ký quỹ' },
  { id: 'SHUTTLE_INVENTORY', label: '4. Kho Cầu CLB (tiền kho)' },
  { id: 'DRINKING_EVENT_FUND', label: '5. Quỹ Liên hoan / Nhậu' },
];

const FUND_SHORT_LABEL: Record<FundAccountId, string> = {
  OPERATING_FUND: 'Quỹ Sân tháng',
  RESERVE_FUND: 'Quỹ Dự phòng',
  DEPOSIT_FUND: 'Quỹ Cọc',
  SHUTTLE_INVENTORY: 'Kho Cầu CLB',
  DRINKING_EVENT_FUND: 'Quỹ Liên hoan',
};

function defaultDateForMonth(monthStr: string): string {
  const today = getTodayDateStr();
  return today.startsWith(monthStr) ? today : `${monthStr}-01`;
}

/** Modal kết chuyển tiền giữa 5 quỹ CLB (ghi cặp bút toán TRANSFER_OUT / TRANSFER_IN cân bằng). */
export function TransferFundsModal({
  activeMonth,
  operatingBalance,
  reserveBalance,
  fundBalances,
  onClose,
  onSuccess,
}: TransferFundsModalProps) {
  const { idToken, handleApiError } = useAuth();
  const toast = useToast();

  const resolvedBalances: Record<FundAccountId, number> = {
    OPERATING_FUND: fundBalances?.OPERATING_FUND ?? operatingBalance,
    RESERVE_FUND: fundBalances?.RESERVE_FUND ?? reserveBalance,
    DEPOSIT_FUND: fundBalances?.DEPOSIT_FUND ?? 0,
    SHUTTLE_INVENTORY: fundBalances?.SHUTTLE_INVENTORY ?? 0,
    DRINKING_EVENT_FUND: fundBalances?.DRINKING_EVENT_FUND ?? 0,
  };

  const [fromFundId, setFromFundId] = useState<FundAccountId>('OPERATING_FUND');
  const [toFundId, setToFundId] = useState<FundAccountId>('RESERVE_FUND');
  const [date, setDate] = useState<string>(() => defaultDateForMonth(activeMonth));
  const [amountStr, setAmountStr] = useState<string>(() =>
    resolvedBalances.OPERATING_FUND > 0 ? String(resolvedBalances.OPERATING_FUND) : ''
  );
  const [note, setNote] = useState<string>('');
  const [busy, setBusy] = useState(false);

  const amount = Math.max(0, Math.round(Number(amountStr) || 0));
  const fromCurrent = resolvedBalances[fromFundId] ?? 0;
  const toCurrent = resolvedBalances[toFundId] ?? 0;
  const fromNext = fromCurrent - amount;
  const toNext = toCurrent + amount;

  const handleFromChange = (nextFrom: FundAccountId) => {
    setFromFundId(nextFrom);
    if (nextFrom === toFundId) {
      const alt = FUND_OPTIONS.find((f) => f.id !== nextFrom)?.id || 'RESERVE_FUND';
      setToFundId(alt);
    }
  };

  const handleToChange = (nextTo: FundAccountId) => {
    setToFundId(nextTo);
    if (nextTo === fromFundId) {
      const alt = FUND_OPTIONS.find((f) => f.id !== nextTo)?.id || 'OPERATING_FUND';
      setFromFundId(alt);
    }
  };

  const handleSwap = () => {
    setFromFundId(toFundId);
    setToFundId(fromFundId);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!idToken || busy) return;
    if (fromFundId === toFundId) {
      toast.error('Quỹ nguồn và quỹ đích phải khác nhau.');
      return;
    }
    if (amount <= 0) {
      toast.error('Số tiền kết chuyển phải lớn hơn 0đ.');
      return;
    }
    setBusy(true);
    try {
      await transferBetweenFunds(idToken, {
        date,
        month: activeMonth,
        fromFundId,
        toFundId,
        amount,
        note: note.trim(),
      });
      onClose();
      await onSuccess();
      toast.success(
        `Đã chuyển ${formatVND(amount)} từ ${FUND_SHORT_LABEL[fromFundId]} sang ${FUND_SHORT_LABEL[toFundId]}.`
      );
    } catch (err) {
      handleApiError(err);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Kết chuyển giữa các quỹ CLB"
      className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
      onClick={onClose}
    >
      <form
        onSubmit={handleSubmit}
        onClick={(e) => e.stopPropagation()}
        className="w-full sm:max-w-md bg-white rounded-t-3xl sm:rounded-2xl shadow-2xl p-5 pb-[calc(1.25rem+env(safe-area-inset-bottom))] space-y-3.5"
      >
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 rounded-xl bg-violet-50 text-violet-700 flex items-center justify-center shrink-0">
              <ArrowRightLeft className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-base font-bold text-slate-900">Kết chuyển giữa các quỹ</h3>
              <p className="text-[11px] text-slate-500">
                Tổng tiền TK Thủ quỹ không đổi — chỉ chuyển từ ví này sang ví khác
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-8 h-8 rounded-full bg-slate-100 flex items-center justify-center text-slate-600 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Chọn Quỹ nguồn / Đổi chiều / Quỹ đích */}
        <div className="space-y-2">
          <div>
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">
              Chuyển TỪ quỹ
            </label>
            <select
              value={fromFundId}
              onChange={(e) => handleFromChange(e.target.value as FundAccountId)}
              className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-bold text-slate-900"
            >
              {FUND_OPTIONS.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.label} (hiện có {formatVND(resolvedBalances[f.id] ?? 0)})
                </option>
              ))}
            </select>
          </div>

          <div className="flex justify-center">
            <button
              type="button"
              onClick={handleSwap}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-[11px] font-bold cursor-pointer"
            >
              <ArrowLeftRight className="w-3.5 h-3.5" />
              <span>Đổi chiều</span>
            </button>
          </div>

          <div>
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">
              Chuyển SANG quỹ
            </label>
            <select
              value={toFundId}
              onChange={(e) => handleToChange(e.target.value as FundAccountId)}
              className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-bold text-slate-900"
            >
              {FUND_OPTIONS.map((f) => (
                <option key={f.id} value={f.id} disabled={f.id === fromFundId}>
                  {f.label} (hiện có {formatVND(resolvedBalances[f.id] ?? 0)})
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          <div>
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">Ngày</label>
            <input
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
              className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs font-semibold"
            />
          </div>
          <div>
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">
              Số tiền chuyển (đ)
            </label>
            <input
              type="number"
              min={0}
              step={1000}
              value={amountStr}
              onChange={(e) => setAmountStr(e.target.value)}
              placeholder="VD: 283000"
              className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm font-extrabold text-slate-900"
            />
          </div>
        </div>

        <input
          type="text"
          value={note}
          onChange={(e) => setNote(e.target.value)}
          placeholder={`VD: Kết chuyển ${FUND_SHORT_LABEL[fromFundId]} → ${FUND_SHORT_LABEL[toFundId]}`}
          className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs"
        />

        <div className="grid grid-cols-2 gap-2 rounded-xl bg-slate-50 border border-slate-200 p-3 text-xs">
          <div>
            <p className="text-[10px] text-slate-500">{FUND_SHORT_LABEL[fromFundId]} sau chuyển</p>
            <p className={`font-extrabold mt-0.5 ${fromNext >= 0 ? 'text-blue-700' : 'text-rose-600'}`}>
              {fromNext >= 0 ? '+' : ''}
              {formatVND(fromNext)}
            </p>
          </div>
          <div>
            <p className="text-[10px] text-slate-500">{FUND_SHORT_LABEL[toFundId]} sau chuyển</p>
            <p className={`font-extrabold mt-0.5 ${toNext >= 0 ? 'text-violet-700' : 'text-rose-600'}`}>
              {toNext >= 0 ? '+' : ''}
              {formatVND(toNext)}
            </p>
          </div>
        </div>

        <button
          type="submit"
          disabled={busy || amount <= 0 || fromFundId === toFundId}
          className="w-full py-3 rounded-xl bg-violet-700 hover:bg-violet-800 text-white text-sm font-bold cursor-pointer disabled:opacity-60"
        >
          {busy ? 'Đang kết chuyển...' : 'Xác nhận kết chuyển'}
        </button>
      </form>
    </div>
  );
}
