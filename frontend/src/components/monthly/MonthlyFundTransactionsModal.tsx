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
  Member,
} from '../../types';
import { getTodayDateStr } from '../../utils/dateFilters';

export interface MonthlyFundTransactionsModalProps {
  activeMonth: string;
  transactions: ClubFundTransaction[];
  members?: Member[];
  initialDraft?: ClubFundTransaction | null;
  onClose: () => void;
  onSuccess: () => Promise<boolean | void>;
}

const FUND_SELECTOR_OPTIONS: Array<{
  id: FundAccountId;
  shortLabel: string;
  activeClass: string;
}> = [
  { id: 'OPERATING_FUND', shortLabel: '1. Sân tháng', activeClass: 'bg-sky-700 text-white border-sky-700' },
  { id: 'RESERVE_FUND', shortLabel: '2. Dự phòng', activeClass: 'bg-violet-700 text-white border-violet-700' },
  { id: 'DEPOSIT_FUND', shortLabel: '3. Cọc & Ký quỹ', activeClass: 'bg-amber-700 text-white border-amber-700' },
  { id: 'SHUTTLE_INVENTORY', shortLabel: '4. Kho Cầu', activeClass: 'bg-teal-700 text-white border-teal-700' },
  { id: 'DRINKING_EVENT_FUND', shortLabel: '5. Liên hoan', activeClass: 'bg-rose-700 text-white border-rose-700' },
];

const FUND_CATEGORY_GROUPS: Array<{
  groupLabel: string;
  options: Array<{ value: FundTransactionCategory; label: string }>;
}> = [
  {
    groupLabel: 'Quỹ Dự phòng & Sự kiện CLB',
    options: [
      { value: 'GIFT_EVENT', label: 'Quà / Sinh nhật CLB' },
      { value: 'INTERCLUB', label: 'Thu / Chi giao lưu' },
      { value: 'RESERVE_TOPUP', label: 'Nạp thêm vào Quỹ Dự phòng' },
    ],
  },
  {
    groupLabel: 'Quỹ Sân tháng (vận hành)',
    options: [
      { value: 'OVERTIME_PAID', label: 'Chi sân thêm giờ trực tiếp từ quỹ' },
      { value: 'CUSTOM_MEMBER', label: 'Thu đóng thỏa thuận lẻ' },
      { value: 'SHUTTLE_REFUND', label: 'Hoàn tiền cầu cho thành viên' },
    ],
  },
  {
    groupLabel: 'Kho Cầu CLB',
    options: [
      { value: 'SHUTTLE_PURCHASE', label: 'Mua ống cầu nhập kho (Chi)' },
      { value: 'SHUTTLE_USAGE', label: 'Xuất / kiểm kê điều chỉnh tồn kho cầu' },
    ],
  },
  {
    groupLabel: 'Quỹ Cọc & Ký quỹ',
    options: [
      { value: 'MEMBER_DEPOSIT', label: 'Thành viên nạp tiền cọc (Thu)' },
      { value: 'MEMBER_DEPOSIT_REFUND', label: 'Hoàn trả cọc cho thành viên (Chi)' },
      { value: 'VENUE_DEPOSIT', label: 'Đặt cọc giữ sân cho chủ sân (Chi)' },
      { value: 'VENUE_DEPOSIT_RETURN', label: 'Chủ sân hoàn lại tiền cọc (Thu)' },
    ],
  },
  {
    groupLabel: 'Quỹ Liên hoan / Nhậu & Khác',
    options: [
      { value: 'DRINKING_SURPLUS', label: 'Thu đóng / tiền dư Quỹ Liên hoan' },
      { value: 'DRINKING_PARTY', label: 'Chi tiệc / tất niên từ Quỹ Nhậu' },
      { value: 'OTHER', label: 'Khác' },
    ],
  },
];

