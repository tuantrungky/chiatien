import { useState, type FormEvent } from 'react';
import { AlertCircle, KeyRound, Loader2, LogOut, ShieldCheck } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';

export function ClubAccessGate() {
  const {
    authReady,
    isLoggedIn,
    isClubMember,
    editor,
    authLoading,
    authError,
    loginWithFirebase,
    redeemInviteCode,
    logout,
    clearAuthError,
  } = useAuth();

  const [inviteCode, setInviteCode] = useState('');

  const handleSubmitInvite = async (e: FormEvent) => {
    e.preventDefault();
    if (!inviteCode.trim()) return;
    await redeemInviteCode(inviteCode.trim());
  };

  return (
    <div className="min-h-screen bg-gradient-to-br from-emerald-50 via-slate-50 to-sky-50 flex items-center justify-center p-4">
      <div className="w-full max-w-md bg-white rounded-3xl border border-slate-200 shadow-xl overflow-hidden">
        <div className="bg-emerald-700 text-white px-6 py-6 text-center space-y-2">
          <div className="w-12 h-12 rounded-2xl bg-white/15 mx-auto flex items-center justify-center">
            <ShieldCheck className="w-7 h-7 text-emerald-100" />
          </div>
          <h1 className="text-lg font-extrabold tracking-tight">CLB Cầu Lông &amp; Nhậu — Nội bộ</h1>
          <p className="text-xs text-emerald-100 leading-relaxed">
            Chỉ thành viên trong nhóm mới có thể xem lịch đánh, quỹ và công nợ.
          </p>
        </div>

        <div className="p-6 space-y-4">
          {!authReady ? (
            <div className="py-8 flex flex-col items-center justify-center gap-3 text-slate-600">
              <Loader2 className="w-6 h-6 animate-spin text-emerald-600" />
              <p className="text-xs font-medium">Đang kiểm tra phiên đăng nhập...</p>
            </div>
          ) : !isLoggedIn ? (
            <div className="space-y-4">
              {authError && (
                <div className="rounded-xl bg-rose-50 border border-rose-200 p-3 flex items-start gap-2 text-xs text-rose-700">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{authError}</span>
                </div>
              )}

              <button
                type="button"
                onClick={() => void loginWithFirebase()}
                disabled={authLoading}
                className="w-full py-3 px-4 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-sm font-bold flex items-center justify-center gap-2.5 shadow-sm transition cursor-pointer disabled:opacity-60"
              >
                {authLoading ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                    <path
                      fill="#EA4335"
                      d="M12 5c1.6 0 3 .6 4.1 1.7l3.1-3.1C17.3 1.8 14.8 1 12 1 7.4 1 3.5 3.6 1.6 7.4l3.7 2.8C6.2 7.2 8.9 5 12 5z"
                    />
                    <path
                      fill="#4285F4"
                      d="M23.5 12.3c0-.8-.1-1.6-.2-2.3H12v4.5h6.5c-.3 1.5-1.1 2.7-2.4 3.5l3.7 2.9c2.2-2 3.7-5 3.7-8.6z"
                    />
                    <path
                      fill="#FBBC05"
                      d="M5.3 14.8c-.2-.8-.4-1.6-.4-2.5s.2-1.7.4-2.5L1.6 7C.6 9 0 11.2 0 13.5s.6 4.5 1.6 6.5l3.7-2.8v-2.4z"
                    />
                    <path
                      fill="#34A853"
                      d="M12 24c3.2 0 6-1.1 8-2.9l-3.7-2.9c-1.1.7-2.5 1.2-4.3 1.2-3.1 0-5.8-2.1-6.7-5l-3.7 2.8C3.5 21.1 7.4 24 12 24z"
                    />
                  </svg>
                )}
                <span>Đăng nhập bằng Google</span>
              </button>

              <p className="text-[11px] text-slate-500 text-center leading-relaxed">
                Dùng Gmail của bạn. Thành viên mới đăng nhập lần đầu sẽ nhập{' '}
                <strong className="text-slate-700">Mã mời CLB</strong> do Thủ quỹ / Admin cung cấp.
              </p>
            </div>
          ) : !isClubMember ? (
            <div className="space-y-4">
              <div className="rounded-2xl bg-amber-50 border border-amber-200 p-3.5 space-y-1">
                <p className="text-xs font-bold text-amber-900">
                  {editor?.name || editor?.email}
                </p>
                <p className="text-[11px] font-mono text-amber-800 break-all">{editor?.email}</p>
                <p className="text-xs text-amber-800 pt-1">
                  Email này chưa có trong danh sách thành viên CLB.
                </p>
              </div>

              {authError && (
                <div className="rounded-xl bg-rose-50 border border-rose-200 p-3 flex items-start gap-2 text-xs text-rose-700">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{authError}</span>
                </div>
              )}

              <form onSubmit={(e) => void handleSubmitInvite(e)} className="space-y-2.5">
                <label className="block text-xs font-bold text-slate-800">
                  Cách B — Nhập Mã mời CLB (chỉ cần nhập 1 lần đầu)
                </label>
                <div className="relative">
                  <KeyRound className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={inviteCode}
                    onChange={(e) => {
                      setInviteCode(e.target.value);
                      if (authError) clearAuthError();
                    }}
                    placeholder="Ví dụ: CAULONG2026"
                    className="w-full rounded-xl border border-slate-200 pl-9 pr-3 py-2.5 text-sm font-semibold focus:outline-none focus:ring-2 focus:ring-emerald-500"
                    autoFocus
                  />
                </div>
                <button
                  type="submit"
                  disabled={authLoading || !inviteCode.trim()}
                  className="w-full py-2.5 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-bold flex items-center justify-center gap-2 transition cursor-pointer disabled:opacity-60"
                >
                  {authLoading && <Loader2 className="w-4 h-4 animate-spin" />}
                  <span>Xác nhận mã mời &amp; Vào CLB</span>
                </button>
              </form>

              <p className="text-[11px] text-slate-500 leading-relaxed bg-slate-50 rounded-xl p-2.5 border border-slate-200">
                <strong className="text-slate-700">Cách A:</strong> Hoặc gửi email trên cho Admin / Thủ quỹ để duyệt trực tiếp trong{' '}
                <em>Cài đặt → Quyền &amp; Bảo mật</em>.
              </p>

              <button
                type="button"
                onClick={logout}
                disabled={authLoading}
                className="w-full py-2 px-3 rounded-xl border border-slate-200 hover:bg-slate-50 text-slate-700 text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <LogOut className="w-3.5 h-3.5" />
                <span>Đăng xuất / Đổi tài khoản Google khác</span>
              </button>
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}
