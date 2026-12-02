import { useState } from 'react';
import {
  AlertTriangle,
  ArrowRightLeft,
  Calculator,
  ChevronDown,
  ChevronUp,
  HelpCircle,
  History,
  Landmark,
  PackagePlus,
  PlusCircle,
  X,
} from 'lucide-react';
import type { ClubFundSummary } from '../../types';
import { formatShuttleStock } from '../../utils/badmintonCost';
import { formatVND } from '../../utils/vietqr';

export interface TreasurerBalanceCardProps {
  fundSummary: ClubFundSummary;
  activeMonth: string;
  isEditor: boolean;
  shuttlesPerTube?: number;
  onOpenTransfer: () => void;
  onOpenReserveHistory: () => void;
  onOpenFundTx: () => void;
  onOpenRestock?: () => void;
  onOpenDrinkingVariance?: () => void;
  onGoToDebts?: () => void;
}

type DetailKey =
  | 'BANK'
  | 'OPERATING'
  | 'RESERVE'
  | 'DEPOSIT'
  | 'SHUTTLE'
  | 'DRINKING'
  | 'CLEARING'
  | 'RECEIVABLES'
  | 'NON_CASH'
  | 'NET_WORTH';

function formatSignedVND(value: number): string {
  const n = Math.round(Number(value) || 0);
  if (n > 0) return `+${formatVND(n)}`;
  if (n < 0) return `−${formatVND(Math.abs(n))}`;
  return formatVND(0);
}

/**
 * Bảng cân đối 5 Quỹ CLB + Trung chuyển Thủ quỹ & Diễn giải công thức tương tác từng con số.
 */