function suggestDefaultsForCategory(category: FundTransactionCategory): {
  fundId: FundAccountId;
  type: FundTransactionType;
  entryType?: FundLedgerEntryType;
} {
  switch (category) {
    case 'GIFT_EVENT':
      return { fundId: 'RESERVE_FUND', type: 'EXPENSE' };
    case 'INTERCLUB':
      return { fundId: 'RESERVE_FUND', type: 'EXPENSE' };
    case 'RESERVE_TOPUP':
      return { fundId: 'RESERVE_FUND', type: 'INCOME' };
    case 'SHUTTLE_PURCHASE':
      return { fundId: 'SHUTTLE_INVENTORY', type: 'EXPENSE' };
    case 'SHUTTLE_USAGE':
      return { fundId: 'SHUTTLE_INVENTORY', type: 'EXPENSE', entryType: 'ADJUSTMENT' };
    case 'MEMBER_DEPOSIT':
      return { fundId: 'DEPOSIT_FUND', type: 'INCOME' };
    case 'MEMBER_DEPOSIT_REFUND':
      return { fundId: 'DEPOSIT_FUND', type: 'EXPENSE' };
    case 'VENUE_DEPOSIT':
      return { fundId: 'DEPOSIT_FUND', type: 'EXPENSE' };
    case 'VENUE_DEPOSIT_RETURN':
      return { fundId: 'DEPOSIT_FUND', type: 'INCOME' };
    case 'DRINKING_SURPLUS':
      return { fundId: 'DRINKING_EVENT_FUND', type: 'INCOME' };
    case 'DRINKING_PARTY':
      return { fundId: 'DRINKING_EVENT_FUND', type: 'EXPENSE' };
    case 'CUSTOM_MEMBER':
      return { fundId: 'OPERATING_FUND', type: 'INCOME' };
    case 'OVERTIME_PAID':
    case 'SHUTTLE_REFUND':
    default:
      return { fundId: 'OPERATING_FUND', type: 'EXPENSE' };
  }
}

function formatMonthLabel(monthStr: string): string {
  const [y, m] = monthStr.split('-');
  return `Tháng ${m}/${y}`;
}

function defaultDateForMonth(monthStr: string): string {
  const today = getTodayDateStr();
  return today.startsWith(monthStr) ? today : `${monthStr}-01`;
}

