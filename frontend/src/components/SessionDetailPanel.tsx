import { ExternalLink, QrCode, Receipt, RotateCcw } from 'lucide-react';
import type {
  Attendance,
  BadmintonCostDetail,
  Member,
  Session,
  SessionDetailData,
  SettingsMap,
} from '../types';
import { formatShuttleStock } from '../utils/badmintonCost';
import { formatDateVN } from '../utils/dateFilters';
import { buildTransferContent, buildVietQrUrl, formatVND } from '../utils/vietqr';
import type { VietQRModalData } from './VietQRModal';

export interface SessionDetailPanelProps {
  session: Session;
  detail: SessionDetailData | undefined;
  loading: boolean;
  membersMap: Map<string, Member>;
  myMemberId: string | null;
  isEditor: boolean;
  treasurer?: Member;
  settings?: SettingsMap;
  busyKey?: string | null;
  onOpenQr?: (data: VietQRModalData) => void;
  onMarkBadmintonPaid?: (att: Attendance, creditorId: string) => void;
  onMarkDrinkingPaid?: (att: Attendance, receiverId: string) => void;
  onUndoAttendancePaid?: (att: Attendance, session: Session) => void;
}

/** Hiển thị chi tiết chi phí, món ăn, hóa đơn và danh sách người tham gia của một buổi. */
export function SessionDetailPanel({
  session,
  detail,
  loading,
  membersMap,
  myMemberId,
  isEditor,
  treasurer,
  settings,
  busyKey,
  onOpenQr,
  onMarkBadmintonPaid,
  onMarkDrinkingPaid,
  onUndoAttendancePaid,
}: SessionDetailPanelProps) {
  const isBadminton = session.type === 'BADMINTON';

  let parsedCost: BadmintonCostDetail | null = null;
  if (isBadminton && session.cost_detail) {
    try {
      parsedCost = JSON.parse(session.cost_detail) as BadmintonCostDetail;
    } catch {
      parsedCost = null;
    }
  }

  const showPerPerson =
    (!isBadminton && session.per_person_amount > 0) ||
    (isBadminton && session.billing_mode === 'AD_HOC' && session.per_person_amount > 0);

  const openAttendeeQr = (att: Attendance) => {
    if (!onOpenQr) return;
    const creditorId = att.creditor_id || session.payer_id || treasurer?.member_id || '';
    const creditor = membersMap.get(creditorId) || treasurer;
    if (!creditor || !creditor.account_no) return;

    const memberName = att.member_name || membersMap.get(att.member_id)?.name || att.member_id;
    const amt = Math.abs(att.net_amount || att.fee_amount);
    const prefix = settings?.transfer_prefix || 'CLN';
    const content = buildTransferContent(prefix, memberName, `${creditor.name} ${session.title}`);
    const url = buildVietQrUrl({
      bankBin: creditor.bank_bin,
      accountNo: creditor.account_no,
      accountName: creditor.account_name || creditor.name,
      amount: amt,
      addInfo: content,
      template: settings?.vietqr_template || 'compact2',
    });

    onOpenQr({
      title: `${memberName} → ${creditor.name}`,
      subtitle: `${session.title} (${formatDateVN(session.date)})`,
      amount: amt,
      transferContent: content,
      bankName: creditor.bank_name,
      bankBin: creditor.bank_bin,
      accountNo: creditor.account_no,
      accountName: creditor.account_name || creditor.name,
      vietQrUrl: url,
    });
  };

  return (
    <div className="bg-slate-50 border-t border-slate-100 px-3 py-3 space-y-2.5 text-xs">
      {/* Tóm tắt nhanh: đơn giá/người, địa điểm, ảnh hóa đơn, ghi chú */}
      {(showPerPerson || session.venue_type || session.receipt_url || session.receipt_summary || session.note) && (
        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <div className="flex items-center gap-1.5 flex-wrap">
              {showPerPerson && (
                <span
                  className={`text-[11px] font-bold px-2 py-0.5 rounded-md ${
                    isBadminton ? 'bg-sky-100 text-sky-800' : 'bg-orange-100 text-orange-800'
                  }`}
                >
                  {formatVND(session.per_person_amount)}/người
                </span>
              )}
              {!isBadminton && session.venue_type && (
                <span className="text-[11px] font-semibold px-2 py-0.5 rounded-md bg-white border border-slate-200 text-slate-600">
                  {session.venue_type === 'HOME' ? 'Nhậu ở nhà' : 'Nhậu quán'}
                </span>
              )}
            </div>

            {session.receipt_url && (
              <a
                href={session.receipt_url}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-blue-50 hover:bg-blue-100 text-blue-700 text-[11px] font-semibold transition"
              >
                <Receipt className="w-3.5 h-3.5" />
                <span>Xem hóa đơn</span>
                <ExternalLink className="w-3 h-3" />
              </a>
            )}
          </div>

          {session.receipt_summary && (
            <p className="text-[11px] text-slate-600 leading-snug">{session.receipt_summary}</p>
          )}
          {session.note && (
            <p className="text-[11px] text-slate-500 italic leading-snug">Ghi chú: {session.note}</p>
          )}
        </div>
      )}

      {/* Chi tiết chi phí cầu lông */}
      {isBadminton && parsedCost && (
        <div className="bg-white rounded-xl p-2.5 border border-slate-200/80 space-y-1">
          <p className="font-bold text-slate-700">Chi tiết chi phí buổi cầu:</p>
          {parsedCost.courtLines.map((cl, i) => (
            <p key={i} className="text-slate-600">
              • {cl.label}: {cl.courts} sân × {cl.hours}h × {formatVND(cl.pricePerHour)} ={' '}
              <span className="font-semibold">
                {formatVND(cl.amount ?? cl.courts * cl.hours * cl.pricePerHour)}
              </span>
            </p>
          ))}
          {(session.shuttle_qty > 0 || session.shuttle_amount > 0 || session.other_amount > 0) && (
            <p className="text-slate-600 flex items-center gap-1.5 flex-wrap">
              <span>
                • Cầu: {formatShuttleStock(session.shuttle_qty, parsedCost.shuttlesPerTube ?? settings?.shuttles_per_tube ?? 12)}
                {session.shuttle_amount > 0 && (
                  <>
                    {' '}= <span className="font-semibold">{formatVND(session.shuttle_amount)}</span>
                  </>
                )}
              </span>
              {parsedCost.shuttleSource === 'CLUB_FUND' ? (
                <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800">
                  Trong Kho cầu CLB
                </span>
              ) : parsedCost.shuttleSource === 'PAYER' ? (
                <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-sky-100 text-sky-800">
                  Mua ngoài
                </span>
              ) : null}
              {session.other_amount > 0 && <span>• Khác: {formatVND(session.other_amount)}</span>}
            </p>
          )}
        </div>
      )}

      {/* Chênh lệch làm tròn nhậu — chỉ Editor thấy (Chính sách #6) */}
      {!isBadminton && isEditor && detail && detail.attendances.length > 0 && (() => {
        const roundingDiff =
          detail.attendances.reduce((s, a) => s + Math.round(Number(a.fee_amount) || 0), 0) -
          Math.round(Number(session.total_amount) || 0);
        if (roundingDiff === 0) return null;
        return (
          <div className="rounded-lg bg-rose-50/70 border border-rose-200 px-2.5 py-1.5 text-[11px] text-rose-900">
            <strong>Chênh lệch làm tròn (chỉ Editor thấy):</strong>{' '}
            <span className="font-bold">
              {roundingDiff > 0 ? `+${formatVND(roundingDiff)}` : `−${formatVND(Math.abs(roundingDiff))}`}
            </span>{' '}
            — có thể du di bỏ qua hoặc ghi vào <em>Quỹ Liên hoan &gt; Tiền khác</em>.
          </div>
        );
      })()}

      {loading ? (
        <p className="text-xs text-slate-500 py-1">Đang tải chi tiết buổi...</p>
      ) : detail ? (
        <>
          {!isBadminton &&
            (detail.items.length > 0 ? (
              <div className="bg-white rounded-xl p-2.5 border border-slate-200/80 space-y-1">
                <p className="font-bold text-slate-700">Người ứng tiền &amp; góp món:</p>
                {detail.items.map((it) => (
                  <div key={it.item_id} className="flex items-center justify-between text-slate-600 gap-2">
                    <span className="min-w-0 truncate">
                      •{' '}
                      <span className="font-semibold text-orange-700">
                        {it.member_name || membersMap.get(it.member_id)?.name || it.member_id}
                      </span>
                      : {it.item_name}
                    </span>
                    <span className="font-bold text-slate-900 shrink-0">{formatVND(it.amount)}</span>
                  </div>
                ))}
              </div>
            ) : session.payer_name || session.payer_id ? (
              <div className="bg-white rounded-xl px-3 py-2 border border-slate-200/80 text-slate-700">
                Người ứng tiền bữa nhậu:{' '}
                <span className="font-bold text-orange-700">
                  {session.payer_name || membersMap.get(session.payer_id)?.name || session.payer_id}
                </span>
              </div>
            ) : null)}

          <div className="space-y-1.5">
            <p className="text-[11px] font-bold text-slate-500">
              Danh sách tham gia ({detail.attendances.length} người)
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
              {detail.attendances.map((a) => {
                const drinkNet = a.net_amount ?? a.fee_amount;
                const displayName = a.member_name || membersMap.get(a.member_id)?.name || a.member_id;
                const isMine = myMemberId === a.member_id;
                const creditorId = a.creditor_id || session.payer_id || treasurer?.member_id || '';
                const canShowBadmintonQr = Boolean(
                  onOpenQr && (membersMap.get(creditorId)?.account_no || treasurer?.account_no)
                );

                return (
                  <div
                    key={a.attendance_id}
                    className={`flex items-center justify-between gap-2 px-2.5 py-2 rounded-xl border text-xs ${
                      isMine ? 'bg-sky-50/70 border-sky-200' : 'bg-white border-slate-200/70'
                    }`}
                  >
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span className="font-semibold text-slate-800 truncate">{displayName}</span>
                      {isMine && (
                        <span className="text-[10px] font-bold bg-sky-600 text-white px-1.5 py-0.2 rounded shrink-0">
                          Bạn
                        </span>
                      )}
                      {a.member_type_snapshot === 'GUEST' && (
                        <span className="text-[10px] font-semibold bg-amber-100 text-amber-800 px-1.5 py-0.2 rounded shrink-0">
                          Vãng lai
                        </span>
                      )}
                    </div>

                    {isBadminton ? (
                      a.fee_amount === 0 ? (
                        <span className="text-[11px] text-slate-400 shrink-0">Hóa đơn tháng</span>
                      ) : a.is_paid ? (
                        <div className="flex items-center gap-1.5 shrink-0">
                          <span className="text-[11px] font-semibold text-emerald-700">
                            {session.billing_mode === 'AD_HOC' && a.member_id === session.payer_id
                              ? 'Người ứng tiền'
                              : `Đã trả (${formatVND(a.fee_amount)})`}
                          </span>
                          {isEditor &&
                            onUndoAttendancePaid &&
                            !(session.billing_mode === 'AD_HOC' && a.member_id === session.payer_id) && (
                              <button
                                type="button"
                                onClick={() => onUndoAttendancePaid(a, session)}
                                disabled={Boolean(busyKey)}
                                title="Hoàn tác trạng thái đã trả"
                                className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-md bg-slate-100 hover:bg-rose-50 hover:text-rose-700 text-slate-600 text-[11px] font-semibold cursor-pointer disabled:opacity-50"
                              >
                                <RotateCcw className="w-3 h-3" />
                                <span>Hoàn tác</span>
                              </button>
                            )}
                        </div>
                      ) : (
                        <div className="flex items-center gap-1 shrink-0">
                          <span className="text-[11px] font-semibold text-rose-600">
                            Nợ {formatVND(a.fee_amount)}
                          </span>
                          {canShowBadmintonQr && (
                            <button
                              type="button"
                              onClick={() => openAttendeeQr(a)}
                              className="p-1 rounded-md bg-blue-600 hover:bg-blue-700 text-white cursor-pointer"
                              title="Mở VietQR thanh toán"
                              aria-label={`Mở VietQR cho ${displayName}`}
                            >
                              <QrCode className="w-3 h-3" />
                            </button>
                          )}
                          {isEditor && onMarkBadmintonPaid && (
                            <button
                              type="button"
                              onClick={() => onMarkBadmintonPaid(a, creditorId)}
                              disabled={Boolean(busyKey)}
                              className="px-2 py-0.5 rounded-md bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold cursor-pointer disabled:opacity-50"
                            >
                              Đã thu
                            </button>
                          )}
                        </div>
                      )
                    ) : a.is_paid ? (
                      <div className="flex items-center gap-1.5 shrink-0">
                        <span className="text-[11px] font-semibold text-emerald-700">
                          {a.settlement_id
                            ? 'Đã tất toán'
                            : drinkNet === 0
                            ? 'Hòa (0đ)'
                            : 'Đã tất toán'}
                        </span>
                        {isEditor &&
                          onUndoAttendancePaid &&
                          (Boolean(a.settlement_id) || drinkNet !== 0) && (
                            <button
                              type="button"
                              onClick={() => onUndoAttendancePaid(a, session)}
                              disabled={Boolean(busyKey)}
                              title="Hoàn tác tất toán khoản nhậu"
                              className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-md bg-slate-100 hover:bg-rose-50 hover:text-rose-700 text-slate-600 text-[11px] font-semibold cursor-pointer disabled:opacity-50"
                            >
                              <RotateCcw className="w-3 h-3" />
                              <span>Hoàn tác</span>
                            </button>
                          )}
                      </div>
                    ) : drinkNet < 0 ? (
                      <span className="text-[11px] font-bold text-emerald-700 shrink-0">
                        Nhận {formatVND(-drinkNet)}
                      </span>
                    ) : (
                      <div className="flex items-center gap-1 shrink-0">
                        <span className="text-[11px] font-bold text-rose-600">
                          Trả {formatVND(drinkNet)}
                        </span>
                        {isEditor && onMarkDrinkingPaid && (
                          <button
                            type="button"
                            onClick={() => {
                              const creditors = detail.attendances
                                .filter((att) => (att.net_amount || 0) < 0)
                                .sort((x, y) => (x.net_amount || 0) - (y.net_amount || 0));
                              const preferredCreditor =
                                creditors.find((c) => c.member_id === session.payer_id)?.member_id ||
                                creditors[0]?.member_id ||
                                session.payer_id ||
                                treasurer?.member_id ||
                                '';
                              onMarkDrinkingPaid(a, preferredCreditor);
                            }}
                            disabled={Boolean(busyKey)}
                            className="px-2 py-0.5 rounded-md bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold cursor-pointer disabled:opacity-50"
                          >
                            Đã thu
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </>
      ) : (
        <p className="text-xs text-slate-400">Không có dữ liệu chi tiết.</p>
      )}
    </div>
  );
}
