import { useMemo, useState } from 'react';
import { PackagePlus, X } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { useToast } from '../../contexts/ToastContext';
import { saveMonthlyContributions, saveMonthlyFundTransactions } from '../../services/api';
import type {
  ClubFundTransaction,
  Member,
  SettingsMap,
  ShuttleContributionItem,
  ShuttleUnit,
} from '../../types';
import { formatShuttleStock } from '../../utils/badmintonCost';
import { getTodayDateStr } from '../../utils/dateFilters';
import { formatVND } from '../../utils/vietqr';

export type RestockMethod =
  | 'FUND_PURCHASE'
  | 'CONTRIB_NEXT_BILL'
  | 'CONTRIB_PAID_FROM_FUND'
  | 'STOCK_ADJUST';

export interface ShuttleRestockModalProps {
  activeMonth: string;
  currentStockQty: number;
  settings?: SettingsMap;
  members: Member[];
  existingTransactions: ClubFundTransaction[];
  existingContributions: ShuttleContributionItem[];
  onClose: () => void;
  onSuccess: () => Promise<boolean | void>;
}

/** Modal bổ sung Kho cầu CLB với 4 phương án linh hoạt khi hết cầu hoặc nhập kho. */
export function ShuttleRestockModal({
  activeMonth,
  currentStockQty,
  settings,
  members,
  existingTransactions,
  existingContributions,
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

  const [method, setMethod] = useState<RestockMethod>('FUND_PURCHASE');
  const [unit, setUnit] = useState<ShuttleUnit>('TUBE');
  const [qtyStr, setQtyStr] = useState<string>('4');
  const [unitPriceStr, setUnitPriceStr] = useState<string>(String(defaultTubePrice));
  const [date, setDate] = useState<string>(() => {
    const today = getTodayDateStr();
    return today.startsWith(activeMonth) ? today : `${activeMonth}-01`;
  });
  const [memberId, setMemberId] = useState<string>(
    () => activeMembers.find((m) => m.type === 'MAIN')?.member_id || activeMembers[0]?.member_id || ''
  );
  const [note, setNote] = useState<string>('');
  const [busy, setBusy] = useState(false);

  const handleToggleUnit = (nextUnit: ShuttleUnit) => {
    if (nextUnit === unit) return;
    const prevQty = Number(qtyStr) || 0;
    const prevPrice = Number(unitPriceStr) || 0;
    if (nextUnit === 'TUBE') {
      setQtyStr(String(Math.max(1, Math.round((prevQty / perTube) * 10) / 10)));
      setUnitPriceStr(String(Math.round(prevPrice * perTube)));
    } else {
      setQtyStr(String(Math.max(1, Math.round(prevQty * perTube))));
      setUnitPriceStr(String(Math.round(prevPrice / perTube)));
    }
    setUnit(nextUnit);
  };

  const qtyNum = Number(qtyStr) || 0;
  const unitPriceNum = Math.max(0, Math.round(Number(unitPriceStr) || 0));
  const computedPieces =
    method === 'FUND_PURCHASE'
      ? Math.round(Math.max(0, qtyNum) * (unit === 'TUBE' ? perTube : 1))
      : method === 'STOCK_ADJUST'
      ? Math.round(qtyNum)
      : Math.round(Math.max(0, qtyNum) * perTube);

  const computedAmount =
    method === 'STOCK_ADJUST'
      ? 0
      : Math.max(0, Math.round(Math.max(0, qtyNum) * unitPriceNum));

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!idToken || busy) return;
    if (computedPieces === 0) {
      toast.error('Vui lòng nhập số lượng cầu khác 0.');
      return;
    }
    setBusy(true);
    try {
      if (method === 'FUND_PURCHASE' || method === 'STOCK_ADJUST') {
        const manualExisting = existingTransactions.filter(
          (t) => t.entry_type !== 'TRANSFER_IN' && t.entry_type !== 'TRANSFER_OUT'
        );
        const newTx: ClubFundTransaction =
          method === 'FUND_PURCHASE'
            ? {
                id: `FND_${Date.now()}`,
                date,
                type: 'EXPENSE',
                entry_type: 'EXPENSE',
                fund_id: 'SHUTTLE_INVENTORY',
                category: 'SHUTTLE_PURCHASE',
                amount: computedAmount,
                shuttle_qty_delta: Math.abs(computedPieces),
                note:
                  note.trim() ||
                  `Mua bổ sung ${formatShuttleStock(Math.abs(computedPieces), perTube)} vào Kho CLB`,
              }
            : {
                id: `FND_${Date.now()}`,
                date,
                type: computedPieces >= 0 ? 'INCOME' : 'EXPENSE',
                entry_type: 'ADJUSTMENT',
                fund_id: 'SHUTTLE_INVENTORY',
                category: 'SHUTTLE_USAGE',
                amount: 0,
                shuttle_qty_delta: computedPieces,
                note:
                  note.trim() ||
                  `Kiểm kê / điều chỉnh Kho cầu (${computedPieces > 0 ? `+${computedPieces}` : computedPieces} cái)`,
              };

        await saveMonthlyFundTransactions(idToken, {
          month: activeMonth,
          transactions: [...manualExisting, newTx],
        });
      } else {
        const chosenMember = members.find((m) => m.member_id === memberId);
        if (!chosenMember) {
          toast.error('Vui lòng chọn thành viên.');
          setBusy(false);
          return;
        }
        const tubes = Math.max(0, Number(qtyStr) || 0);
        const newContrib: ShuttleContributionItem = {
          id: `CNT_${Date.now()}`,
          member_id: chosenMember.member_id,
          member_name: chosenMember.name,
          tube_qty: tubes,
          unit_price: unitPriceNum,
          amount: Math.round(tubes * unitPriceNum),
          contribution_timing: 'PREV_MONTH',
          settlement_mode:
            method === 'CONTRIB_PAID_FROM_FUND' ? 'PAID_FROM_FUND' : 'DEDUCT_NEXT_BILL',
          note:
            note.trim() ||
            (method === 'CONTRIB_PAID_FROM_FUND'
              ? `Mua hộ ${tubes} ống cầu (Quỹ hoàn ngay)`
              : `Góp ${tubes} ống cầu (trừ tháng sau)`),
        };
        await saveMonthlyContributions(idToken, {
          month: activeMonth,
          contributions: [...existingContributions, newContrib],
        });
      }

      onClose();
      await onSuccess();
      toast.success('Đã bổ sung Kho cầu CLB thành công.');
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
      aria-label="Bổ sung Kho cầu CLB"
      className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
      onClick={onClose}
    >
      <form
        onSubmit={handleSubmit}
        onClick={(e) => e.stopPropagation()}
        className="w-full sm:max-w-lg bg-white rounded-t-3xl sm:rounded-2xl shadow-2xl p-5 pb-[calc(1.25rem+env(safe-area-inset-bottom))] space-y-3.5 max-h-[90vh] overflow-y-auto"
      >
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 rounded-xl bg-teal-50 text-teal-700 flex items-center justify-center shrink-0">
              <PackagePlus className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-base font-bold text-slate-900">Bổ sung Kho cầu CLB</h3>
              <p className="text-[11px] text-slate-500">
                Hiện còn: <strong>{formatShuttleStock(currentStockQty, perTube)}</strong> · Quy ước{' '}
                {perTube} cái/ống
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

        {/* 4 cách thức bổ sung Kho cầu */}
        <div className="grid grid-cols-2 gap-1.5">
          {[
            {
              id: 'FUND_PURCHASE' as const,
              title: '1. Mua từ Quỹ CLB',
              sub: 'Thủ quỹ chi tiền nhập kho',
            },
            {
              id: 'CONTRIB_NEXT_BILL' as const,
              title: '2. Thành viên góp cầu',
              sub: 'Trừ tiền đóng đầu tháng sau',
            },
            {
              id: 'CONTRIB_PAID_FROM_FUND' as const,
              title: '3. Thành viên mua hộ',
              sub: 'Quỹ hoàn tiền mặt lại ngay',
            },
            {
              id: 'STOCK_ADJUST' as const,
              title: '4. Kiểm kê / Bổ sung tay',
              sub: 'Chỉ điều chỉnh số cái (0đ)',
            },
          ].map((opt) => (
            <button
              key={opt.id}
              type="button"
              onClick={() => {
                setMethod(opt.id);
                if (opt.id === 'CONTRIB_NEXT_BILL' || opt.id === 'CONTRIB_PAID_FROM_FUND') {
                  setUnit('TUBE');
                  setQtyStr('1');
                  setUnitPriceStr(String(defaultTubePrice));
                } else if (opt.id === 'FUND_PURCHASE') {
                  setUnit('TUBE');
                  setQtyStr('4');
                  setUnitPriceStr(String(defaultTubePrice));
                } else {
                  setUnit('PIECE');
                  setQtyStr('12');
                }
              }}
              className={`text-left p-2.5 rounded-xl border transition cursor-pointer ${
                method === opt.id
                  ? 'bg-teal-700 text-white border-teal-700 shadow-xs'
                  : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
              }`}
            >
              <p className="text-xs font-bold leading-snug">{opt.title}</p>
              <p
                className={`text-[10px] mt-0.5 leading-snug ${
                  method === opt.id ? 'text-teal-100' : 'text-slate-500'
                }`}
              >
                {opt.sub}
              </p>
            </button>
          ))}
        </div>

        {method === 'FUND_PURCHASE' && (
          <div className="flex items-center justify-between gap-2 bg-slate-50 border border-slate-200 rounded-xl px-3 py-2">
            <span className="text-xs font-semibold text-slate-600">Đơn vị nhập:</span>
            <div className="grid grid-cols-2 gap-1.5">
              <button
                type="button"
                onClick={() => handleToggleUnit('TUBE')}
                className={`px-3 py-1 rounded-lg text-xs font-bold cursor-pointer ${
                  unit === 'TUBE'
                    ? 'bg-teal-700 text-white'
                    : 'bg-white border border-slate-200 text-slate-600'
                }`}
              >
                Ống ({perTube} cái)
              </button>
              <button
                type="button"
                onClick={() => handleToggleUnit('PIECE')}
                className={`px-3 py-1 rounded-lg text-xs font-bold cursor-pointer ${
                  unit === 'PIECE'
                    ? 'bg-teal-700 text-white'
                    : 'bg-white border border-slate-200 text-slate-600'
                }`}
              >
                Cái cầu lẻ
              </button>
            </div>
          </div>
        )}

        {(method === 'CONTRIB_NEXT_BILL' || method === 'CONTRIB_PAID_FROM_FUND') && (
          <div>
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">
              Thành viên góp / mua hộ cầu
            </label>
            <select
              value={memberId}
              onChange={(e) => setMemberId(e.target.value)}
              className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-bold"
            >
              {activeMembers.map((m) => (
                <option key={m.member_id} value={m.member_id}>
                  {m.name} ({m.type === 'GUEST' ? 'Vãng lai' : 'Cố định'})
                </option>
              ))}
            </select>
          </div>
        )}

        <div className="grid grid-cols-2 gap-2.5">
          <div>
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">
              {method === 'STOCK_ADJUST'
                ? 'Số cái điều chỉnh (+ hoặc −)'
                : method === 'FUND_PURCHASE' && unit === 'PIECE'
                ? 'Số cái cầu'
                : `Số ống cầu (×${perTube} cái)`}
            </label>
            <input
              type="number"
              step={method === 'STOCK_ADJUST' || unit === 'PIECE' ? 1 : 0.5}
              value={qtyStr}
              onChange={(e) => setQtyStr(e.target.value)}
              className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm font-extrabold"
            />
          </div>

          {method !== 'STOCK_ADJUST' ? (
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                {method === 'FUND_PURCHASE' && unit === 'PIECE' ? 'Giá / cái (đ)' : 'Giá / ống (đ)'}
              </label>
              <input
                type="number"
                min={0}
                step={1000}
                value={unitPriceStr}
                onChange={(e) => setUnitPriceStr(e.target.value)}
                className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm font-extrabold"
              />
            </div>
          ) : (
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">Ngày ghi</label>
              <input
                type="date"
                value={date}
                onChange={(e) => setDate(e.target.value)}
                className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs font-semibold"
              />
            </div>
          )}
        </div>

        {method === 'FUND_PURCHASE' && (
          <div>
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">Ngày mua</label>
            <input
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
              className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs font-semibold"
            />
          </div>
        )}

        <input
          type="text"
          value={note}
          onChange={(e) => setNote(e.target.value)}
          placeholder="Ghi chú (VD: Mua 4 ống Hải Yến đầu tháng, Thành viên A góp 1 ống...)"
          className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs"
        />

        <div className="rounded-xl bg-teal-50 border border-teal-200 p-3 text-xs space-y-1">
          <div className="flex items-center justify-between">
            <span className="text-teal-800">Số cầu thay đổi trong kho:</span>
            <strong className="text-teal-900">
              {computedPieces >= 0 ? '+' : ''}
              {computedPieces} cái (Kho mới:{' '}
              {formatShuttleStock(currentStockQty + computedPieces, perTube)})
            </strong>
          </div>
          {method !== 'STOCK_ADJUST' && (
            <div className="flex items-center justify-between">
              <span className="text-teal-800">Tổng giá trị:</span>
              <strong className="text-teal-900">{formatVND(computedAmount)}</strong>
            </div>
          )}
        </div>

        <button
          type="submit"
          disabled={busy || computedPieces === 0}
          className="w-full py-3 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-sm font-bold cursor-pointer disabled:opacity-60"
        >
          {busy ? 'Đang lưu...' : 'Xác nhận bổ sung Kho cầu'}
        </button>
      </form>
    </div>
  );
}
