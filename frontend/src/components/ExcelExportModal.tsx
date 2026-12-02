import { useMemo, useState } from 'react';
import {
  AlertCircle,
  Calendar,
  Download,
  FileSpreadsheet,
  Loader2,
  User,
  Users,
  X,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useToast } from '../contexts/ToastContext';
import { fetchExportDataset } from '../services/api';
import type { Member } from '../types';
import { getTodayDateStr } from '../utils/dateFilters';
import {
  resolveExcelDateRange,
  type ExcelExportScope,
  type ExcelPeriodMode,
} from '../utils/excelExportData';

export interface ExcelExportModalProps {
  members: Member[];
  defaultScope?: ExcelExportScope;
  defaultPeriodMode?: ExcelPeriodMode;
  defaultRefDate?: string;
  defaultMonth?: string;
  defaultMemberId?: string;
  onClose: () => void;
}

const PERIOD_OPTIONS: Array<{ id: ExcelPeriodMode; label: string }> = [
  { id: 'DAY', label: 'Ngày' },
  { id: 'RANGE', label: 'Khoảng ngày' },
  { id: 'WEEK', label: 'Tuần' },
  { id: 'MONTH', label: 'Tháng' },
  { id: 'QUARTER', label: 'Quý' },
  { id: 'YEAR', label: 'Năm' },
  { id: 'ALL', label: 'Toàn bộ' },
];

