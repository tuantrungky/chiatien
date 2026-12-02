import {
  AlertTriangle,
  ArrowRightLeft,
  HelpCircle,
  History,
  Landmark,
  PackagePlus,
  PlusCircle,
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
}

function formatSignedVND(value: number): string {
  const n = Math.round(Number(value) || 0);
  if (n > 0) return `+${formatVND(n)}`;
  if (n < 0) return `−${formatVND(Math.abs(n))}`;
  return formatVND(0);
}

/**
 * Bảng cân đối 5 Quỹ CLB + Trung chuyển Thủ quỹ & Phương trình Vàng
 * đối chiếu số dư Tài khoản Ngân hàng Thủ quỹ.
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
}: TreasurerBalanceCardProps) {
  const bankCash = fundSummary.expectedTreasurerBankCash ?? fundSummary.totalClubCashBalance;
  const monthLabel = activeMonth.includes('-')
    ? `T${activeMonth.slice(5, 7)}/${activeMonth.slice(0, 4)}`
    : activeMonth;
  const perTube = shuttlesPerTube === 10 ? 10 : 12;
  const shuttleQty = fundSummary.shuttleInventoryQty ?? 0;
  const isOutOfShuttle = shuttleQty <= 0;
  const isLowShuttle = shuttleQty > 0 && shuttleQty <= perTube;

  return (
    <div className="bg-white rounded-2xl border border-slate-200/90 shadow-xs overflow-hidden">
      {/* Hero Banner: Số dư kỳ vọng TK Ngân hàng Thủ quỹ */}
      <div className="bg-linear-to-r from-slate-900 via-slate-800 to-indigo-950 text-white p-4">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div>
            <div className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-indigo-200">
              <Landmark className="w-3.5 h-3.5 text-emerald-300" />
              <span>Số dư kỳ vọng TK Ngân hàng Thủ quỹ ({monthLabel})</span>
            </div>
            <p className="text-2xl sm:text-3xl font-black tracking-tight mt-1 text-white">
              {formatVND(bankCash)}
            </p>
            <p className="text-[11px] text-slate-300 mt-0.5">
              Tổng tiền mặt thực tế Thủ quỹ đang giữ hộ cho cả 5 quỹ CLB + trung chuyển ăn nhậu
            </p>
          </div>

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

      {/* Grid 5 Quỹ + 1 Trung chuyển */}
      <div className="p-3.5 space-y-3">
        <div className="grid grid-cols-2 lg:grid-cols-3 gap-2.5">
          {/* 1. Quỹ Sân tháng */}
          <div className="rounded-xl border border-sky-200/80 bg-sky-50/50 p-3">
            <div className="flex items-center justify-between gap-1">
              <span className="text-[11px] font-bold text-sky-900">1. Quỹ Sân tháng</span>
              <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded-md bg-sky-100 text-sky-700">
                Tiền mặt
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
          <div className="rounded-xl border border-violet-200/80 bg-violet-50/50 p-3">
            <div className="flex items-center justify-between gap-1">
              <span className="text-[11px] font-bold text-violet-900">2. Quỹ Dự phòng CLB</span>
              <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded-md bg-violet-100 text-violet-700">
                Tích lũy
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
          <div className="rounded-xl border border-amber-200/80 bg-amber-50/50 p-3">
            <div className="flex items-center justify-between gap-1">
              <span className="text-[11px] font-bold text-amber-900">3. Quỹ Cọc &amp; Ký quỹ</span>
              <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded-md bg-amber-100 text-amber-800">
                Cọc / Dư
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
            className={`rounded-xl border p-3 ${
              isOutOfShuttle
                ? 'border-rose-300 bg-rose-50/50'
                : 'border-teal-200/80 bg-teal-50/50'
            }`}
          >
            <div className="flex items-center justify-between gap-1">
              <span className="text-[11px] font-bold text-teal-900">4. Kho Cầu CLB</span>
              {onOpenRestock ? (
                <button
                  type="button"
                  onClick={onOpenRestock}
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
              Giá trị tồn: <strong className="text-slate-800">{formatVND(fundSummary.shuttleInventoryValue ?? 0)}</strong>{' '}
              ({formatVND(fundSummary.shuttleInventoryAvgPrice ?? 0)}/cái) · Tiền kho:{' '}
              <strong className="text-slate-800">
                {formatSignedVND(fundSummary.shuttleInventoryCashNet ?? 0)}
              </strong>
            </p>
          </div>

          {/* 5. Quỹ Liên hoan / Nhậu */}
          <div className="rounded-xl border border-rose-200/80 bg-rose-50/40 p-3">
            <div className="flex items-center justify-between gap-1">
              <span className="text-[11px] font-bold text-rose-900">5. Quỹ Liên hoan / Nhậu</span>
              <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded-md bg-rose-100 text-rose-700">
                Tách riêng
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
                  onClick={onOpenDrinkingVariance}
                  className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-rose-600 hover:bg-rose-700 text-white cursor-pointer"
                >
                  + Dư/Âm nhậu
                </button>
              )}
            </div>
          </div>

          {/* 6. Trung chuyển Thủ quỹ */}
          <div className="rounded-xl border border-indigo-200/80 bg-indigo-50/50 p-3">
            <div className="flex items-center justify-between gap-1">
              <span className="text-[11px] font-bold text-indigo-900">6. Trung chuyển Nhậu</span>
              <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded-md bg-indigo-100 text-indigo-700">
                Tạm giữ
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

        {/* Summary Bar: Phải thu, Tài sản phi tiền mặt, Tài sản ròng CLB */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 rounded-xl bg-slate-50 border border-slate-200 px-3 py-2.5 text-xs">
          <div className="flex items-center justify-between sm:block">
            <span className="text-[11px] text-slate-500">Công nợ phải thu (chưa đóng)</span>
            <p className="font-bold text-amber-700 sm:mt-0.5">
              {formatVND(fundSummary.totalClubReceivables ?? 0)}
            </p>
          </div>
          <div className="flex items-center justify-between sm:block">
            <span className="text-[11px] text-slate-500">Tài sản phi tiền mặt (Kho cầu + Cọc sân)</span>
            <p className="font-bold text-teal-700 sm:mt-0.5">
              {formatVND(fundSummary.totalNonCashAssets ?? 0)}
            </p>
          </div>
          <div className="flex items-center justify-between sm:block">
            <span className="text-[11px] text-slate-500">Tài sản ròng thực của CLB</span>
            <p className="font-extrabold text-emerald-700 sm:mt-0.5">
              {formatVND(fundSummary.totalClubNetWorth ?? fundSummary.totalClubProjectedBalance)}
            </p>
          </div>
        </div>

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
              đang gửi chủ sân + Giá trị cầu tồn kho − Tiền cọc thành viên − Dư góp cầu tháng
              trước − Tiền nhậu đang giữ hộ.
            </p>
          </div>
        </details>
      </div>
    </div>
  );
}
