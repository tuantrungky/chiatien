import { useState } from 'react';
import { X } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { useToast } from '../../contexts/ToastContext';
import { closeMonth } from '../../services/api';
import { formatVND } from '../../utils/vietqr';

export interface CloseMonthModalProps {
  activeMonth: string;
  defaultCarryOut: number;
  defaultCarryOutBeforeTransfer?: number;
  reserveBalance?: number;
  currentTransferToReserve?: number;
  onClose: () => void;
  onSuccess: () => Promise<boolean | void>;
}

function formatMonthLabel(monthStr: string): string {
  const [y, m] = monthStr.split('-');
  return `Tháng ${m}/${y}`;
}

/** Modal chốt số dư cuối tháng, kết chuyển sang Quỹ Dự phòng CLB và chuyển phần còn lại sang tháng kế tiếp. */
export function CloseMonthModal({
  activeMonth,
  defaultCarryOut,
  defaultCarryOutBeforeTransfer,
  reserveBalance = 0,
  currentTransferToReserve = 0,
  onClose,
  onSuccess,
}: CloseMonthModalProps) {
  const { idToken, handleApiError } = useAuth();
  const toast = useToast();

  const initialBeforeTransfer =
    defaultCarryOutBeforeTransfer !== undefined
      ? defaultCarryOutBeforeTransfer
      : defaultCarryOut + currentTransferToReserve;

  const [beforeTransferStr, setBeforeTransferStr] = useState(() =>
    String(initialBeforeTransfer ?? 0)
  );
  const [transferToReserveStr, setTransferToReserveStr] = useState(() =>
    String(currentTransferToReserve ?? 0)
  );
  const [busy, setBusy] = useState(false);

  const rawBefore = Number(beforeTransferStr);
  const parsedBeforeTransfer =
    beforeTransferStr.trim() === '' || beforeTransferStr.trim() === '-' || !Number.isFinite(rawBefore)
      ? 0
      : Math.round(rawBefore);
  const absBefore = Math.abs(parsedBeforeTransfer);

  const rawTransfer = Number(transferToReserveStr);
  const parsedTransferToReserve =
    transferToReserveStr.trim() === '' ||
    transferToReserveStr.trim() === '-' ||
    !Number.isFinite(rawTransfer)
      ? 0
      : Math.round(rawTransfer);

  const finalCarryOut = parsedBeforeTransfer - parsedTransferToReserve;
  const finalReserveBalance = reserveBalance - currentTransferToReserve + parsedTransferToReserve;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!idToken || busy) return;
    setBusy(true);
    try {
      const didManualEditBefore = parsedBeforeTransfer !== initialBeforeTransfer;
      await closeMonth(idToken, {
        month: activeMonth,
        ...(didManualEditBefore ? { carryOutOverride: finalCarryOut } : {}),
        transferToReserve: parsedTransferToReserve,
      });
      onClose();
      await onSuccess();
      const summaryText =
        finalCarryOut > 0
          ? `Sân chuyển T.sau +${formatVND(finalCarryOut)}`
          : finalCarryOut < 0
          ? `Sân chuyển T.sau -${formatVND(Math.abs(finalCarryOut))}`
          : 'Sân chuyển T.sau 0đ';
      const transferNote =
        parsedTransferToReserve > 0
          ? ` • Giữ ${formatVND(parsedTransferToReserve)} vào Quỹ Dự phòng`
          : parsedTransferToReserve < 0
          ? ` • Bù ${formatVND(Math.abs(parsedTransferToReserve))} từ Quỹ Dự phòng`
          : '';
      toast.success(`Đã chốt ${formatMonthLabel(activeMonth)} (${summaryText}${transferNote})!`);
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
      aria-label={`Chốt ${formatMonthLabel(activeMonth)}`}
      className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
      onClick={onClose}
    >
      <form
        onSubmit={handleSubmit}
        onClick={(e) => e.stopPropagation()}
        className="w-full sm:max-w-md bg-white rounded-t-3xl sm:rounded-2xl shadow-2xl p-5 pb-[calc(1.25rem+env(safe-area-inset-bottom))] space-y-3.5 max-h-[90vh] overflow-y-auto"
      >
        <div className="flex items-center justify-between">
          <h3 className="text-base font-bold text-slate-900">
            Chốt {formatMonthLabel(activeMonth)}
          </h3>
          <button
            type="button"
            onClick={onClose}
            className="w-8 h-8 rounded-full bg-slate-100 flex items-center justify-center text-slate-600 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        <p className="text-xs text-slate-600 leading-relaxed">
          Chốt số dư Quỹ Sân cuối tháng và chọn phần tiền giữ lại vào{' '}
          <strong className="text-violet-700">Quỹ Dự phòng CLB</strong> (nếu muốn) trước khi trừ vào tiền sân tháng sau.
        </p>

        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <label className="block text-xs font-semibold text-slate-600">
              Số dư Quỹ Sân trước kết chuyển (VND)
            </label>
            <div className="inline-flex rounded-lg bg-slate-100 p-0.5 text-[11px] font-bold">
              <button
                type="button"
                onClick={() => setBeforeTransferStr(String(absBefore))}
                className={`px-2 py-0.5 rounded-md cursor-pointer transition ${
                  parsedBeforeTransfer >= 0
                    ? 'bg-emerald-600 text-white shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Dư (+)
              </button>
              <button
                type="button"
                onClick={() => setBeforeTransferStr(absBefore > 0 ? String(-absBefore) : '-')}
                className={`px-2 py-0.5 rounded-md cursor-pointer transition ${
                  parsedBeforeTransfer < 0 || beforeTransferStr.trim().startsWith('-')
                    ? 'bg-rose-600 text-white shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Thiếu (−)
              </button>
            </div>
          </div>
          <input
            type="number"
            step={1000}
            value={beforeTransferStr}
            onChange={(e) => setBeforeTransferStr(e.target.value)}
            placeholder="VD: 283000 hoặc -200000"
            className={`w-full rounded-xl border px-3 py-2 text-sm font-extrabold ${
              parsedBeforeTransfer < 0
                ? 'border-rose-300 bg-rose-50/40 text-rose-700'
                : parsedBeforeTransfer > 0
                ? 'border-blue-300 bg-blue-50/40 text-blue-700'
                : 'border-slate-200 text-slate-900'
            }`}
          />
        </div>

        <div className="rounded-xl bg-violet-50/70 border border-violet-200 p-3 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <label className="block text-xs font-bold text-violet-900">
              Kết chuyển sang Quỹ Dự phòng CLB (đ)
            </label>
            <span className="text-[10px] font-semibold text-violet-700">
              Quỹ hiện có: {formatVND(reserveBalance)}
            </span>
          </div>
          <input
            type="number"
            step={1000}
            value={transferToReserveStr}
            onChange={(e) => setTransferToReserveStr(e.target.value)}
            placeholder="0 = chuyển hết sang sân tháng sau"
            className="w-full rounded-xl border border-violet-300 bg-white px-3 py-2 text-sm font-extrabold text-violet-900"
          />
          <div className="flex flex-wrap gap-1.5">
            <button
              type="button"
              onClick={() => setTransferToReserveStr('0')}
              className="px-2 py-1 rounded-lg bg-white border border-slate-200 hover:bg-slate-100 text-[11px] font-semibold text-slate-700 cursor-pointer"
            >
              0đ (Trừ hết sân T.sau)
            </button>
            {parsedBeforeTransfer > 0 && (
              <button
                type="button"
                onClick={() => setTransferToReserveStr(String(parsedBeforeTransfer))}
                className="px-2 py-1 rounded-lg bg-violet-600 hover:bg-violet-700 text-white text-[11px] font-bold cursor-pointer"
              >
                Giữ hết +{formatVND(parsedBeforeTransfer)} vào Dự phòng
              </button>
            )}
            {parsedBeforeTransfer < 0 && reserveBalance > 0 && (
              <button
                type="button"
                onClick={() =>
                  setTransferToReserveStr(
                    String(-Math.min(Math.abs(parsedBeforeTransfer), reserveBalance))
                  )
                }
                className="px-2 py-1 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-[11px] font-bold cursor-pointer"
              >
                Rút Quỹ Dự phòng bù thiếu (−
                {formatVND(Math.min(Math.abs(parsedBeforeTransfer), reserveBalance))})
              </button>
            )}
          </div>
        </div>

        <div className="grid grid-cols-2 gap-2 text-xs">
          <div
            className={`rounded-xl px-3 py-2 font-semibold border ${
              finalCarryOut > 0
                ? 'bg-blue-50 border-blue-200 text-blue-800'
                : finalCarryOut < 0
                ? 'bg-rose-50 border-rose-200 text-rose-800'
                : 'bg-slate-50 border-slate-200 text-slate-700'
            }`}
          >
            <p className="text-[10px] opacity-80">Chuyển vào sân T.sau</p>
            <p className="text-sm font-extrabold mt-0.5">
              {finalCarryOut > 0 ? '+' : ''}
              {formatVND(finalCarryOut)}
            </p>
          </div>
          <div className="rounded-xl px-3 py-2 font-semibold border bg-violet-50 border-violet-200 text-violet-900">
            <p className="text-[10px] opacity-80">Quỹ Dự phòng sau chốt</p>
            <p className="text-sm font-extrabold mt-0.5">{formatVND(finalReserveBalance)}</p>
          </div>
        </div>

        <button
          type="submit"
          disabled={busy}
          className="w-full py-3 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-sm font-bold cursor-pointer disabled:opacity-60"
        >
          {busy ? 'Đang chốt tháng...' : 'Chốt & Chuyển sang tháng sau'}
        </button>
      </form>
    </div>
  );
}
