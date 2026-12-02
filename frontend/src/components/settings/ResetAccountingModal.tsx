import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Calendar,
  CheckCircle2,
  DatabaseZap,
  Download,
  Loader2,
  Rocket,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { useToast } from '../../contexts/ToastContext';
import { fetchExportDataset, resetAccountingData } from '../../services/api';
import { computeResetTargetIds } from '../../services/domainEngine';
import type { ClubDataset } from '../../services/providers/types';
import type { ResetAccountingMode, ResetAccountingPayload, SettingsMap } from '../../types';
import { getTodayDateStr } from '../../utils/dateFilters';
import { generateClubExcelBuffer, triggerExcelDownload } from '../../utils/excelExport';
import { resolveExcelDateRange } from '../../utils/excelExportData';
import { formatVND } from '../../utils/vietqr';

interface ResetAccountingModalProps {
  isOpen: boolean;
  onClose: () => void;
  settings: SettingsMap;
  onCompleted: () => Promise<void>;
}

type PeriodPreset = 'DAY' | 'MONTH' | 'QUARTER' | 'YEAR';

const COLLECTION_LABELS: Array<{ key: string; label: string }> = [
  { key: 'sessions', label: 'Buổi chơi (sessions)' },
  { key: 'attendance', label: 'Điểm danh (attendance)' },
  { key: 'session_items', label: 'Khoản mục ăn nhậu (session_items)' },
  { key: 'monthly_bills', label: 'Hóa đơn tháng (monthly_bills)' },
  { key: 'monthly_dues', label: 'Công nợ tháng (monthly_dues)' },
  { key: 'settlements', label: 'Lịch sử thanh toán (settlements)' },
  { key: 'fund_ledger', label: 'Sổ 5 Quỹ / Kho cầu (fund_ledger)' },
  { key: 'schedule', label: 'Lịch đánh dự kiến (schedule)' },
];

