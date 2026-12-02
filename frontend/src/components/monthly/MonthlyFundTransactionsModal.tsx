import { useState } from 'react';
import { Plus, Trash2, X } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { useToast } from '../../contexts/ToastContext';
import { saveMonthlyFundTransactions } from '../../services/api';
import type {
  ClubFundTransaction,
  FundAccountId,
  FundLedgerEntryType,
  FundTransactionCategory,
  FundTransactionType,
} from '../../types';
import { getTodayDateStr } from '../../utils/dateFilters';

export interface MonthlyFundTransactionsModalProps {
  activeMonth: string;
  transactions: ClubFundTransaction[];
  onClose: () => void;
  onSuccess: () => Promise<boolean | void>;
}

const FUND_CATEGORY_OPTIONS: Array<{ value: FundTransactionCategory; label: string }> = [
  { value: 'GIFT_EVENT', label: 'Quà / Sinh nhật CLB' },
  { value: 'INTERCLUB', label: 'Thu / Chi giao lưu' },
  { value: 'RESERVE_TOPUP', label: 'Nạp Quỹ Dự phòng CLB' },
  { value: 'OVERTIME_PAID', label: 'Chi sân thêm giờ từ quỹ' },
  { value: 'CUSTOM_MEMBER', label: 'Thu đóng thỏa thuận lẻ' },
  { value: 'SHUTTLE_REFUND', label: 'Hoàn tiền cầu từ quỹ' },
  { value: 'OTHER', label: 'Khác' },
];

function suggestFundForCategory(category: FundTransactionCategory): FundAccountId {
  if (
    category === 'GIFT_EVENT' ||
    category === 'INTERCLUB' ||
    category === 'RESERVE_TOPUP'
  ) {
    return 'RESERVE_FUND';
  }
  return 'OPERATING_FUND';
}

function formatMonthLabel(monthStr: string): string {
  const [y, m] = monthStr.split('-');
  return `Tháng ${m}/${y}`;
}

function defaultDateForMonth(monthStr: string): string {
  const today = getTodayDateStr();
  return today.startsWith(monthStr) ? today : `${monthStr}-01`;
}