export function TreasurerBalanceCard({
  fundSummary,
  activeMonth,
  isEditor,
  shuttlesPerTube = 12,
  onOpenTransfer,
  onOpenReserveHistory,
  onOpenFundTx,
  onOpenRestock,
  onOpenDrinkingVariance,
  onGoToDebts,
}: TreasurerBalanceCardProps) {
  const [selectedDetail, setSelectedDetail] = useState<DetailKey | null>(null);

  const toggleDetail = (key: DetailKey) => {
    setSelectedDetail((curr) => (curr === key ? null : key));
  };

  const bankCash = fundSummary.expectedTreasurerBankCash ?? fundSummary.totalClubCashBalance;
  const monthLabel = activeMonth.includes('-')
    ? `T${activeMonth.slice(5, 7)}/${activeMonth.slice(0, 4)}`
    : activeMonth;
  const perTube = shuttlesPerTube === 10 ? 10 : 12;
  const shuttleQty = fundSummary.shuttleInventoryQty ?? 0;
  const isOutOfShuttle = shuttleQty <= 0;
  const isLowShuttle = shuttleQty > 0 && shuttleQty <= perTube;
  const ob = fundSummary.operatingBreakdown;
  const lots = fundSummary.shuttleInventoryLots || [];
  const activeLots = lots.filter((l) => l.remainingQty > 0);

  return (
    <div className="bg-white rounded-2xl border border-slate-200/90 shadow-xs overflow-hidden">
      {/* Hero Banner: Số dư kỳ vọng TK Ngân hàng Thủ quỹ */}
      <div className="bg-linear-to-r from-slate-900 via-slate-800 to-indigo-950 text-white p-4">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <button
            type="button"
            onClick={() => toggleDetail('BANK')}
            className="text-left group cursor-pointer focus:outline-none"
          >
            <div className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-indigo-200">
              <Landmark className="w-3.5 h-3.5 text-emerald-300" />
              <span>Số dư kỳ vọng TK Ngân hàng Thủ quỹ ({monthLabel})</span>
              <span className="inline-flex items-center gap-0.5 text-[10px] font-semibold px-1.5 py-0.5 rounded bg-white/10 text-indigo-100 group-hover:bg-white/20">
                {selectedDetail === 'BANK' ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
                <span>Xem công thức</span>
              </span>
            </div>
            <p className="text-2xl sm:text-3xl font-black tracking-tight mt-1 text-white">
              {formatVND(bankCash)}
            </p>
            <p className="text-[11px] text-slate-300 mt-0.5">
              Tổng tiền mặt thực tế Thủ quỹ đang giữ hộ cho cả 5 quỹ CLB + trung chuyển ăn nhậu (bấm từng ô bên dưới để xem diễn giải số liệu)
            </p>
          </button>

          <div className="flex flex-wrap items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={onOpenReserveHistory}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-white/10 hover:bg-white/20 text-white text-xs font-semibold transition cursor-pointer"
            >
              <History className="w-3.5 h-3.5" />
              <span>Lịch sử Dự phòng</span>
            </button>
            {isEditor && (
              <>
                <button
                  type="button"
                  onClick={onOpenFundTx}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-white/15 hover:bg-white/25 text-white text-xs font-bold transition cursor-pointer"
                >
                  <PlusCircle className="w-3.5 h-3.5 text-emerald-300" />
                  <span>Ghi Thu/Chi quỹ</span>
                </button>
                <button
                  type="button"
                  onClick={onOpenTransfer}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-violet-500 hover:bg-violet-400 text-white text-xs font-bold shadow-xs transition cursor-pointer"
                >
                  <ArrowRightLeft className="w-3.5 h-3.5" />
                  <span>Chuyển quỹ</span>
                </button>
              </>
            )}
          </div>
        </div>
      </div>

      {/* Cảnh báo hết / sắp hết cầu trong Kho CLB */}
      {(isOutOfShuttle || isLowShuttle) && (
        <div
          className={`px-3.5 py-2.5 border-b flex flex-wrap items-center justify-between gap-2 text-xs ${
            isOutOfShuttle
              ? 'bg-rose-50 border-rose-200 text-rose-900'
              : 'bg-amber-50 border-amber-200 text-amber-900'
          }`}
        >
          <div className="flex items-center gap-2 min-w-0">
            <AlertTriangle
              className={`w-4 h-4 shrink-0 ${isOutOfShuttle ? 'text-rose-600' : 'text-amber-600'}`}
            />
            <span className="font-semibold">
              {isOutOfShuttle
                ? `Kho cầu CLB đã hết (${formatShuttleStock(shuttleQty, perTube)}) — hãy mua/góp bổ sung trước buổi tới.`
                : `Kho cầu CLB sắp hết (còn ${formatShuttleStock(shuttleQty, perTube)}).`}
            </span>
          </div>
          {isEditor && onOpenRestock && (
            <button
              type="button"
              onClick={onOpenRestock}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-[11px] font-bold cursor-pointer shrink-0"
            >
              <PackagePlus className="w-3.5 h-3.5" />
              <span>Bổ sung Kho cầu</span>
            </button>
          )}
        </div>
      )}

      {/* Grid 5 Quỹ + 1 Trung chuyển (tất cả đều bấm để xem công thức) */}
      <div className="p-3.5 space-y-3">
        <div className="grid grid-cols-2 lg:grid-cols-3 gap-2.5">
          {/* 1. Quỹ Sân tháng */}
          <div
            role="button"
            tabIndex={0}
            onClick={() => toggleDetail('OPERATING')}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                toggleDetail('OPERATING');
              }
            }}
            className={`rounded-xl border p-3 cursor-pointer transition text-left ${
              selectedDetail === 'OPERATING'
                ? 'border-sky-500 bg-sky-50 ring-2 ring-sky-200'
                : 'border-sky-200/80 bg-sky-50/50 hover:border-sky-300'
            }`}
          >
            <div className="flex items-center justify-between gap-1">
              <span className="text-[11px] font-bold text-sky-900">1. Quỹ Sân tháng</span>
              <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded-md bg-sky-100 text-sky-700">
                Chi tiết ▾
              </span>
            </div>
            <p
              className={`text-base font-extrabold mt-1 ${
                fundSummary.operatingCashBalance >= 0 ? 'text-sky-900' : 'text-rose-600'
              }`}
            >
              {formatSignedVND(fundSummary.operatingCashBalance)}
            </p>
            <p className="text-[11px] text-slate-600 mt-1">
              Dự kiến cuối tháng:{' '}
              <span className="font-bold text-slate-800">
                {formatSignedVND(fundSummary.operatingCarryOut)}
              </span>
            </p>
          </div>

          {/* 2. Quỹ Dự phòng CLB */}
          <div
            role="button"
            tabIndex={0}
            onClick={() => toggleDetail('RESERVE')}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                toggleDetail('RESERVE');
              }
            }}
            className={`rounded-xl border p-3 cursor-pointer transition text-left ${
              selectedDetail === 'RESERVE'
                ? 'border-violet-500 bg-violet-50 ring-2 ring-violet-200'
                : 'border-violet-200/80 bg-violet-50/50 hover:border-violet-300'
            }`}
          >
            <div className="flex items-center justify-between gap-1">
              <span className="text-[11px] font-bold text-violet-900">2. Quỹ Dự phòng CLB</span>
              <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded-md bg-violet-100 text-violet-700">
                Chi tiết ▾
              </span>
            </div>
            <p
              className={`text-base font-extrabold mt-1 ${
                fundSummary.reserveBalance >= 0 ? 'text-violet-900' : 'text-rose-600'
              }`}
            >
              {formatVND(fundSummary.reserveBalance)}
            </p>
            <p className="text-[11px] text-slate-600 mt-1">
              Biến động {monthLabel}:{' '}
              <span
                className={`font-bold ${
                  fundSummary.reserveMonthNet >= 0 ? 'text-emerald-700' : 'text-rose-600'
                }`}
              >
                {formatSignedVND(fundSummary.reserveMonthNet)}
              </span>
            </p>
          </div>

          {/* 3. Quỹ Cọc & Ký quỹ */}
          <div
            role="button"
            tabIndex={0}
            onClick={() => toggleDetail('DEPOSIT')}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                toggleDetail('DEPOSIT');
              }
            }}
            className={`rounded-xl border p-3 cursor-pointer transition text-left ${
              selectedDetail === 'DEPOSIT'
                ? 'border-amber-500 bg-amber-50 ring-2 ring-amber-200'
                : 'border-amber-200/80 bg-amber-50/50 hover:border-amber-300'
            }`}
          >
            <div className="flex items-center justify-between gap-1">
              <span className="text-[11px] font-bold text-amber-900">3. Quỹ Cọc &amp; Ký quỹ</span>
              <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded-md bg-amber-100 text-amber-800">
                Chi tiết ▾
              </span>
            </div>
            <p
              className={`text-base font-extrabold mt-1 ${
                (fundSummary.depositFundNetCash ?? 0) >= 0 ? 'text-amber-900' : 'text-rose-600'
              }`}
            >
              {formatSignedVND(fundSummary.depositFundNetCash ?? 0)}
            </p>
            <div className="text-[10px] text-slate-600 mt-1 space-y-0.5 leading-tight">
              <p>
                Nợ cọc TV:{' '}
                <strong className="text-slate-800">
                  {formatVND(fundSummary.memberDepositLiability ?? 0)}
                </strong>{' '}
                · Cọc sân:{' '}
                <strong className="text-slate-800">
                  {formatVND(fundSummary.venueDepositAsset ?? 0)}
                </strong>
              </p>
              {(fundSummary.carryOverCreditsLiability ?? 0) > 0 && (
                <p>
                  Dư góp cầu chờ trừ:{' '}
                  <strong className="text-amber-800">
                    {formatVND(fundSummary.carryOverCreditsLiability ?? 0)}
                  </strong>
                </p>
              )}
            </div>
          </div>

          {/* 4. Kho Cầu CLB */}
          <div
            role="button"
            tabIndex={0}
            onClick={() => toggleDetail('SHUTTLE')}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                toggleDetail('SHUTTLE');
              }
            }}
            className={`rounded-xl border p-3 cursor-pointer transition text-left ${
              selectedDetail === 'SHUTTLE'
                ? 'border-teal-500 bg-teal-50 ring-2 ring-teal-200'
                : isOutOfShuttle
                ? 'border-rose-300 bg-rose-50/50 hover:border-rose-400'
                : 'border-teal-200/80 bg-teal-50/50 hover:border-teal-300'
            }`}
          >
            <div className="flex items-center justify-between gap-1">
              <span className="text-[11px] font-bold text-teal-900">4. Kho Cầu CLB</span>
              {onOpenRestock ? (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onOpenRestock();
                  }}
                  className={`text-[10px] font-bold px-1.5 py-0.5 rounded-md cursor-pointer ${
                    isEditor
                      ? 'bg-teal-700 hover:bg-teal-800 text-white'
                      : 'bg-teal-100 hover:bg-teal-200 text-teal-800'
                  }`}
                >
                  {isEditor ? 'Chỉnh / Sổ kho' : 'Sổ kho'}
                </button>
              ) : (
                <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded-md bg-teal-100 text-teal-800">
                  {perTube} cái/ống
                </span>
              )}
            </div>
            <p className={`text-sm sm:text-base font-extrabold mt-1 ${isOutOfShuttle ? 'text-rose-700' : 'text-teal-900'}`}>
              {formatShuttleStock(shuttleQty, perTube)}
            </p>
            <p className="text-[10px] text-slate-600 mt-1 leading-tight">
              Giá trị tồn (FIFO):{' '}
              <strong className="text-slate-800">{formatVND(fundSummary.shuttleInventoryValue ?? 0)}</strong>{' '}
              ({formatVND(fundSummary.shuttleInventoryAvgPrice ?? 0)}/cái) · Tiền kho:{' '}
              <strong className="text-slate-800">
                {formatSignedVND(fundSummary.shuttleInventoryCashNet ?? 0)}
              </strong>
            </p>
          </div>

          {/* 5. Quỹ Liên hoan / Nhậu */}
          <div
            role="button"
            tabIndex={0}
            onClick={() => toggleDetail('DRINKING')}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                toggleDetail('DRINKING');
              }
            }}
            className={`rounded-xl border p-3 cursor-pointer transition text-left ${
              selectedDetail === 'DRINKING'
                ? 'border-rose-500 bg-rose-50 ring-2 ring-rose-200'
                : 'border-rose-200/80 bg-rose-50/40 hover:border-rose-300'
            }`}
          >
            <div className="flex items-center justify-between gap-1">
              <span className="text-[11px] font-bold text-rose-900">5. Quỹ Liên hoan / Nhậu</span>
              <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded-md bg-rose-100 text-rose-700">
                Chi tiết ▾
              </span>
            </div>
            <p
              className={`text-base font-extrabold mt-1 ${
                (fundSummary.drinkingEventBalance ?? 0) >= 0 ? 'text-rose-900' : 'text-rose-600'
              }`}
            >
              {formatSignedVND(fundSummary.drinkingEventBalance ?? 0)}
            </p>
            <div className="mt-1 flex items-center justify-between gap-1 flex-wrap">
              <p className="text-[10px] text-slate-600 leading-tight">
                Không gộp lẫn tiền sân
              </p>
              {isEditor && onOpenDrinkingVariance && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onOpenDrinkingVariance();
                  }}
                  className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-rose-600 hover:bg-rose-700 text-white cursor-pointer"
                >
                  + Dư/Âm nhậu
                </button>
              )}
            </div>
          </div>

          {/* 6. Trung chuyển Thủ quỹ */}
          <div
            role="button"
            tabIndex={0}
            onClick={() => toggleDetail('CLEARING')}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                toggleDetail('CLEARING');
              }
            }}
            className={`rounded-xl border p-3 cursor-pointer transition text-left ${
              selectedDetail === 'CLEARING'
                ? 'border-indigo-500 bg-indigo-50 ring-2 ring-indigo-200'
                : 'border-indigo-200/80 bg-indigo-50/50 hover:border-indigo-300'
            }`}
          >
            <div className="flex items-center justify-between gap-1">
              <span className="text-[11px] font-bold text-indigo-900">6. Trung chuyển Nhậu</span>
              <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded-md bg-indigo-100 text-indigo-700">
                Chi tiết ▾
              </span>
            </div>
            <p
              className={`text-base font-extrabold mt-1 ${
                (fundSummary.clearingNetHeld ?? 0) >= 0 ? 'text-indigo-900' : 'text-rose-600'
              }`}
            >
              {formatSignedVND(fundSummary.clearingNetHeld ?? 0)}
            </p>
            <p className="text-[10px] text-slate-600 mt-1 leading-tight">
              Thu hộ:{' '}
              <strong className="text-emerald-700">
                +{formatVND(fundSummary.clearingUnreconciledIn ?? 0)}
              </strong>{' '}
              · Ứng trả:{' '}
              <strong className="text-rose-600">
                −{formatVND(fundSummary.clearingUnreconciledOut ?? 0)}
              </strong>
            </p>
          </div>
        </div>

        {/* Summary Bar: Phải thu, Tài sản phi tiền mặt, Tài sản ròng CLB (cũng bấm xem công thức) */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 rounded-xl bg-slate-50 border border-slate-200 p-2 text-xs">
          <button
            type="button"
            onClick={() => toggleDetail('RECEIVABLES')}
            className={`rounded-lg px-2.5 py-1.5 flex items-center justify-between sm:block text-left cursor-pointer transition ${
              selectedDetail === 'RECEIVABLES'
                ? 'bg-amber-50 ring-1 ring-amber-400'
                : 'hover:bg-white'
            }`}
          >
            <span className="text-[11px] text-slate-500">
              Công nợ phải thu (chưa đóng) ▾
            </span>
            <p className="font-bold text-amber-700 sm:mt-0.5">
              {formatVND(fundSummary.totalClubReceivables ?? 0)}
            </p>
          </button>

          <button
            type="button"
            onClick={() => toggleDetail('NON_CASH')}
            className={`rounded-lg px-2.5 py-1.5 flex items-center justify-between sm:block text-left cursor-pointer transition ${
              selectedDetail === 'NON_CASH'
                ? 'bg-teal-50 ring-1 ring-teal-400'
                : 'hover:bg-white'
            }`}
          >
            <span className="text-[11px] text-slate-500">
              Tài sản phi tiền mặt (Kho + Cọc) ▾
            </span>
            <p className="font-bold text-teal-700 sm:mt-0.5">
              {formatVND(fundSummary.totalNonCashAssets ?? 0)}
            </p>
          </button>

          <button
            type="button"
            onClick={() => toggleDetail('NET_WORTH')}
            className={`rounded-lg px-2.5 py-1.5 flex items-center justify-between sm:block text-left cursor-pointer transition ${
              selectedDetail === 'NET_WORTH'
                ? 'bg-emerald-50 ring-1 ring-emerald-400'
                : 'hover:bg-white'
            }`}
          >
            <span className="text-[11px] text-slate-500">
              Tài sản ròng thực của CLB ▾
            </span>
            <p className="font-extrabold text-emerald-700 sm:mt-0.5">
              {formatVND(fundSummary.totalClubNetWorth ?? fundSummary.totalClubProjectedBalance)}
            </p>
          </button>
        </div>

        {/* PANEL DIỄN GIẢI CÔNG THỨC SỐ THẬT KHI BẤM VÀO Ô BẤT KỲ */}
        {selectedDetail && (
          <div className="rounded-2xl border border-indigo-200 bg-indigo-50/40 p-3.5 space-y-2.5 text-xs">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 font-bold text-indigo-950">
                <Calculator className="w-4 h-4 text-indigo-600 shrink-0" />
                <span>
                  {selectedDetail === 'BANK' &&
                    `Diễn giải Số dư kỳ vọng TK Ngân hàng (${monthLabel})`}
                  {selectedDetail === 'OPERATING' && `Diễn giải 1. Quỹ Sân tháng (${monthLabel})`}
                  {selectedDetail === 'RESERVE' && `Diễn giải 2. Quỹ Dự phòng CLB (${monthLabel})`}
                  {selectedDetail === 'DEPOSIT' && 'Diễn giải 3. Quỹ Cọc & Ký quỹ'}
                  {selectedDetail === 'SHUTTLE' && 'Diễn giải 4. Kho Cầu CLB (Từng lô FIFO)'}
                  {selectedDetail === 'DRINKING' && 'Diễn giải 5. Quỹ Liên hoan / Nhậu'}
                  {selectedDetail === 'CLEARING' && 'Diễn giải 6. Khay Trung chuyển Nhậu'}
                  {selectedDetail === 'RECEIVABLES' &&
                    `Diễn giải Công nợ cầu phải thu (${monthLabel})`}
                  {selectedDetail === 'NON_CASH' && 'Diễn giải Tài sản phi tiền mặt'}
                  {selectedDetail === 'NET_WORTH' && 'Diễn giải Tài sản ròng thực của CLB'}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setSelectedDetail(null)}
                className="p-1 rounded-lg hover:bg-white text-slate-500 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>

            {selectedDetail === 'BANK' && (
              <div className="space-y-1 bg-white rounded-xl border border-indigo-100 p-3">
                <FormulaRow label="1. Quỹ Sân tháng (tiền mặt)" value={fundSummary.operatingCashBalance} />
                <FormulaRow label="2. Quỹ Dự phòng CLB" value={fundSummary.reserveBalance} />
                <FormulaRow label="3. Dòng tiền ròng Quỹ Cọc" value={fundSummary.depositFundNetCash ?? 0} />
                <FormulaRow label="4. Dòng tiền Kho Cầu CLB" value={fundSummary.shuttleInventoryCashNet ?? 0} />
                <FormulaRow label="5. Quỹ Liên hoan / Nhậu" value={fundSummary.drinkingEventBalance ?? 0} />
                <FormulaRow label="6. Khay Trung chuyển Nhậu" value={fundSummary.clearingNetHeld ?? 0} />
                <FormulaTotal label="= Số dư kỳ vọng TK Ngân hàng" value={bankCash} />
              </div>
            )}

            {selectedDetail === 'OPERATING' && ob && (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                <div className="bg-white rounded-xl border border-sky-100 p-3 space-y-1">
                  <p className="text-[11px] font-bold text-sky-900 mb-1">
                    A. Tiền mặt hiện tại ({formatSignedVND(fundSummary.operatingCashBalance)})
                  </p>
                  <FormulaRow label="Bù trừ tháng trước (carry_in)" value={ob.carryIn} />
                  <FormulaRow label="Đã thu thành viên cố định" value={ob.collectedMainTotal} />
                  <FormulaRow label="Đã thu khách vãng lai" value={ob.guestPaidAmount} />
                  <FormulaRow label="Tiền cầu Kho đánh lẻ đã thu" value={ob.clubFundShuttleCollected} />
                  <FormulaRow label="Thu / Chi quỹ khác" value={ob.fundTransactionsNet} />
                  <FormulaRow label="Đã trả tiền thuê sân chủ sân" value={-ob.paidVenueOutflow} />
                  <FormulaRow label="Hoàn tiền góp / mua hộ cầu" value={-(ob.refundCreditsTotal + ob.paidFromFundContribsTotal)} />
                  <FormulaTotal label="= Tiền mặt Quỹ Sân tháng" value={fundSummary.operatingCashBalance} />
                </div>

                <div className="bg-white rounded-xl border border-sky-100 p-3 space-y-1">
                  <p className="text-[11px] font-bold text-sky-900 mb-1">
                    B. Dự kiến cuối tháng khi thu đủ ({formatSignedVND(fundSummary.operatingCarryOut)})
                  </p>
                  <FormulaRow label="Bù trừ tháng trước (carry_in)" value={ob.carryIn} />
                  <FormulaRow label="Tổng phải thu thành viên MAIN" value={ob.billedTotal} />
                  <FormulaRow label="Đã thu khách vãng lai" value={ob.guestPaidAmount} />
                  <FormulaRow label="Tiền cầu Kho ở buổi Đánh lẻ" value={ob.clubFundShuttleCollected + ob.unpaidClubFundShuttle} />
                  <FormulaRow label="Thu / Chi quỹ khác" value={ob.fundTransactionsNet} />
                  <FormulaRow label="Tổng hóa đơn chủ sân (sân + cầu + thêm giờ)" value={-ob.actualCost} />
                  <FormulaRow label="Hoàn tiền góp / mua hộ cầu" value={-(ob.refundCreditsTotal + ob.paidFromFundContribsTotal)} />
                  <FormulaTotal label="= Dự kiến cuối tháng" value={fundSummary.operatingCarryOut} />
                </div>
              </div>
            )}

            {selectedDetail === 'RESERVE' && (
              <div className="bg-white rounded-xl border border-violet-100 p-3 space-y-2">
                <FormulaRow label={`Thu trong ${monthLabel}`} value={fundSummary.reserveMonthIncome} />
                <FormulaRow label={`Chi trong ${monthLabel}`} value={-fundSummary.reserveMonthExpense} />
                <FormulaRow label={`Biến động ròng ${monthLabel}`} value={fundSummary.reserveMonthNet} />
                <FormulaTotal label="= Số dư lũy kế Quỹ Dự phòng" value={fundSummary.reserveBalance} />
                <div className="pt-1 flex justify-end">
                  <button
                    type="button"
                    onClick={onOpenReserveHistory}
                    className="px-2.5 py-1 rounded-lg bg-violet-600 hover:bg-violet-700 text-white text-[11px] font-bold cursor-pointer"
                  >
                    Mở Lịch sử Dự phòng ↓
                  </button>
                </div>
              </div>
            )}

            {selectedDetail === 'DEPOSIT' && (
              <div className="bg-white rounded-xl border border-amber-100 p-3 space-y-1">
                <FormulaRow label="Tiền cọc thành viên đang giữ (+)" value={fundSummary.memberDepositLiability ?? 0} />
                <FormulaRow label="Tiền đã đặt cọc chủ sân (−)" value={-(fundSummary.venueDepositAsset ?? 0)} />
                <FormulaTotal label="= Dòng tiền ròng trong TK Ngân hàng" value={fundSummary.depositFundNetCash ?? 0} />
                <p className="text-[11px] text-slate-500 pt-1">
                  Dư góp cầu chờ trừ đầu tháng sau: <strong>{formatVND(fundSummary.carryOverCreditsLiability ?? 0)}</strong> (nằm ở nghĩa vụ nợ thành viên).
                </p>
              </div>
            )}

            {selectedDetail === 'SHUTTLE' && (
              <div className="bg-white rounded-xl border border-teal-100 p-3 space-y-2">
                {activeLots.length === 0 ? (
                  <p className="text-slate-500">Hiện không còn lô cầu nào tồn trong kho.</p>
                ) : (
                  <div className="space-y-1">
                    {activeLots.map((l) => (
                      <div key={l.lotId} className="flex items-center justify-between gap-2 text-[11px]">
                        <span className="text-slate-700 truncate">
                          <strong>{l.ownerName}</strong> ({l.sourceLabel} · {formatVND(l.tubePrice)}/ống · còn {l.remainingQty}/{l.initialQty} cái)
                        </span>
                        <strong className="text-teal-800 shrink-0">{formatVND(l.remainingValue)}</strong>
                      </div>
                    ))}
                  </div>
                )}
                <FormulaTotal
                  label={`= Tổng giá trị tồn (${formatShuttleStock(shuttleQty, perTube)})`}
                  value={fundSummary.shuttleInventoryValue ?? 0}
                />
                {onOpenRestock && (
                  <div className="pt-1 flex justify-end">
                    <button
                      type="button"
                      onClick={onOpenRestock}
                      className="px-2.5 py-1 rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-[11px] font-bold cursor-pointer"
                    >
                      Mở Sổ &amp; Chi tiết Lô cầu →
                    </button>
                  </div>
                )}
              </div>
            )}

            {selectedDetail === 'DRINKING' && (
              <div className="bg-white rounded-xl border border-rose-100 p-3 space-y-1">
                <FormulaTotal label="= Số dư Quỹ Liên hoan / Nhậu (tách riêng 100%)" value={fundSummary.drinkingEventBalance ?? 0} />
                <p className="text-[11px] text-slate-500 pt-1">
                  Quỹ này chỉ chứa thu/chi tiệc liên hoan hoặc khoản chênh lệch nhỏ buổi Nhậu (chỉ Editor thấy), không bao giờ cộng lẫn vào tiền sân.
                </p>
              </div>
            )}

            {selectedDetail === 'CLEARING' && (
              <div className="bg-white rounded-xl border border-indigo-100 p-3 space-y-1.5">
                <FormulaRow label="Tiền nhậu đã thu hộ qua Gộp 1+2+3" value={fundSummary.clearingUnreconciledIn ?? 0} />
                <FormulaRow label="Tiền đã ứng trả lại người chi nhậu" value={-(fundSummary.clearingUnreconciledOut ?? 0)} />
                <FormulaTotal label="= Đang tạm giữ chờ đối soát (sẽ về 0đ khi trả hết)" value={fundSummary.clearingNetHeld ?? 0} />
                {onGoToDebts && (
                  <div className="pt-1 flex justify-end">
                    <button
                      type="button"
                      onClick={onGoToDebts}
                      className="px-2.5 py-1 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-[11px] font-bold cursor-pointer"
                    >
                      Mở bảng Đối soát (1+2+3) →
                    </button>
                  </div>
                )}
              </div>
            )}

            {selectedDetail === 'RECEIVABLES' && ob && (
              <div className="bg-white rounded-xl border border-amber-100 p-3 space-y-1">
                <FormulaRow label="[1] Cầu lông tháng chưa thu (MAIN)" value={ob.unpaidMainTotal} />
                <FormulaRow label="[2a] Khách vãng lai chưa thu" value={ob.unpaidGuestAmount} />
                <FormulaRow label="[2b] Cầu Kho ở buổi Đánh lẻ chưa thu" value={ob.unpaidClubFundShuttle} />
                <FormulaTotal label="= Tổng Công nợ cầu phải thu" value={fundSummary.totalClubReceivables ?? 0} />
              </div>
            )}

            {selectedDetail === 'NON_CASH' && (
              <div className="bg-white rounded-xl border border-teal-100 p-3 space-y-1">
                <FormulaRow label="Giá trị cầu đang tồn trong Kho (FIFO)" value={fundSummary.shuttleInventoryValue ?? 0} />
                <FormulaRow label="Tiền đang đặt cọc chủ sân" value={fundSummary.venueDepositAsset ?? 0} />
                <FormulaTotal label="= Tổng Tài sản phi tiền mặt" value={fundSummary.totalNonCashAssets ?? 0} />
              </div>
            )}

            {selectedDetail === 'NET_WORTH' && (
              <div className="bg-white rounded-xl border border-emerald-100 p-3 space-y-1">
                <FormulaRow label="(+) Số dư kỳ vọng TK Ngân hàng Thủ quỹ" value={bankCash} />
                <FormulaRow label="(+) Công nợ cầu phải thu chưa đóng" value={fundSummary.totalClubReceivables ?? 0} />
                <FormulaRow label="(+) Tài sản phi tiền mặt (Kho cầu + Cọc sân)" value={fundSummary.totalNonCashAssets ?? 0} />
                <FormulaRow label="(−) Nợ cọc thành viên giữ hộ" value={-(fundSummary.memberDepositLiability ?? 0)} />
                <FormulaRow label="(−) Dư góp cầu chờ trừ tháng sau" value={-(fundSummary.carryOverCreditsLiability ?? 0)} />
                <FormulaRow label="(−) Tiền nhậu đang giữ hộ (Khay 6)" value={-(fundSummary.clearingNetHeld ?? 0)} />
                <FormulaTotal
                  label="= Tài sản ròng thực của CLB"
                  value={fundSummary.totalClubNetWorth ?? fundSummary.totalClubProjectedBalance}
                />
              </div>
            )}
          </div>
        )}

        {/* Giải thích Phương trình Vàng cho Thủ quỹ */}
        <details className="rounded-xl border border-slate-200 bg-slate-50/70 px-3 py-2 text-[11px] text-slate-600">
          <summary className="cursor-pointer font-semibold text-slate-700 flex items-center gap-1.5 select-none">
            <HelpCircle className="w-3.5 h-3.5 text-indigo-600 shrink-0" />
            <span>Cách đọc Phương trình Vàng &amp; đối chiếu số dư Ngân hàng Thủ quỹ</span>
          </summary>
          <div className="mt-2 space-y-1.5 text-[11px] leading-relaxed text-slate-600">
            <p>
              <strong>Số dư TK Ngân hàng kỳ vọng</strong> = Quỹ Sân tháng (tiền mặt đã thu − đã trả
              chủ sân){' '}
              <strong>+</strong> Quỹ Dự phòng CLB <strong>+</strong> Dòng tiền ròng Quỹ Cọc{' '}
              <strong>+</strong> Dòng tiền ròng Kho Cầu <strong>+</strong> Quỹ Liên hoan{' '}
              <strong>+</strong> Trung chuyển Thủ quỹ (tiền nhậu đang giữ hộ chưa trả hết chủ chi).
            </p>
            <p>
              <strong>Tài sản ròng thực CLB</strong> = Số dư TK Ngân hàng + Công nợ phải thu + Cọc
              đang gửi chủ sân + Giá trị cầu tồn kho (FIFO) − Tiền cọc thành viên − Dư góp cầu tháng
              trước − Tiền nhậu đang giữ hộ.
            </p>
          </div>
        </details>
      </div>
    </div>
  );
}

function FormulaRow({ label, value }: { label: string; value: number }) {
  const n = Math.round(Number(value) || 0);
  return (
    <div className="flex items-center justify-between gap-2 text-[11px] py-0.5">
      <span className="text-slate-600">{label}</span>
      <span
        className={`font-semibold font-mono shrink-0 ${
          n > 0 ? 'text-slate-900' : n < 0 ? 'text-rose-600' : 'text-slate-400'
        }`}
      >
        {formatSignedVND(n)}
      </span>
    </div>
  );
}

function FormulaTotal({ label, value }: { label: string; value: number }) {
  const n = Math.round(Number(value) || 0);
  return (
    <div className="flex items-center justify-between gap-2 text-xs font-extrabold pt-1.5 mt-1 border-t border-slate-200">
      <span className="text-slate-900">{label}</span>
      <span className={`font-mono shrink-0 ${n >= 0 ? 'text-emerald-700' : 'text-rose-600'}`}>
        {formatSignedVND(n)}
      </span>
    </div>
  );
}