export function ResetAccountingModal({
  isOpen,
  onClose,
  settings,
  onCompleted,
}: ResetAccountingModalProps) {
  const { idToken, getFreshIdToken, handleApiError } = useAuth();
  const toast = useToast();

  const today = getTodayDateStr();
  const shuttlesPerTube = Math.max(1, Math.round(Number(settings.shuttles_per_tube || 12)));
  const defaultTubePrice =
    Number(settings.shuttle_price) > 0
      ? Math.round(Number(settings.shuttle_price) * shuttlesPerTube)
      : 310000;

  const [mode, setMode] = useState<ResetAccountingMode>('FULL_GOLIVE');

  // FULL_GOLIVE opening balance state
  const [openingDate, setOpeningDate] = useState('2027-01-01');
  const [openingOperatingCash, setOpeningOperatingCash] = useState('0');
  const [openingReserveBalance, setOpeningReserveBalance] = useState('0');
  const [openingDrinkingBalance, setOpeningDrinkingBalance] = useState('0');
  const [openingShuttleTubes, setOpeningShuttleTubes] = useState('0');
  const [openingShuttlePieces, setOpeningShuttlePieces] = useState('0');
  const [openingShuttleTubePrice, setOpeningShuttleTubePrice] = useState(String(defaultTubePrice));
  const [openingShuttleDeductCash, setOpeningShuttleDeductCash] = useState(false);

  // BY_PERIOD state
  const [periodPreset, setPeriodPreset] = useState<PeriodPreset>('MONTH');
  const [refDate, setRefDate] = useState(today);
  const [refMonth, setRefMonth] = useState(today.slice(0, 7));
  const [refYear, setRefYear] = useState(Number(today.slice(0, 4)));
  const [refQuarter, setRefQuarter] = useState<number>(
    Math.floor((Number(today.slice(5, 7)) - 1) / 3) + 1
  );

  // Shared options & safety gates
  const [includeSchedule, setIncludeSchedule] = useState(true);
  const [confirmText, setConfirmText] = useState('');
  const [dataset, setDataset] = useState<ClubDataset | null>(null);
  const [loadingPreview, setLoadingPreview] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [hasBackedUp, setHasBackedUp] = useState(false);
  const [backingUp, setBackingUp] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    setConfirmText('');
    setHasBackedUp(false);
    setSubmitError(null);
    setPreviewError(null);
    setOpeningShuttleTubePrice(String(defaultTubePrice));
    setLoadingPreview(true);

    let cancelled = false;
    fetchExportDataset()
      .then((ds) => {
        if (!cancelled) setDataset(ds);
      })
      .catch((err) => {
        if (!cancelled) setPreviewError(handleApiError(err));
      })
      .finally(() => {
        if (!cancelled) setLoadingPreview(false);
      });

    return () => {
      cancelled = true;
    };
  }, [isOpen, defaultTubePrice, handleApiError]);

  const handleModeChange = (nextMode: ResetAccountingMode) => {
    setMode(nextMode);
    setIncludeSchedule(nextMode === 'FULL_GOLIVE');
    setSubmitError(null);
  };

  const resolvedPeriod = useMemo(() => {
    if (periodPreset === 'DAY') {
      return resolveExcelDateRange({ mode: 'DAY', refDate });
    }
    if (periodPreset === 'MONTH') {
      return resolveExcelDateRange({ mode: 'MONTH', month: refMonth });
    }
    if (periodPreset === 'QUARTER') {
      return resolveExcelDateRange({ mode: 'QUARTER', year: refYear, quarter: refQuarter });
    }
    return resolveExcelDateRange({ mode: 'YEAR', year: refYear });
  }, [periodPreset, refDate, refMonth, refYear, refQuarter]);

  const targetPreview = useMemo(() => {
    if (!dataset) return null;
    try {
      return computeResetTargetIds(dataset, {
        mode,
        startDate: resolvedPeriod.startDate,
        endDate: resolvedPeriod.endDate,
        includeSchedule,
      });
    } catch {
      return null;
    }
  }, [dataset, mode, resolvedPeriod.startDate, resolvedPeriod.endDate, includeSchedule]);

  const totalToDelete = useMemo(() => {
    if (!targetPreview) return 0;
    return Object.values(targetPreview.counts).reduce((sum, n) => sum + n, 0);
  }, [targetPreview]);

  const totalOpeningShuttlePieces = useMemo(() => {
    const tubes = Math.max(0, Math.round(Number(openingShuttleTubes) || 0));
    const pieces = Math.max(0, Math.round(Number(openingShuttlePieces) || 0));
    return tubes * shuttlesPerTube + pieces;
  }, [openingShuttleTubes, openingShuttlePieces, shuttlesPerTube]);

  const estimatedShuttleValue = useMemo(() => {
    const tubePrice = Math.max(0, Math.round(Number(openingShuttleTubePrice) || 0));
    return Math.round((totalOpeningShuttlePieces / shuttlesPerTube) * tubePrice);
  }, [totalOpeningShuttlePieces, openingShuttleTubePrice, shuttlesPerTube]);

  const downloadSafetyBackup = async (): Promise<boolean> => {
    setBackingUp(true);
    setSubmitError(null);
    try {
      const ds = dataset || (await fetchExportDataset());
      if (!dataset) setDataset(ds);
      const allRange = resolveExcelDateRange({ mode: 'ALL' });
      const { buffer } = await generateClubExcelBuffer(ds, allRange, {
        isEditor: true,
        includePerMemberSheets: true,
      });
      const ymdSlug = today.replace(/-/g, '');
      const backupName = `Backup_Truoc_Reset_${ymdSlug}.xlsx`;
      triggerExcelDownload(buffer, backupName);
      setHasBackedUp(true);
      toast.success(`Đã tải file sao lưu an toàn: ${backupName}`);
      return true;
    } catch (err) {
      setSubmitError(`Không thể xuất file Backup trước khi reset: ${handleApiError(err)}`);
      return false;
    } finally {
      setBackingUp(false);
    }
  };

  const handleSubmit = async () => {
    if (confirmText.trim() !== 'RESET' || submitting) return;
    setSubmitError(null);

    if (mode === 'FULL_GOLIVE' && !/^\d{4}-\d{2}-\d{2}$/.test(openingDate)) {
      setSubmitError('Ngày mở sổ đầu kỳ phải đúng định dạng YYYY-MM-DD.');
      return;
    }

    // Lớp an toàn 1: Luôn tải file Excel backup nếu người dùng chưa tải trong phiên mở modal này
    if (!hasBackedUp) {
      const ok = await downloadSafetyBackup();
      if (!ok) return;
    }

    const token = (await getFreshIdToken()) || idToken;
    if (!token) {
      setSubmitError('Phiên đăng nhập đã hết hạn, vui lòng đăng nhập lại bằng tài khoản ADMIN.');
      return;
    }

    const payload: ResetAccountingPayload =
      mode === 'FULL_GOLIVE'
        ? {
            mode: 'FULL_GOLIVE',
            includeSchedule,
            openingDate,
            openingOperatingCash: Math.round(Number(openingOperatingCash) || 0),
            openingReserveBalance: Math.round(Number(openingReserveBalance) || 0),
            openingDrinkingBalance: Math.round(Number(openingDrinkingBalance) || 0),
            openingShuttleTubes: Math.max(0, Math.round(Number(openingShuttleTubes) || 0)),
            openingShuttlePieces: Math.max(0, Math.round(Number(openingShuttlePieces) || 0)),
            openingShuttleTubePrice: Math.max(0, Math.round(Number(openingShuttleTubePrice) || 0)),
            openingShuttleDeductCash,
          }
        : {
            mode: 'BY_PERIOD',
            startDate: resolvedPeriod.startDate,
            endDate: resolvedPeriod.endDate,
            includeSchedule,
          };

    setSubmitting(true);
    try {
      const res = await resetAccountingData(token, payload);
      const deletedTotal = Object.values(res.deletedCounts || {}).reduce((s, n) => s + n, 0);
      toast.success(
        mode === 'FULL_GOLIVE'
          ? `Đã Reset & Chốt sổ Go-Live (${res.openingMonth}): xóa ${deletedTotal} bản ghi cũ, tạo ${res.createdOpeningEntries} bút toán đầu kỳ.`
          : `Đã Reset dữ liệu kỳ (${resolvedPeriod.label}): xóa ${deletedTotal} bản ghi.`
      );
      await onCompleted();
      onClose();
    } catch (err) {
      setSubmitError(handleApiError(err));
    } finally {
      setSubmitting(false);
    }
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-3 sm:p-4 backdrop-blur-sm">
      <div className="w-full max-w-3xl max-h-[92vh] flex flex-col rounded-2xl border border-rose-200 bg-white shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="flex items-start justify-between gap-3 border-b border-rose-100 bg-gradient-to-r from-rose-600 to-rose-700 px-5 py-4 text-white">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-white/15">
              <DatabaseZap className="h-5 w-5" />
            </div>
            <div>
              <h3 className="text-base sm:text-lg font-bold">
                Reset dữ liệu kế toán & Chốt sổ Go-Live (ADMIN)
              </h3>
              <p className="text-xs text-rose-100">
                Dọn dữ liệu demo / sai lệch theo kỳ hoặc mở sổ sạch đầu kỳ chính thức 2027
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={submitting}
            className="rounded-lg p-1.5 text-rose-100 hover:bg-white/15 hover:text-white transition-colors"
            aria-label="Đóng"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Scrollable Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {/* Preserved data badge */}
          <div className="flex items-start gap-2.5 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs text-emerald-900">
            <ShieldCheck className="h-4 w-4 shrink-0 text-emerald-600 mt-0.5" />
            <div>
              <span className="font-bold">Dữ liệu được bảo toàn 100%:</span> Thành viên, SĐT/TK ngân
              hàng, Cặp đôi ghép thanh toán, Cài đặt CLB, danh sách Editor, Whitelist email & Mã
              mời CLB sẽ <strong>không bị xóa</strong>.
            </div>
          </div>

          {/* Mode Tabs */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <button
              type="button"
              onClick={() => handleModeChange('FULL_GOLIVE')}
              className={`flex items-start gap-2.5 rounded-xl border p-3 text-left transition-all ${
                mode === 'FULL_GOLIVE'
                  ? 'border-rose-500 bg-rose-50/70 ring-2 ring-rose-500/20'
                  : 'border-slate-200 bg-white hover:bg-slate-50'
              }`}
            >
              <Rocket
                className={`h-5 w-5 shrink-0 mt-0.5 ${
                  mode === 'FULL_GOLIVE' ? 'text-rose-600' : 'text-slate-400'
                }`}
              />
              <div>
                <div className="text-sm font-bold text-slate-900">
                  1. Chốt sổ & Go-Live đầu kỳ mới
                </div>
                <div className="text-xs text-slate-500 mt-0.5">
                  Xóa toàn bộ sổ demo cũ, nhập số dư tiền & kho cầu đầu kỳ (VD: 01/01/2027)
                </div>
              </div>
            </button>

            <button
              type="button"
              onClick={() => handleModeChange('BY_PERIOD')}
              className={`flex items-start gap-2.5 rounded-xl border p-3 text-left transition-all ${
                mode === 'BY_PERIOD'
                  ? 'border-rose-500 bg-rose-50/70 ring-2 ring-rose-500/20'
                  : 'border-slate-200 bg-white hover:bg-slate-50'
              }`}
            >
              <Calendar
                className={`h-5 w-5 shrink-0 mt-0.5 ${
                  mode === 'BY_PERIOD' ? 'text-rose-600' : 'text-slate-400'
                }`}
              />
              <div>
                <div className="text-sm font-bold text-slate-900">2. Reset dữ liệu theo kỳ</div>
                <div className="text-xs text-slate-500 mt-0.5">
                  Chỉ xóa phát sinh trong 1 Ngày / Tháng / Quý / Năm được chọn
                </div>
              </div>
            </button>
          </div>

          {/* Mode 1: FULL_GOLIVE */}
          {mode === 'FULL_GOLIVE' ? (
            <div className="space-y-4 rounded-xl border border-slate-200 bg-slate-50/60 p-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Ngày mở sổ Go-Live (YYYY-MM-DD)
                  </label>
                  <input
                    type="date"
                    value={openingDate}
                    onChange={(e) => setOpeningDate(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm focus:border-rose-500 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    1. Quỹ Sân tháng đầu kỳ (carry_in, VNĐ)
                  </label>
                  <input
                    type="number"
                    step="1000"
                    value={openingOperatingCash}
                    onChange={(e) => setOpeningOperatingCash(e.target.value)}
                    placeholder="0"
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-mono focus:border-rose-500 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    2. Quỹ Dự phòng CLB đầu kỳ (VNĐ)
                  </label>
                  <input
                    type="number"
                    step="1000"
                    value={openingReserveBalance}
                    onChange={(e) => setOpeningReserveBalance(e.target.value)}
                    placeholder="0"
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-mono focus:border-rose-500 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    3. Quỹ Liên hoan / Nhậu đầu kỳ (VNĐ)
                  </label>
                  <input
                    type="number"
                    step="1000"
                    value={openingDrinkingBalance}
                    onChange={(e) => setOpeningDrinkingBalance(e.target.value)}
                    placeholder="0"
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-mono focus:border-rose-500 focus:outline-none"
                  />
                </div>
              </div>

              {/* Opening Shuttle Stock */}
              <div className="rounded-xl border border-emerald-200 bg-white p-3.5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-bold text-emerald-900">
                    4. Tồn Kho cầu đầu kỳ (Quy chuẩn {shuttlesPerTube} cái/ống)
                  </span>
                  <span className="text-xs font-mono font-semibold text-emerald-700">
                    Tổng: {totalOpeningShuttlePieces} cái · Giá trị tồn:{' '}
                    {formatVND(estimatedShuttleValue)}
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 mb-1">
                      Số ống nguyên
                    </label>
                    <input
                      type="number"
                      min={0}
                      value={openingShuttleTubes}
                      onChange={(e) => setOpeningShuttleTubes(e.target.value)}
                      className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-sm font-mono focus:border-emerald-500 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 mb-1">
                      Số cái lẻ thêm
                    </label>
                    <input
                      type="number"
                      min={0}
                      value={openingShuttlePieces}
                      onChange={(e) => setOpeningShuttlePieces(e.target.value)}
                      className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-sm font-mono focus:border-emerald-500 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 mb-1">
                      Đơn giá / ống (VNĐ)
                    </label>
                    <input
                      type="number"
                      min={0}
                      step="1000"
                      value={openingShuttleTubePrice}
                      onChange={(e) => setOpeningShuttleTubePrice(e.target.value)}
                      className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-sm font-mono focus:border-emerald-500 focus:outline-none"
                    />
                  </div>
                </div>

                <label className="flex items-start gap-2 text-xs text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={openingShuttleDeductCash}
                    onChange={(e) => setOpeningShuttleDeductCash(e.target.checked)}
                    className="mt-0.5 rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
                  />
                  <span>
                    Trừ tiền mua số cầu này vào tiền mặt năm mới (tắt mặc định vì thường đây là
                    cầu tồn chuyển sang từ năm cũ đã trả tiền rồi)
                  </span>
                </label>
              </div>

              <label className="flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={includeSchedule}
                  onChange={(e) => setIncludeSchedule(e.target.checked)}
                  className="rounded border-slate-300 text-rose-600 focus:ring-rose-500"
                />
                <span>Xóa cả Lịch đánh dự kiến cũ (schedule)</span>
              </label>
            </div>
          ) : (
            /* Mode 2: BY_PERIOD */
            <div className="space-y-3 rounded-xl border border-slate-200 bg-slate-50/60 p-4">
              <div className="flex flex-wrap gap-1.5">
                {(
                  [
                    { id: 'DAY', label: 'Theo Ngày' },
                    { id: 'MONTH', label: 'Theo Tháng' },
                    { id: 'QUARTER', label: 'Theo Quý' },
                    { id: 'YEAR', label: 'Theo Năm' },
                  ] as const
                ).map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => setPeriodPreset(p.id)}
                    className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
                      periodPreset === p.id
                        ? 'bg-slate-900 text-white'
                        : 'bg-white border border-slate-200 text-slate-600 hover:bg-slate-100'
                    }`}
                  >
                    {p.label}
                  </button>
                ))}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {periodPreset === 'DAY' && (
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Chọn Ngày cần xóa
                    </label>
                    <input
                      type="date"
                      value={refDate}
                      onChange={(e) => setRefDate(e.target.value)}
                      className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                    />
                  </div>
                )}

                {periodPreset === 'MONTH' && (
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Chọn Tháng cần xóa
                    </label>
                    <input
                      type="month"
                      value={refMonth}
                      onChange={(e) => setRefMonth(e.target.value)}
                      className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                    />
                  </div>
                )}

                {periodPreset === 'QUARTER' && (
                  <>
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">Quý</label>
                      <select
                        value={refQuarter}
                        onChange={(e) => setRefQuarter(Number(e.target.value))}
                        className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                      >
                        <option value={1}>Quý 1 (T1–T3)</option>
                        <option value={2}>Quý 2 (T4–T6)</option>
                        <option value={3}>Quý 3 (T7–T9)</option>
                        <option value={4}>Quý 4 (T10–T12)</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">Năm</label>
                      <input
                        type="number"
                        min={2024}
                        max={2035}
                        value={refYear}
                        onChange={(e) => setRefYear(Number(e.target.value) || 2026)}
                        className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                      />
                    </div>
                  </>
                )}

                {periodPreset === 'YEAR' && (
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Chọn Năm cần xóa
                    </label>
                    <input
                      type="number"
                      min={2024}
                      max={2035}
                      value={refYear}
                      onChange={(e) => setRefYear(Number(e.target.value) || 2026)}
                      className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                    />
                  </div>
                )}
              </div>

              <div className="rounded-lg bg-white border border-slate-200 px-3 py-2 text-xs text-slate-700">
                Khoảng xóa đang chọn: <strong className="text-rose-700">{resolvedPeriod.label}</strong>{' '}
                <span className="font-mono text-slate-500">
                  ({resolvedPeriod.startDate} → {resolvedPeriod.endDate})
                </span>
              </div>

              <div className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 p-2.5 text-xs text-amber-900">
                <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600 mt-0.5" />
                <div>
                  <strong>Lưu ý kế toán chuyển kỳ:</strong> Xóa 1 <em>Ngày</em> sẽ giữ nguyên Hóa
                  đơn & Công nợ tháng. Xóa cả <em>Tháng / Quý / Năm</em> sẽ xóa luôn Hóa đơn & Công
                  nợ của các tháng nằm trọn trong kỳ, nên có thể làm lệch số dư chuyển kỳ (carry_in)
                  của tháng kế tiếp nếu không chỉnh tay lại.
                </div>
              </div>

              <label className="flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={includeSchedule}
                  onChange={(e) => setIncludeSchedule(e.target.checked)}
                  className="rounded border-slate-300 text-rose-600 focus:ring-rose-500"
                />
                <span>Xóa cả Lịch đánh dự kiến trong kỳ này</span>
              </label>
            </div>
          )}

          {/* Delete Preview Counts */}
          <div className="rounded-xl border border-slate-200 bg-white p-3.5">
            <div className="flex items-center justify-between gap-2 mb-2.5">
              <span className="text-xs font-bold uppercase tracking-wide text-slate-600">
                Dự kiến dữ liệu sẽ xóa vĩnh viễn
              </span>
              {loadingPreview ? (
                <span className="inline-flex items-center gap-1 text-xs text-slate-500">
                  <Loader2 className="h-3.5 w-3.5 animate-spin" /> Đang kiểm đếm...
                </span>
              ) : (
                <span className="rounded-full bg-rose-100 px-2.5 py-0.5 text-xs font-bold text-rose-700">
                  Tổng: {totalToDelete} bản ghi
                </span>
              )}
            </div>

            {previewError ? (
              <p className="text-xs text-rose-600">{previewError}</p>
            ) : targetPreview ? (
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                {COLLECTION_LABELS.map((item) => {
                  const count = targetPreview.counts[item.key] || 0;
                  return (
                    <div
                      key={item.key}
                      className={`rounded-lg border px-2.5 py-1.5 ${
                        count > 0
                          ? 'border-rose-200 bg-rose-50/50 text-rose-900'
                          : 'border-slate-100 bg-slate-50 text-slate-400'
                      }`}
                    >
                      <div className="text-[11px] truncate" title={item.label}>
                        {item.label}
                      </div>
                      <div className="text-sm font-mono font-bold">{count}</div>
                    </div>
                  );
                })}
              </div>
            ) : null}
          </div>

          {/* 2-Layer Safety Gate */}
          <div className="rounded-xl border border-rose-200 bg-rose-50/60 p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-xs text-slate-700">
                <span className="font-bold text-rose-800">Lớp bảo vệ 1 (Bắt buộc):</span> Tải file
                Excel sao lưu toàn bộ trước khi xóa (nếu chưa bấm, hệ thống sẽ tự tải trước khi xóa).
              </div>
              <button
                type="button"
                onClick={downloadSafetyBackup}
                disabled={backingUp || submitting}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
                  hasBackedUp
                    ? 'bg-emerald-600 text-white hover:bg-emerald-700'
                    : 'bg-white border border-slate-300 text-slate-800 hover:bg-slate-100'
                }`}
              >
                {backingUp ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : hasBackedUp ? (
                  <CheckCircle2 className="h-3.5 w-3.5" />
                ) : (
                  <Download className="h-3.5 w-3.5" />
                )}
                {hasBackedUp ? 'Đã tải Backup an toàn' : 'Tải Excel Backup ngay'}
              </button>
            </div>

            <div>
              <label className="block text-xs font-bold text-rose-900 mb-1">
                Lớp bảo vệ 2: Nhập chính xác chữ <span className="font-mono underline">RESET</span>{' '}
                để mở khóa nút thực thi
              </label>
              <input
                type="text"
                value={confirmText}
                onChange={(e) => setConfirmText(e.target.value)}
                placeholder="Gõ RESET"
                className="w-full sm:w-64 rounded-lg border border-rose-300 bg-white px-3 py-2 text-sm font-mono font-bold uppercase tracking-wider text-rose-700 focus:border-rose-500 focus:outline-none"
              />
            </div>
          </div>

          {submitError && (
            <div className="rounded-xl border border-rose-300 bg-rose-50 px-3.5 py-2.5 text-xs font-medium text-rose-800">
              {submitError}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-end gap-2.5 border-t border-slate-200 bg-slate-50 px-5 py-3.5">
          <button
            type="button"
            onClick={onClose}
            disabled={submitting}
            className="rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-100"
          >
            Hủy bỏ
          </button>
          <button
            type="button"
            onClick={handleSubmit}
            disabled={confirmText.trim() !== 'RESET' || submitting || backingUp}
            className="inline-flex items-center gap-2 rounded-xl bg-rose-600 px-4 py-2 text-sm font-bold text-white shadow-sm hover:bg-rose-700 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {submitting ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Trash2 className="h-4 w-4" />
            )}
            {mode === 'FULL_GOLIVE' ? 'Xác nhận Reset & Go-Live' : 'Xác nhận Reset dữ liệu kỳ'}
          </button>
        </div>
      </div>
    </div>
  );
}