/** Modal ghi nhận các khoản Thu / Chi quỹ khác trong tháng (bánh sinh nhật, giao lưu, thêm giờ chi từ quỹ...). */
export function MonthlyFundTransactionsModal({
  activeMonth,
  transactions,
  onClose,
  onSuccess,
}: MonthlyFundTransactionsModalProps) {
  const { idToken, handleApiError } = useAuth();
  const toast = useToast();

  const manualTransactions = transactions.filter(
    (t) => t.entry_type !== 'TRANSFER_IN' && t.entry_type !== 'TRANSFER_OUT'
  );
  const transferCount = transactions.length - manualTransactions.length;

  const [drafts, setDrafts] = useState<ClubFundTransaction[]>(() => {
    if (manualTransactions.length > 0) {
      return manualTransactions.map((t) => ({
        ...t,
        fund_id: t.fund_id || 'OPERATING_FUND',
        entry_type: t.entry_type || (t.type === 'INCOME' ? 'INCOME' : 'EXPENSE'),
      }));
    }
    return [
      {
        id: `FND_${Date.now()}`,
        date: defaultDateForMonth(activeMonth),
        type: 'EXPENSE',
        entry_type: 'EXPENSE',
        fund_id: 'RESERVE_FUND',
        category: 'GIFT_EVENT',
        amount: 0,
        note: '',
      },
    ];
  });
  const [busy, setBusy] = useState(false);

  const handleAddDraft = (type: FundTransactionType = 'EXPENSE') => {
    const defaultCategory: FundTransactionCategory =
      type === 'INCOME' ? 'INTERCLUB' : 'GIFT_EVENT';
    setDrafts((prev) => [
      ...prev,
      {
        id: `FND_${Date.now()}_${prev.length}`,
        date: defaultDateForMonth(activeMonth),
        type,
        entry_type: type,
        fund_id: suggestFundForCategory(defaultCategory),
        category: defaultCategory,
        amount: 0,
        note: '',
      },
    ]);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!idToken || busy) return;
    setBusy(true);
    try {
      const cleaned = drafts
        .filter((t) => Number(t.amount) > 0)
        .map((t) => ({
          id: t.id,
          date: t.date || defaultDateForMonth(activeMonth),
          type: t.type,
          entry_type: (t.entry_type || t.type) as FundLedgerEntryType,
          fund_id: (t.fund_id || 'OPERATING_FUND') as FundAccountId,
          category: t.category,
          amount: Math.round(Number(t.amount) || 0),
          note: (t.note || '').trim(),
        }));
      await saveMonthlyFundTransactions(idToken, {
        month: activeMonth,
        transactions: cleaned,
      });
      onClose();
      await onSuccess();
      toast.success(`Đã lưu sổ Thu / Chi quỹ ${formatMonthLabel(activeMonth)}.`);
    } catch (err) {
      handleApiError(err);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
      onClick={onClose}
    >
      <form
        onSubmit={handleSubmit}
        onClick={(e) => e.stopPropagation()}
        className="w-full sm:max-w-lg bg-white rounded-t-3xl sm:rounded-2xl shadow-2xl p-5 space-y-3.5 max-h-[90vh] overflow-y-auto"
      >
        <div className="flex items-center justify-between">
          <div>
            <h3 className="text-base font-bold text-slate-900">
              Sổ Thu / Chi quỹ khác — {formatMonthLabel(activeMonth)}
            </h3>
            <p className="text-[11px] text-slate-500">
              Bánh sinh nhật, giao lưu, đóng lẻ thỏa thuận, hoặc chi sân thêm giờ trực tiếp từ quỹ
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-8 h-8 rounded-full bg-slate-100 flex items-center justify-center text-slate-600 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="space-y-2.5">
          {transferCount > 0 && (
            <p className="text-[11px] text-violet-800 bg-violet-50 border border-violet-200 rounded-xl px-3 py-2">
              Tháng này có <strong>{transferCount} bút toán Kết chuyển</strong> giữa 2 quỹ (được giữ nguyên, không bị thay đổi khi lưu bảng này).
            </p>
          )}
          {drafts.length === 0 ? (
            <p className="text-xs text-slate-500 bg-slate-50 rounded-xl px-3 py-2.5 border border-slate-100">
              Chưa có khoản Thu / Chi quỹ nào. Bấm nút bên dưới để thêm.
            </p>
          ) : (
            drafts.map((t, idx) => (
              <div
                key={t.id || idx}
                className="rounded-xl bg-slate-50 border border-slate-200 p-3 space-y-2"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="grid grid-cols-3 gap-1 flex-1">
                    <button
                      type="button"
                      onClick={() =>
                        setDrafts((prev) =>
                          prev.map((it, i) =>
                            i === idx ? { ...it, type: 'INCOME', entry_type: 'INCOME' } : it
                          )
                        )
                      }
                      className={`py-1.5 px-1.5 rounded-lg text-[11px] font-bold border transition cursor-pointer ${
                        t.type === 'INCOME' && t.entry_type !== 'ADJUSTMENT'
                          ? 'bg-emerald-600 text-white border-emerald-600 shadow-xs'
                          : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-100'
                      }`}
                    >
                      Thu (+)
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setDrafts((prev) =>
                          prev.map((it, i) =>
                            i === idx ? { ...it, type: 'EXPENSE', entry_type: 'EXPENSE' } : it
                          )
                        )
                      }
                      className={`py-1.5 px-1.5 rounded-lg text-[11px] font-bold border transition cursor-pointer ${
                        t.type === 'EXPENSE' && t.entry_type !== 'ADJUSTMENT'
                          ? 'bg-rose-600 text-white border-rose-600 shadow-xs'
                          : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-100'
                      }`}
                    >
                      Chi (−)
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setDrafts((prev) =>
                          prev.map((it, i) =>
                            i === idx ? { ...it, entry_type: 'ADJUSTMENT' } : it
                          )
                        )
                      }
                      className={`py-1.5 px-1.5 rounded-lg text-[11px] font-bold border transition cursor-pointer ${
                        t.entry_type === 'ADJUSTMENT'
                          ? 'bg-amber-600 text-white border-amber-600 shadow-xs'
                          : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-100'
                      }`}
                    >
                      Điều chỉnh
                    </button>
                  </div>
                  <button
                    type="button"
                    onClick={() => setDrafts((prev) => prev.filter((_, i) => i !== idx))}
                    className="p-1.5 text-rose-500 hover:text-rose-700 cursor-pointer"
                    aria-label="Xóa dòng thu chi quỹ"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>

                {t.entry_type === 'ADJUSTMENT' && (
                  <div className="flex items-center gap-1.5 text-[11px]">
                    <span className="text-amber-800 font-semibold">Hướng điều chỉnh:</span>
                    <button
                      type="button"
                      onClick={() =>
                        setDrafts((prev) =>
                          prev.map((it, i) => (i === idx ? { ...it, type: 'INCOME' } : it))
                        )
                      }
                      className={`px-2 py-0.5 rounded-md font-bold cursor-pointer ${
                        t.type === 'INCOME'
                          ? 'bg-emerald-600 text-white'
                          : 'bg-white border border-slate-200 text-slate-600'
                      }`}
                    >
                      Tăng (+Quỹ)
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setDrafts((prev) =>
                          prev.map((it, i) => (i === idx ? { ...it, type: 'EXPENSE' } : it))
                        )
                      }
                      className={`px-2 py-0.5 rounded-md font-bold cursor-pointer ${
                        t.type === 'EXPENSE'
                          ? 'bg-rose-600 text-white'
                          : 'bg-white border border-slate-200 text-slate-600'
                      }`}
                    >
                      Giảm (−Quỹ)
                    </button>
                  </div>
                )}

                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    onClick={() =>
                      setDrafts((prev) =>
                        prev.map((it, i) =>
                          i === idx ? { ...it, fund_id: 'OPERATING_FUND' } : it
                        )
                      )
                    }
                    className={`py-1 px-2 rounded-lg text-[11px] font-bold border transition cursor-pointer ${
                      (t.fund_id || 'OPERATING_FUND') === 'OPERATING_FUND'
                        ? 'bg-sky-700 text-white border-sky-700'
                        : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-100'
                    }`}
                  >
                    Quỹ Sân tháng (bù trừ)
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setDrafts((prev) =>
                        prev.map((it, i) =>
                          i === idx ? { ...it, fund_id: 'RESERVE_FUND' } : it
                        )
                      )
                    }
                    className={`py-1 px-2 rounded-lg text-[11px] font-bold border transition cursor-pointer ${
                      t.fund_id === 'RESERVE_FUND'
                        ? 'bg-violet-700 text-white border-violet-700'
                        : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-100'
                    }`}
                  >
                    Quỹ Dự phòng CLB
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <div>
                    <label className="block text-[10px] text-slate-500 mb-0.5">Ngày</label>
                    <input
                      type="date"
                      value={t.date}
                      onChange={(e) =>
                        setDrafts((prev) =>
                          prev.map((it, i) => (i === idx ? { ...it, date: e.target.value } : it))
                        )
                      }
                      className="w-full rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs font-semibold"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] text-slate-500 mb-0.5">Danh mục</label>
                    <select
                      value={t.category}
                      onChange={(e) => {
                        const nextCat = e.target.value as FundTransactionCategory;
                        setDrafts((prev) =>
                          prev.map((it, i) =>
                            i === idx
                              ? {
                                  ...it,
                                  category: nextCat,
                                  fund_id: suggestFundForCategory(nextCat),
                                }
                              : it
                          )
                        );
                      }}
                      className="w-full rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs font-semibold"
                    >
                      {FUND_CATEGORY_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-[10px] text-slate-500 mb-0.5">Số tiền (đ)</label>
                    <input
                      type="number"
                      min={0}
                      step={1000}
                      value={t.amount || ''}
                      onChange={(e) =>
                        setDrafts((prev) =>
                          prev.map((it, i) =>
                            i === idx ? { ...it, amount: Number(e.target.value) || 0 } : it
                          )
                        )
                      }
                      placeholder="VD: 390000"
                      className={`w-full rounded-lg border bg-white px-2 py-1.5 text-xs font-extrabold ${
                        t.type === 'INCOME'
                          ? 'border-emerald-300 text-emerald-700'
                          : 'border-rose-300 text-rose-700'
                      }`}
                    />
                  </div>
                </div>

                {t.category === 'OVERTIME_PAID' && t.type === 'EXPENSE' && (
                  <p className="text-[10px] text-blue-700 bg-blue-50 border border-blue-200 rounded-lg px-2 py-1">
                    Khoản chi thêm giờ từ quỹ sẽ tự động trừ khỏi gợi ý Thêm giờ tháng sau để tránh tính trùng 2 lần.
                  </p>
                )}

                <input
                  type="text"
                  value={t.note}
                  onChange={(e) =>
                    setDrafts((prev) =>
                      prev.map((it, i) => (i === idx ? { ...it, note: e.target.value } : it))
                    )
                  }
                  placeholder="Nội dung (VD: Mua bánh sinh nhật Huấn + Ngân, Thu chú Mãnh T11...)"
                  className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs"
                />
              </div>
            ))
          )}
        </div>

        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={() => handleAddDraft('INCOME')}
            className="py-2 rounded-xl border border-dashed border-emerald-400 text-emerald-700 hover:bg-emerald-50 text-xs font-bold cursor-pointer flex items-center justify-center gap-1"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Thêm khoản Thu</span>
          </button>
          <button
            type="button"
            onClick={() => handleAddDraft('EXPENSE')}
            className="py-2 rounded-xl border border-dashed border-rose-400 text-rose-700 hover:bg-rose-50 text-xs font-bold cursor-pointer flex items-center justify-center gap-1"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Thêm khoản Chi</span>
          </button>
        </div>

        <button
          type="submit"
          disabled={busy}
          className="w-full py-3 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-sm font-bold cursor-pointer disabled:opacity-60"
        >
          {busy ? 'Đang lưu...' : 'Lưu sổ Thu / Chi quỹ khác'}
        </button>
      </form>
    </div>
  );
}