export function ExcelExportModal({
  members,
  defaultScope,
  defaultPeriodMode = 'MONTH',
  defaultRefDate,
  defaultMonth,
  defaultMemberId,
  onClose,
}: ExcelExportModalProps) {
  const { isEditor, editor, myMemberId } = useAuth();
  const toast = useToast();
  const todayStr = getTodayDateStr();

  const lockedSelfMemberId = !isEditor ? String(editor?.linkedMemberId || '').trim() : '';
  const effectiveSelfId = lockedSelfMemberId || myMemberId || '';

  const [scope, setScope] = useState<ExcelExportScope>(() => {
    if (!isEditor) return 'PERSONAL';
    return defaultScope || 'CLUB';
  });
  const [includePerMemberSheets, setIncludePerMemberSheets] = useState<boolean>(false);

  const sortedMembers = useMemo(
    () =>
      [...members]
        .filter((m) => m.is_active)
        .sort((a, b) => {
          if (a.type !== b.type) return a.type === 'MAIN' ? -1 : 1;
          return a.name.localeCompare(b.name, 'vi');
        }),
    [members]
  );

  const [selectedMemberId, setSelectedMemberId] = useState<string>(() => {
    if (!isEditor) return effectiveSelfId;
    return defaultMemberId || effectiveSelfId || sortedMembers[0]?.member_id || '';
  });

  const [periodMode, setPeriodMode] = useState<ExcelPeriodMode>(defaultPeriodMode);
  const [refDate, setRefDate] = useState<string>(() => defaultRefDate || todayStr);
  const [startDate, setStartDate] = useState<string>(
    () => `${(defaultMonth || todayStr.slice(0, 7))}-01`
  );
  const [endDate, setEndDate] = useState<string>(() => defaultRefDate || todayStr);
  const [month, setMonth] = useState<string>(() => defaultMonth || todayStr.slice(0, 7));
  const [quarter, setQuarter] = useState<number>(
    () => Math.floor((Number(todayStr.slice(5, 7)) - 1) / 3) + 1
  );
  const [year, setYear] = useState<number>(() => Number(todayStr.slice(0, 4)));
  const [busy, setBusy] = useState(false);

  const resolvedRange = useMemo(
    () =>
      resolveExcelDateRange({
        mode: periodMode,
        refDate,
        startDate,
        endDate,
        month,
        quarter,
        year,
      }),
    [periodMode, refDate, startDate, endDate, month, quarter, year]
  );

  const effectivePersonalId = isEditor ? selectedMemberId : lockedSelfMemberId || myMemberId || '';
  const targetPersonalMember = members.find((m) => m.member_id === effectivePersonalId);

  const memberNeedsAdminEmailLink = !isEditor && !lockedSelfMemberId;
  const canExportPersonal = isEditor
    ? Boolean(effectivePersonalId)
    : Boolean(lockedSelfMemberId);

  const handleDownload = async () => {
    if (busy) return;
    if (scope === 'PERSONAL' && !canExportPersonal) {
      toast.error(
        !isEditor
          ? 'Tài khoản của bạn chưa được gắn tên thành viên nên chưa thể xuất sao kê cá nhân.'
          : 'Vui lòng chọn thành viên cần xuất.'
      );
      return;
    }

    setBusy(true);
    try {
      const [dataset, excelMod] = await Promise.all([
        fetchExportDataset(),
        import('../utils/excelExport'),
      ]);

      const { buffer, filename } =
        scope === 'CLUB' && isEditor
          ? await excelMod.generateClubExcelBuffer(dataset, resolvedRange, {
              isEditor,
              includePerMemberSheets,
            })
          : await excelMod.generatePersonalExcelBuffer(
              dataset,
              effectivePersonalId,
              resolvedRange,
              { isEditor }
            );

      excelMod.triggerExcelDownload(buffer, filename);
      toast.success(`Đã xuất file Excel: ${filename}`);
      onClose();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Không thể xuất file Excel.';
      toast.error(msg);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Xuất báo cáo Excel"
      className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full sm:max-w-lg bg-white rounded-t-3xl sm:rounded-2xl shadow-2xl p-5 pb-[calc(1.25rem+env(safe-area-inset-bottom))] space-y-4 max-h-[90vh] overflow-y-auto"
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-emerald-50 text-emerald-700 flex items-center justify-center shrink-0">
              <FileSpreadsheet className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-base font-bold text-slate-900">Xuất báo cáo Excel (.xlsx)</h3>
              <p className="text-[11px] text-slate-500">
                Đầy đủ công thức Excel thật (`=SUM`, `=SUMIFS`, tồn kho lũy kế)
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

        {/* 1. PHẠM VI XUẤT */}
        {isEditor ? (
          <div className="space-y-2.5">
            <p className="text-xs font-bold text-slate-800">1. Chọn phạm vi dữ liệu xuất</p>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setScope('CLUB')}
                className={`p-3 rounded-xl border text-left transition cursor-pointer ${
                  scope === 'CLUB'
                    ? 'bg-emerald-700 text-white border-emerald-700 shadow-xs'
                    : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                }`}
              >
                <div className="flex items-center gap-1.5 font-bold text-xs">
                  <Users className="w-4 h-4 shrink-0" />
                  <span>Tổng hợp CLB (8 Sheet)</span>
                </div>
                <p
                  className={`text-[10px] mt-1 leading-snug ${
                    scope === 'CLUB' ? 'text-emerald-100' : 'text-slate-500'
                  }`}
                >
                  5 Quỹ, Thu/Chi từng người, Điểm danh, Kho cầu...
                </p>
              </button>

              <button
                type="button"
                onClick={() => setScope('PERSONAL')}
                className={`p-3 rounded-xl border text-left transition cursor-pointer ${
                  scope === 'PERSONAL'
                    ? 'bg-sky-700 text-white border-sky-700 shadow-xs'
                    : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                }`}
              >
                <div className="flex items-center gap-1.5 font-bold text-xs">
                  <User className="w-4 h-4 shrink-0" />
                  <span>Sao kê 1 thành viên</span>
                </div>
                <p
                  className={`text-[10px] mt-1 leading-snug ${
                    scope === 'PERSONAL' ? 'text-sky-100' : 'text-slate-500'
                  }`}
                >
                  File riêng 3 sheet Thu/Chi/Nợ của 1 người (gửi Zalo).
                </p>
              </button>
            </div>

            {scope === 'CLUB' ? (
              <label className="flex items-start gap-2.5 rounded-xl bg-slate-50 border border-slate-200 p-3 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={includePerMemberSheets}
                  onChange={(e) => setIncludePerMemberSheets(e.target.checked)}
                  className="mt-0.5 w-4 h-4 accent-emerald-700 shrink-0"
                />
                <div className="text-xs">
                  <p className="font-bold text-slate-800">
                    Tách thêm mỗi thành viên thành 1 sheet riêng
                  </p>
                  <p className="text-[11px] text-slate-500 mt-0.5">
                    Ngoài bảng tổng hợp <code>Theo_Tung_Nguoi</code>, tạo thêm tab riêng cho từng người ngay trong file Excel này.
                  </p>
                </div>
              </label>
            ) : (
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                  Chọn thành viên cần xuất sao kê
                </label>
                <select
                  value={selectedMemberId}
                  onChange={(e) => setSelectedMemberId(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-bold text-slate-900"
                >
                  {sortedMembers.map((m) => (
                    <option key={m.member_id} value={m.member_id}>
                      {m.name} ({m.type === 'MAIN' ? 'Cố định' : 'Vãng lai'})
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>
        ) : (
          /* MEMBER THƯỜNG: CHỈ XUẤT SAO KÊ CÁ NHÂN CỦA CHÍNH MÌNH */
          <div className="rounded-2xl bg-sky-50 border border-sky-200 p-3.5 space-y-2">
            <div className="flex items-center gap-2 text-xs font-bold text-sky-900">
              <User className="w-4 h-4 text-sky-700 shrink-0" />
              <span>Sao kê cá nhân của bạn</span>
            </div>
            {memberNeedsAdminEmailLink ? (
              <div className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-xl p-2.5 flex items-start gap-2">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600" />
                <div className="space-y-1">
                  <p>
                    Email <strong>{editor?.email}</strong> chưa được Admin gán vào hồ sơ thành viên CLB nên hệ thống tạm khóa xuất Excel để bảo mật dữ liệu người khác.
                  </p>
                  <p className="text-[11px] text-amber-700">
                    Hãy liên hệ Thủ quỹ / Admin để gán Gmail của bạn trong Cài đặt → Thành viên, hoặc chọn tên của bạn ở hộp thoại liên kết tài khoản.
                  </p>
                </div>
              </div>
            ) : (
              <p className="text-xs text-sky-800">
                Xuất chi tiết Thu / Chi / Cầu tháng / Góp cầu của riêng{' '}
                <strong>{targetPersonalMember?.name || editor?.name}</strong> (được bảo vệ theo tài khoản Google đang đăng nhập).
              </p>
            )}
          </div>
        )}

        {/* 2. KHOẢNG THỜI GIAN */}
        <div className="space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
              <Calendar className="w-3.5 h-3.5 text-emerald-700" />
              <span>2. Khoảng thời gian xuất</span>
            </p>
            <span className="text-[11px] font-bold text-emerald-800 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-full">
              {resolvedRange.label}
            </span>
          </div>

          <div className="grid grid-cols-4 sm:grid-cols-7 gap-1">
            {PERIOD_OPTIONS.map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setPeriodMode(opt.id)}
                className={`py-1.5 px-1.5 rounded-lg text-[11px] font-bold border transition cursor-pointer ${
                  periodMode === opt.id
                    ? 'bg-slate-900 text-white border-slate-900'
                    : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          {(periodMode === 'DAY' || periodMode === 'WEEK') && (
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                {periodMode === 'DAY' ? 'Chọn ngày' : 'Chọn 1 ngày thuộc tuần'}
              </label>
              <input
                type="date"
                value={refDate}
                onChange={(e) => setRefDate(e.target.value)}
                className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs font-semibold"
              />
            </div>
          )}

          {periodMode === 'RANGE' && (
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                  Từ ngày
                </label>
                <input
                  type="date"
                  value={startDate}
                  onChange={(e) => setStartDate(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs font-semibold"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                  Đến ngày
                </label>
                <input
                  type="date"
                  value={endDate}
                  onChange={(e) => setEndDate(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs font-semibold"
                />
              </div>
            </div>
          )}

          {periodMode === 'MONTH' && (
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                Chọn tháng
              </label>
              <input
                type="month"
                value={month}
                onChange={(e) => setMonth(e.target.value)}
                className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs font-semibold"
              />
            </div>
          )}

          {periodMode === 'QUARTER' && (
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">Quý</label>
                <select
                  value={quarter}
                  onChange={(e) => setQuarter(Number(e.target.value))}
                  className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-bold"
                >
                  <option value={1}>Quý 1 (T1–T3)</option>
                  <option value={2}>Quý 2 (T4–T6)</option>
                  <option value={3}>Quý 3 (T7–T9)</option>
                  <option value={4}>Quý 4 (T10–T12)</option>
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">Năm</label>
                <input
                  type="number"
                  min={2020}
                  max={2100}
                  value={year}
                  onChange={(e) => setYear(Number(e.target.value) || Number(todayStr.slice(0, 4)))}
                  className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs font-bold"
                />
              </div>
            </div>
          )}

          {periodMode === 'YEAR' && (
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 mb-1">Chọn năm</label>
              <input
                type="number"
                min={2020}
                max={2100}
                value={year}
                onChange={(e) => setYear(Number(e.target.value) || Number(todayStr.slice(0, 4)))}
                className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs font-bold"
              />
            </div>
          )}
        </div>

        {/* Nút Tải Excel */}
        <button
          type="button"
          onClick={() => void handleDownload()}
          disabled={busy || (scope === 'PERSONAL' && !canExportPersonal)}
          className="w-full py-3 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-bold flex items-center justify-center gap-2 shadow-sm transition cursor-pointer disabled:opacity-50"
        >
          {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Download className="w-4 h-4" />}
          <span>{busy ? 'Đang tạo file Excel...' : 'Tải file Excel (.xlsx)'}</span>
        </button>
      </div>
    </div>
  );
}