/** Modal ghi nhận các khoản Thu / Chi qua 5 Quỹ CLB trong tháng. */
export function MonthlyFundTransactionsModal({
  activeMonth,
  transactions,
  members = [],
  initialDraft = null,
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
    const base =
      manualTransactions.length > 0
        ? manualTransactions.map((t) => ({
            ...t,
            fund_id: t.fund_id || 'OPERATING_FUND',
            entry_type: t.entry_type || (t.type === 'INCOME' ? 'INCOME' : 'EXPENSE'),
            shuttle_qty_delta: t.shuttle_qty_delta ?? 0,
            member_id: t.member_id || '',
          }))
        : [];
    if (initialDraft) {
      return [...base, initialDraft];
    }
    if (base.length > 0) return base;
    return [
      {
        id: `FND_${Date.now()}`,
        date: defaultDateForMonth(activeMonth),
        type: 'EXPENSE',
        entry_type: 'EXPENSE',
        fund_id: 'RESERVE_FUND',
        category: 'GIFT_EVENT',
        amount: 0,
        shuttle_qty_delta: 0,
        member_id: '',
        note: '',
      },
    ];
  });
  const [busy, setBusy] = useState(false);

  const handleAddDraft = (type: FundTransactionType = 'EXPENSE') => {
    const defaultCategory: FundTransactionCategory =
      type === 'INCOME' ? 'RESERVE_TOPUP' : 'GIFT_EVENT';
    const suggestion = suggestDefaultsForCategory(defaultCategory);
    setDrafts((prev) => [
      ...prev,
      {
        id: `FND_${Date.now()}_${prev.length}`,
        date: defaultDateForMonth(activeMonth),
        type,
        entry_type: type,
        fund_id: suggestion.fundId,
        category: defaultCategory,
        amount: 0,
        shuttle_qty_delta: 0,
        member_id: '',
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
        .filter((t) => {
          const amt = Math.round(Number(t.amount) || 0);
          const qty = Math.round(Number(t.shuttle_qty_delta) || 0);
          return amt > 0 || qty !== 0;
        })
        .map((t) => {
          const qtyDelta = Math.round(Number(t.shuttle_qty_delta) || 0);
          const memberId = String(t.member_id || '').trim();
          return {
            id: t.id,
            date: t.date || defaultDateForMonth(activeMonth),
            type: t.type,
            entry_type: (t.entry_type || t.type) as FundLedgerEntryType,
            fund_id: (t.fund_id || 'OPERATING_FUND') as FundAccountId,
            category: t.category,
            amount: Math.max(0, Math.round(Number(t.amount) || 0)),
            ...(qtyDelta !== 0 ? { shuttle_qty_delta: qtyDelta } : {}),
            ...(memberId ? { member_id: memberId } : {}),
            note: (t.note || '').trim(),
          };
        });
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

  const sortedMembers = [...members].sort((a, b) => a.name.localeCompare(b.name, 'vi'));

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
      onClick={onClose}
    >
      <form
        onSubmit={handleSubmit}
        onClick={(e) => e.stopPropagation()}
        className="w-full sm:max-w-xl bg-white rounded-t-3xl sm:rounded-2xl shadow-2xl p-5 space-y-3.5 max-h-[90vh] overflow-y-auto"
      >
        <div className="flex items-center justify-between">
          <div>
            <h3 className="text-base font-bold text-slate-900">
              Sổ Thu / Chi 5 Quỹ CLB — {formatMonthLabel(activeMonth)}
            </h3>
            <p className="text-[11px] text-slate-500">
              Quỹ Sân tháng, Quỹ Dự phòng, Quỹ Cọc &amp; Ký quỹ, Kho Cầu CLB và Quỹ Liên hoan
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
              Tháng này có <strong>{transferCount} bút toán kết chuyển quỹ</strong> (hiển thị tại
              bảng Nhật ký Quỹ; giữ nguyên khi lưu sổ).
            </p>
          )}
          {drafts.length === 0 ? (
            <p className="text-xs text-slate-500 text-center py-4">
              Chưa có khoản Thu / Chi thủ công nào trong tháng này.
            </p>
          ) : (
            drafts.map((t, idx) => {
              const showMemberPicker =
                t.category === 'MEMBER_DEPOSIT' || t.category === 'MEMBER_DEPOSIT_REFUND';
              const showShuttleQty =
                (t.fund_id || 'OPERATING_FUND') === 'SHUTTLE_INVENTORY' ||
                t.category === 'SHUTTLE_PURCHASE' ||
                t.category === 'SHUTTLE_USAGE';

              return (
                <div
                  key={t.id}
                  className="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-2.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="grid grid-cols-3 gap-1.5 flex-1">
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
                          (t.entry_type || t.type) === 'INCOME'
                            ? 'bg-emerald-600 text-white border-emerald-600 shadow-xs'
                            : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-100'
                        }`}
                      >
                        Thu (+Quỹ)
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
                          (t.entry_type || t.type) === 'EXPENSE'
                            ? 'bg-rose-600 text-white border-rose-600 shadow-xs'
                            : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-100'
                        }`}
                      >
                        Chi (−Quỹ)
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
                      <span className="text-amber-800 font-semibold">Hướng điều chỉnh tiền:</span>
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

                  {/* Chọn 1 trong 5 Quỹ */}
                  <div className="flex flex-wrap gap-1">
                    {FUND_SELECTOR_OPTIONS.map((fOpt) => (
                      <button
                        key={fOpt.id}
                        type="button"
                        onClick={() =>
                          setDrafts((prev) =>
                            prev.map((it, i) => (i === idx ? { ...it, fund_id: fOpt.id } : it))
                          )
                        }
                        className={`py-1 px-2 rounded-lg text-[10px] font-bold border transition cursor-pointer ${
                          (t.fund_id || 'OPERATING_FUND') === fOpt.id
                            ? fOpt.activeClass
                            : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-100'
                        }`}
                      >
                        {fOpt.shortLabel}
                      </button>
                    ))}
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
                          const def = suggestDefaultsForCategory(nextCat);
                          setDrafts((prev) =>
                            prev.map((it, i) =>
                              i === idx
                                ? {
                                    ...it,
                                    category: nextCat,
                                    fund_id: def.fundId,
                                    type: def.type,
                                    entry_type: def.entryType || def.type,
                                  }
                                : it
                            )
                          );
                        }}
                        className="w-full rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs font-semibold"
                      >
                        {FUND_CATEGORY_GROUPS.map((grp) => (
                          <optgroup key={grp.groupLabel} label={grp.groupLabel}>
                            {grp.options.map((opt) => (
                              <option key={opt.value} value={opt.value}>
                                {opt.label}
                              </option>
                            ))}
                          </optgroup>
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
                        placeholder={showShuttleQty ? 'VD: 1860000 (hoặc 0 nếu kiểm kê)' : 'VD: 390000'}
                        className={`w-full rounded-lg border bg-white px-2 py-1.5 text-xs font-extrabold ${
                          t.type === 'INCOME'
                            ? 'border-emerald-300 text-emerald-700'
                            : 'border-rose-300 text-rose-700'
                        }`}
                      />
                    </div>
                  </div>

                  {showShuttleQty && (
                    <div className="rounded-lg bg-teal-50/80 border border-teal-200 p-2 space-y-1.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <label className="text-[11px] font-bold text-teal-900">
                          Biến động số quả cầu (± quả)
                        </label>
                        <div className="flex items-center gap-1">
                          {[
                            { delta: 12, label: '+12 (1 ống)' },
                            { delta: 60, label: '+60 (5 ống)' },
                            { delta: -12, label: '-12' },
                          ].map((btn) => (
                            <button
                              key={btn.label}
                              type="button"
                              onClick={() =>
                                setDrafts((prev) =>
                                  prev.map((it, i) =>
                                    i === idx
                                      ? {
                                          ...it,
                                          shuttle_qty_delta:
                                            (Math.round(Number(it.shuttle_qty_delta) || 0)) +
                                            btn.delta,
                                        }
                                      : it
                                  )
                                )
                              }
                              className="px-2 py-0.5 rounded-md bg-white border border-teal-300 text-teal-800 text-[10px] font-bold hover:bg-teal-100 cursor-pointer"
                            >
                              {btn.label}
                            </button>
                          ))}
                        </div>
                      </div>
                      <input
                        type="number"
                        step={1}
                        value={t.shuttle_qty_delta ?? 0}
                        onChange={(e) =>
                          setDrafts((prev) =>
                            prev.map((it, i) =>
                              i === idx
                                ? { ...it, shuttle_qty_delta: Math.round(Number(e.target.value) || 0) }
                                : it
                            )
                          )
                        }
                        placeholder="VD: +72 (6 ống × 12 quả) hoặc -5 (hao hụt)"
                        className="w-full rounded-lg border border-teal-300 bg-white px-2.5 py-1 text-xs font-bold text-teal-900"
                      />
                      <p className="text-[10px] text-teal-700">
                        Nhập số dương (+) khi mua nhập kho; số âm (−) khi xuất hao hụt. Các buổi đánh
                        lẻ dùng &ldquo;Cầu Quỹ nhóm&rdquo; sẽ tự động trừ số quả trong kho.
                      </p>
                    </div>
                  )}

                  {showMemberPicker && sortedMembers.length > 0 && (
                    <div>
                      <label className="block text-[10px] text-amber-800 font-semibold mb-0.5">
                        Thành viên nạp / rút cọc (tùy chọn)
                      </label>
                      <select
                        value={t.member_id || ''}
                        onChange={(e) =>
                          setDrafts((prev) =>
                            prev.map((it, i) => (i === idx ? { ...it, member_id: e.target.value } : it))
                          )
                        }
                        className="w-full rounded-lg border border-amber-200 bg-white px-2 py-1.5 text-xs font-semibold"
                      >
                        <option value="">-- Không gắn riêng thành viên --</option>
                        {sortedMembers.map((m) => (
                          <option key={m.member_id} value={m.member_id}>
                            {m.name} ({m.type === 'GUEST' ? 'Khách' : 'Cố định'})
                          </option>
                        ))}
                      </select>
                    </div>
                  )}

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
                    placeholder="Nội dung (VD: Nhập 6 ống cầu T12, Bánh sinh nhật, Cọc sân T12...)"
                    className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs"
                  />
                </div>
              );
            })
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
          {busy ? 'Đang lưu...' : 'Lưu sổ Thu / Chi quỹ'}
        </button>
      </form>
    </div>
  );
}
