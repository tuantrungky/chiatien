import { useCallback, useState } from 'react';
import { useAuth } from '../contexts/AuthContext';
import { useToast } from '../contexts/ToastContext';
import {
  confirmPayment,
  fetchSessionDetail,
  undoSettlement,
  updateAttendanceDebt,
} from '../services/api';
import type { Attendance, Member, Session, SessionDetailData } from '../types';
import { formatVND } from '../utils/vietqr';

interface UseSessionDetailActionsParams {
  membersMap: Map<string, Member>;
  defaultTreasurerId?: string;
  onRefreshAll?: () => Promise<boolean>;
}

/**
 * Quản lý state & thao tác xem chi tiết buổi, thu tiền trực tiếp và hoàn tác trực tiếp
 * dùng chung cho CalendarPage, DashboardPage và DebtsAndSessionsPage.
 */
export function useSessionDetailActions({
  membersMap,
  defaultTreasurerId = '',
  onRefreshAll,
}: UseSessionDetailActionsParams) {
  const { isAdmin, idToken, handleApiError } = useAuth();
  const toast = useToast();

  const [expandedSessionId, setExpandedSessionId] = useState<string | null>(null);
  const [sessionDetailCache, setSessionDetailCache] = useState<
    Record<string, SessionDetailData>
  >({});
  const [loadingSessionId, setLoadingSessionId] = useState<string | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);

  const toggleSessionDetail = useCallback(
    async (sessionId: string, forceReload = false) => {
      if (!forceReload && expandedSessionId === sessionId) {
        setExpandedSessionId(null);
        return;
      }
      setExpandedSessionId(sessionId);
      if (forceReload || !sessionDetailCache[sessionId]) {
        setLoadingSessionId(sessionId);
        try {
          const detail = await fetchSessionDetail(sessionId);
          setSessionDetailCache((prev) => ({ ...prev, [sessionId]: detail }));
        } catch {
          toast.error('Không tải được chi tiết buổi.');
        } finally {
          setLoadingSessionId((curr) => (curr === sessionId ? null : curr));
        }
      }
    },
    [expandedSessionId, sessionDetailCache, toast]
  );

  const markBadmintonPaid = useCallback(
    async (att: Attendance, creditorId: string) => {
      if (!isAdmin || !idToken || busyKey) return;
      setBusyKey(att.attendance_id);
      try {
        await confirmPayment(idToken, {
          category: 'BADMINTON',
          mode: 'ITEMS',
          fromMemberId: att.member_id,
          toMemberId: creditorId || defaultTreasurerId,
          attendanceIds: [att.attendance_id],
          amount: att.fee_amount,
          method: 'CASH',
        });
        await toggleSessionDetail(att.session_id, true);
        if (onRefreshAll) await onRefreshAll();
        const displayName =
          att.member_name || membersMap.get(att.member_id)?.name || att.member_id;
        toast.success(`Đã thu ${formatVND(att.fee_amount)} của ${displayName}.`);
      } catch (err) {
        handleApiError(err);
      } finally {
        setBusyKey(null);
      }
    },
    [
      isAdmin,
      idToken,
      busyKey,
      defaultTreasurerId,
      toggleSessionDetail,
      onRefreshAll,
      membersMap,
      toast,
      handleApiError,
    ]
  );

  const markDrinkingPaid = useCallback(
    async (att: Attendance, receiverId: string) => {
      if (!isAdmin || !idToken || busyKey) return;
      setBusyKey(att.attendance_id);
      try {
        await confirmPayment(idToken, {
          category: 'DRINKING',
          mode: 'ITEMS',
          fromMemberId: att.member_id,
          toMemberId: receiverId,
          attendanceIds: [att.attendance_id],
          amount: Math.abs(att.net_amount || att.fee_amount),
          method: 'CASH',
        });
        await toggleSessionDetail(att.session_id, true);
        if (onRefreshAll) await onRefreshAll();
        const displayName =
          att.member_name || membersMap.get(att.member_id)?.name || att.member_id;
        toast.success(`Đã gạch nợ nhậu cho ${displayName}.`);
      } catch (err) {
        handleApiError(err);
      } finally {
        setBusyKey(null);
      }
    },
    [
      isAdmin,
      idToken,
      busyKey,
      toggleSessionDetail,
      onRefreshAll,
      membersMap,
      toast,
      handleApiError,
    ]
  );

  const undoAttendancePaid = useCallback(
    async (att: Attendance, session: Session) => {
      if (!isAdmin || !idToken || busyKey) return;
      const displayName =
        att.member_name || membersMap.get(att.member_id)?.name || att.member_id;

      if (att.settlement_id) {
        const confirmMsg =
          session.type === 'DRINKING'
            ? `Hoàn tác thanh toán của ${displayName} trong buổi "${session.title}"? (Nếu giao dịch này thuộc đợt chốt bù trừ ăn nhậu, đợt chốt đó sẽ được mở lại.)`
            : `Hoàn tác khoản đã thu (${formatVND(att.fee_amount)}) của ${displayName} về chưa thu?`;
        if (!window.confirm(confirmMsg)) return;

        setBusyKey(`undo-${att.attendance_id}`);
        try {
          await undoSettlement(idToken, att.settlement_id);
          if (session.type === 'DRINKING') {
            setSessionDetailCache({});
          }
          await toggleSessionDetail(session.session_id, true);
          if (onRefreshAll) await onRefreshAll();
          toast.success(`Đã hoàn tác thanh toán của ${displayName}.`);
        } catch (err) {
          handleApiError(err);
        } finally {
          setBusyKey(null);
        }
        return;
      }

      if (
        !window.confirm(
          `Hoàn tác trạng thái đã trả ngay của ${displayName} về chưa thu?`
        )
      ) {
        return;
      }
      setBusyKey(`undo-${att.attendance_id}`);
      try {
        await updateAttendanceDebt(idToken, {
          attendanceId: att.attendance_id,
          isPaid: false,
        });
        await toggleSessionDetail(session.session_id, true);
        if (onRefreshAll) await onRefreshAll();
        toast.success(`Đã hoàn tác khoản của ${displayName} về chưa thu.`);
      } catch (err) {
        handleApiError(err);
      } finally {
        setBusyKey(null);
      }
    },
    [
      isAdmin,
      idToken,
      busyKey,
      membersMap,
      toggleSessionDetail,
      onRefreshAll,
      toast,
      handleApiError,
    ]
  );

  return {
    expandedSessionId,
    setExpandedSessionId,
    sessionDetailCache,
    setSessionDetailCache,
    loadingSessionId,
    setLoadingSessionId,
    busyKey,
    toggleSessionDetail,
    markBadmintonPaid,
    markDrinkingPaid,
    undoAttendancePaid,
  };
}
