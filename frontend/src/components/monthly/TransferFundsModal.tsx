import { useState } from 'react';
import { ArrowRightLeft, X } from 'lucide-react';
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
  onClose: () => void;
  onSuccess: () => Promise<boolean | void>;
}

function defaultDateForMonth(monthStr: string): string {
  const today = getTodayDateStr();
  return today.startsWith(monthStr) ? today : `${monthStr}-01`;
}

/** Modal kết chuyển tiền giữa Quỹ Sân tháng (OPERATING_FUND) và Quỹ Dự phòng CLB (RESERVE_FUND). */
export function TransferFundsModal({
  activeMonth,
  operatingBalance,
  reserveBalance,
  onClose,
  onSuccess,
}: TransferFundsModalProps) {
  const { idToken, handleApiError } = useAuth();
  const toast = useToast();

  const [fromFundId, setFromFundId] = useState<FundAccountId>('OPERATING_FUND');
  const [date, setDate] = useState<string>(() => defaultDateForMonth(activeMonth));
  const [amountStr, setAmountStr] = useState<string>(() =>
    operatingBalance > 0 ? String(operatingBalance) : ''
  );
  const [note, setNote] = useState<string>('');
  const [busy, setBusy] = useState(false);

  const toFundId: FundAccountId =
    fromFundId === 'OPERATING_FUND' ? 'RESERVE_FUND' : 'OPERATING_FUND';
  const amount = Math.max(0, Math.round(Number(amountStr) || 0));

  const nextOperating =
    fromFundId === 'OPERATING_FUND' ? operatingBalance - amount : operatingBalance + amount;
  const nextReserve =
    fromFundId === 'OPERATING_FUND' ? reserveBalance + amount : reserveBalance - amount;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!idToken || busy) return;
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
        fromFundId === 'OPERATING_FUND'
          ? `Đã chuyển ${formatVND(amount)} sang Quỹ Dự phòng CLB.`
          : `Đã rút ${formatVND(amount)} từ Quỹ Dự phòng sang Quỹ Sân tháng.`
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
      aria-label="Kết chuyển giữa 2 quỹ CLB"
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
              <h3 className="text-base font-bold text-slate-900">Kết chuyển giữa 2 quỹ</h3>
              <p className="text-[11px] text-slate-500">
                Ghi nhận bút toán đối ứng giữa Quỹ Sân tháng &amp; Quỹ Dự phòng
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

        <div className="grid grid-cols-2 gap-1.5">
          <button
            type="button"
            onClick={() => setFromFundId('OPERATING_FUND')}
            className={`py-2 px-2.5 rounded-xl text-xs font-bold border transition cursor-pointer ${
              fromFundId === 'OPERATING_FUND'
                ? 'bg-violet-700 text-white border-violet-700 shadow-xs'
                : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
            }`}
          >
            Quỹ Sân → Dự phòng
          </button>
          <button
            type="button"
            onClick={() => setFromFundId('RESERVE_FUND')}
            className={`py-2 px-2.5 rounded-xl text-xs font-bold border transition cursor-pointer ${
              fromFundId === 'RESERVE_FUND'
                ? 'bg-blue-700 text-white border-blue-700 shadow-xs'
                : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
            }`}
          >
            Dự phòng → Quỹ Sân
          </button>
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
          placeholder={
            fromFundId === 'OPERATING_FUND'
              ? 'VD: Giữ lại tiền dư sân sang Quỹ Dự phòng CLB'
              : 'VD: Rút Quỹ Dự phòng bù thiếu tiền sân'
          }
          className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs"
        />

        <div className="grid grid-cols-2 gap-2 rounded-xl bg-slate-50 border border-slate-200 p-3 text-xs">
          <div>
            <p className="text-[10px] text-slate-500">Quỹ Sân sau chuyển</p>
            <p
              className={`font-extrabold mt-0.5 ${
                nextOperating >= 0 ? 'text-blue-700' : 'text-rose-600'
              }`}
            >
              {nextOperating >= 0 ? '+' : ''}
              {formatVND(nextOperating)}
            </p>
          </div>
          <div>
            <p className="text-[10px] text-slate-500">Quỹ Dự phòng sau chuyển</p>
            <p
              className={`font-extrabold mt-0.5 ${
                nextReserve >= 0 ? 'text-violet-700' : 'text-rose-600'
              }`}
            >
              {formatVND(nextReserve)}
            </p>
          </div>
        </div>

        <button
          type="submit"
          disabled={busy || amount <= 0}
          className="w-full py-3 rounded-xl bg-violet-700 hover:bg-violet-800 text-white text-sm font-bold cursor-pointer disabled:opacity-60"
        >
          {busy ? 'Đang kết chuyển...' : 'Xác nhận kết chuyển'}
        </button>
      </form>
    </div>
  );
}
