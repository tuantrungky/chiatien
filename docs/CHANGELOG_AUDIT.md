# Lịch Sử Audit, Sửa Lỗi Kế Toán & Đồng Bộ Logic

Tài liệu lưu trữ toàn bộ các đợt audit và nâng cấp lớn đã hoàn thành của dự án **CLB Cầu Lông & Nhậu** (từ v2.3 đến **v5.1 — 2026-12-03**).

---

## Đợt 6 — Hoàn Tác Tại Chỗ, Cho Editor `+ Thêm nhanh` & Tối Ưu Tốc Độ (v5.1 — 2026-12-03)

### 1. Hoàn tác trực tiếp & Quản lý công nợ không cần chuyển tab
- **Hoàn tác ngay trong chi tiết buổi ([SessionDetailPanel.tsx](../frontend/src/components/SessionDetailPanel.tsx) & [useSessionDetailActions.ts](../frontend/src/hooks/useSessionDetailActions.ts)):**
  - Hợp nhất logic mở/tải chi tiết buổi, gạch nợ tại chỗ và hoàn tác về hook `useSessionDetailActions`, dùng chung `<SessionDetailPanel />` cho cả **Lịch sử buổi** (`DebtsAndSessionsPage`), **Lịch tháng** (`CalendarPage`) và **Tổng quan** (`DashboardPage`).
  - Hỗ trợ hoàn tác **cả 2 trường hợp**: khoản đã đối soát (`att.settlement_id` → gọi `undoSettlement`) và khoản thu ngay tại buổi (`paidImmediately`, `settlement_id` rỗng → gọi `updateAttendanceDebt(..., { isPaid: false })` qua [domainEngine.ts](../frontend/src/services/domainEngine.ts) và [SheetService.gs](../gas-backend/SheetService.gs)).
- **Lịch sử đã đóng ngay trong hộp thoại Quản lý nợ thành viên ([MemberDebtManagerModal.tsx](../frontend/src/components/debts/MemberDebtManagerModal.tsx)):** Bổ sung mục thu gọn **"Đã đóng của thành viên này"** (cầu tháng đã đóng có Sửa/Hoàn tác, `Settlements`, nợ tùy chỉnh đã gạch).
- **Quản lý công nợ khớp Excel (`Manual_Debts` & Chỉnh `[1]–[3]`):** Tạo/sửa khoản nợ tùy chỉnh theo ngày, 1 trong 5 Quỹ CLB hoặc giữa 2 thành viên, cảnh báo trùng ngày/tiền, không cộng ảo tiền mặt trước khi thu; tab **Lịch sử đóng tiền** (`PaymentHistoryTab`) xem đủ toàn bộ giao dịch (không cắt 30 dòng) và sửa/hoàn tác cầu tháng đầu tháng.
- **Mở lại `+ Thêm nhanh` cho `EDITOR` ([Layout.tsx](../frontend/src/components/Layout.tsx)):** Bật `canCreateSession = isAdmin || isEditor` trên sidebar desktop và bottom-bar mobile.

### 2. Sửa lỗi điều hướng, bộ lọc & tối ưu hiệu năng
- **Điều hướng & phục hồi lỗi:** Sửa nút "Về Trang chủ" trong [MobileExitGuard.tsx](../frontend/src/components/MobileExitGuard.tsx) sang `/calendar` cho `MEMBER`/`EDITOR`; thêm khung báo lỗi + nút **Thử tải lại** trong [App.tsx](../frontend/src/App.tsx) khi bootstrap ban đầu thất bại; hỗ trợ deep-link `?source=MANUAL`, reset query params sạch và lọc `Tất cả` / `Còn nợ` / `Đã đủ` trong tab Lịch sử buổi.
- **Tối ưu bundle & Firestore:** Lazy-load [ExcelExportModal.tsx](../frontend/src/components/ExcelExportModal.tsx) (cùng `excelExportData` / `domainEngine` ra khỏi entry chunk → giảm entry `dist/assets/index-*.js` từ `239.53 kB` / `67.95 kB` gzip xuống **`97.96 kB` / `28.25 kB` gzip**), gỡ export thừa trong [api.ts](../frontend/src/services/api.ts), chống echo reload bằng `lastSelfWrittenRevision` và gộp các lệnh `fetchScopedDataset` song song qua `inflightScopedFetches` trong [firebaseProvider.ts](../frontend/src/services/providers/firebaseProvider.ts).
- **Biểu đồ Tổng quan:** Cải tiến biểu đồ trang Tổng quan cho phép xem theo **Từng ngày** và **Từng tuần** trong tháng (`dashboardCharts.ts`).

---

## Đợt 5 — Khóa Truy Cập Nội Bộ CLB & Phân Quyền RBAC 3 Cấp (v5.0 — 2026-12-02)

- **Cổng đăng nhập nội bộ ([ClubAccessGate.tsx](../frontend/src/components/ClubAccessGate.tsx)):** Chặn 100% truy cập công khai chưa xác thực; thành viên vào nhóm qua Whitelist `allowed_emails` (Admin duyệt) hoặc tự gia nhập bằng **Mã mời CLB (`club_security/invite`)** trong [SettingsPage.tsx](../frontend/src/pages/SettingsPage.tsx); tách `member_links/{email}` để tự liên kết tên độc lập với `members_private`.
- **RBAC 3 cấp (`MEMBER` / `EDITOR` / `ADMIN`):**
  - `MEMBER`: chỉ xem toàn bộ module Lịch tháng (`/calendar`), ẩn mọi module tài chính/cài đặt.
  - `EDITOR`: xem & thao tác toàn bộ module Lịch tháng và Tạo/Sửa buổi (`/create`), bị khóa ở cả [firestore.rules](../firebase/firestore.rules) lẫn `editorAllowedActions` trong [Code.gs](../gas-backend/Code.gs).
  - `ADMIN`: toàn quyền tài chính, quỹ, công nợ, cấu hình, whitelist, đồng bộ.
- **Khóa API GAS & Chống bot tìm kiếm:** Vô hiệu hóa đọc công khai trên GAS `doGet` (chỉ giữ `?action=ping`, còn lại trả `403 FORBIDDEN`); thêm `robots.txt` (`Disallow: /`), thẻ `<meta name="robots" content="noindex, nofollow" />` và HTTP Security Headers + CSP trong [vercel.json](../frontend/vercel.json).

---

## Đợt 4 — Hệ Thống 5 Quỹ CLB, Kho Cầu FIFO & Xuất Excel Thật (v4.2–v4.7 — 2026-12-01 → 2026-12-02)

- **Hệ thống 5 Quỹ & Khay trung chuyển (`Club_Fund_Ledger` / `fund_ledger`):** Phục hồi và chuẩn hóa thành **12 bảng nghiệp vụ** đồng bộ 2 chiều Firestore ↔ Google Sheets; bổ sung `OPERATING_FUND`, `RESERVE_FUND`, `DEPOSIT_FUND`, `SHUTTLE_INVENTORY`, `DRINKING_EVENT_FUND` + `TREASURER_CLEARING`, bảng cân đối 5 Quỹ + Số dư kỳ vọng TK Ngân hàng (`TreasurerBalanceCard`), chuyển quỹ nội bộ, và Reset sổ kế toán Go-Live (`ResetAccountingModal`).
- **Kho cầu FIFO & Chính sách cầu tháng (#1–#6):** Hỗ trợ đơn vị kép **Ống / Cái** (`shuttles_per_tube` 10 hoặc 12), mặc định 4 ống đầu tháng, 4 phương thức bổ sung kho (`ShuttleRestockModal`), định giá tồn kho theo từng lô nhập **FIFO**, checklist chống trừ trùng *"Đã trả chủ sân"* + *"Đã mua cầu vào Kho"*, quy tắc `0đ` sân buổi `AD_HOC` dùng cầu Kho khóa thu về Thủ quỹ, tiền lẻ `AD_HOC` trả người ứng, và chênh lệch nhậu nhỏ chỉ Admin thấy.
- **Sửa lỗi nghiệp vụ từ đợt rà soát Excel ([BAO_CAO_RA_SOAT_EXCEL_VA_WEBAPP.md](./BAO_CAO_RA_SOAT_EXCEL_VA_WEBAPP.md)):**
  - Tách Người cũ / Người mới khi phát hành hóa đơn tháng (`is_new_member`, miễn `carryIn` & `prevOvertime`).
  - Tách người trả hộ không tham gia ăn trong buổi `DRINKING` (`fee_amount = 0`, hoàn 100% `contributed_amount`).
  - Gán cặp đôi / người đóng hộ (`billing_payer_id`) & Đối soát gộp (`1+2+3` → mở rộng thành `1+2+3+4`).
- **Xuất báo cáo Excel công thức thật ([excelExport.ts](../frontend/src/utils/excelExport.ts)):** Hỗ trợ xuất `.xlsx` **8 sheet Tổng hợp CLB** (kèm tùy chọn tách sheet từng thành viên) hoặc **3 sheet Sao kê 1 thành viên** với 6 chế độ kỳ thời gian.

---

## Đợt 3 — Deep Audit Toàn Diện, Chuẩn Hóa `Math.ceil` & Bảo Mật `members_private` (v2.4 — 2026-11-27)

### 1. Quyết định nghiệp vụ & kiến trúc đã chốt
- **Primary Database:** **Cloud Firestore + Firebase Auth** là nguồn dữ liệu chính; Google Sheets đóng vai trò backup/fallback và đồng bộ 2 chiều qua `ADMIN`.
- **Làm tròn lên (`Math.ceil`) toàn dự án:** Chuyển cả chia tiền **Ăn nhậu** (`drinkingSplit.ts` & `buildDrinkingSplitRows_`) từ `Math.round` sang `Math.ceil` theo `rounding_unit` để người ứng tiền không bao giờ bị hụt; phần dư làm tròn cộng về người góp nhiều nhất (ưu tiên `payerId` nếu hòa) giữ bất biến $\sum \text{net\_amount} = 0$.
- **Bảo mật riêng tư (`members_private`):** Tách PII `phone`/`email` sang `members_private/{member_id}` trên Firestore và strip ở GAS; yêu cầu `email_verified == true` trong [firestore.rules](../firebase/firestore.rules).

### 2. Lỗi kế toán & lệch parity GAS ↔ DomainEngine đã sửa
- [x] **B1:** `SheetService.gs` (`updateSessionRecord` `DRINKING`) kiểm tra người tham gia rỗng trước khi xóa `Attendance`/`Session_Items`.
- [x] **B2:** Sửa lỗi đếm trùng 2 lần ở `buildDashboardData`, `getDashboardData`, `DashboardPage.tsx` — không cộng lại chi phí buổi `MONTHLY` thuộc tháng đã tính `monthlyBillCostInPeriod`.
- [x] **B3:** `issueMonthlyBill` tính `nextActualCost` & `carry_out` theo `estimate` mới phát hành (thay vì `estimate` cũ = 0); khi tháng trước đang `OPEN`, `buildMonthlyBillData`/`getMonthlyBillData` lấy `carry_out` tính live của tháng trước làm `carry_in`.
- [x] **B4:** Lưu `issued_at` trực tiếp trên từng dòng `Monthly_Dues` (bổ sung cột `issued_at` vào `SHEET_SCHEMA.Monthly_Dues`), không để `saveMonthlyContributions` làm reset số ngày quá hạn của cả CLB.
- [x] **B5 & B6:** `confirmPayment` chỉ ghi các dòng thực sự được gạch nợ vào `source_attendance_ids`, lọc bỏ dòng chủ nợ (`net_amount <= 0`) trong `ITEMS`, và từ chối tạo `Settlement` ảo khi không có dòng nào cập nhật.
- [x] **B7:** `planCloseMonth` loại chuỗi rỗng `""` cho `actualCostOverride` và `carryOutOverride` để tránh ép thành `0`.
- [x] **B8:** Tách `members_private`, cập nhật `MemberIdentityModal.tsx`, thêm nút migrate 1 chạm trên `SettingsPage.tsx` và action `getMembersPrivate`.
- [x] **P1–P9:** Khử trùng `memberIds` ở GS; đồng bộ fallback `courtFee`/`venueTotalOverride` ở TS; xóa `closed_at` khi re-issue; đồng bộ `guestFee` fallback khi sửa buổi; kiểm tra `row.session_id === sessionId` trước khi reset `Schedule` khi xóa buổi; đồng bộ `Schedule` khi sửa buổi; ghi dòng mới trước khi xóa dòng cũ trong GS `updateSessionRecord`; thống nhất `toBank`, `recentSettlements`, `isSplitFromMultipleTransfers`, `transferContent`, `guestStats` sort, `paidImmediately === true`, và ép `String()` các cột text khi Pull Sheet → Firebase.

---

## Đợt 2 — Audit & Đồng Bộ Logic Tính Toán (2026-11-27)

### Quy tắc nghiệp vụ đã chốt
- **A1 — Tháng tính tiền Vãng lai (`guest_income`):** Giữ tính theo ngày thực thu (`paid_at`) cho quỹ bù trừ tháng; tách hiển thị rõ 2 số trên tab *Thống kê Vãng lai* (`Phát sinh theo buổi trong tháng` vs `Thực thu tính quỹ tháng này`).
- **A2 — Người góp ống cầu không đánh `MAIN` tháng này:** Vẫn chia toàn bộ tiền góp cầu vào tổng chia cho nhóm `MAIN`, tạo mục `refundCredits` (**khoản Thủ quỹ hoàn riêng**) và trừ khỏi `carry_out`.
- **A3 — Chi phí `Sân thêm giờ` trong tháng `OPEN`:** Toàn bộ `Sân thêm giờ` dồn sang `prevOvertimeFee` tháng kế tiếp.
- **A4 — Sửa buổi đã có đối soát (`settlement_id`):** Cho phép sửa thông tin phi tài chính (*Tiêu đề, Ghi chú, Ảnh hóa đơn/AI summary*), khóa số tiền, ngày, người trả, người tham gia và món góp.
- **A5 — Tạo/sửa buổi cố định rơi vào tháng `CLOSED`:** Hiện hộp thoại xác nhận cảnh báo trước khi lưu, không chặn cứng.
- **#1–#7:** Cộng hóa đơn tháng vào KPI & biểu đồ (trừ `WEEK`); `oldPaidMap` chỉ giữ `is_paid = true` khi khớp tiền; chỉ fallback góp cầu khi chưa phát hành; hoàn tác nhanh `Đã thu` cầu tháng; hiển thị bù sai số làm tròn nhậu; mã hóa `REC:SET_1,SET_2` trong `source_ledger_ids`; ghi chú hoàn góp cầu trong tin nhắn Zalo.

---

## Đợt 1 — Sửa Tồn Đọng & Hoàn Thiện Core (v2.3 — 2026-11-26)

- [x] Tối ưu `getAllData()` GAS đọc mỗi tab Google Sheet 1 lần/request (`_SHEET_CACHE_`), giữ payload dưới 95 KB `CacheService` (cắt gọn buổi >6 tháng đã thanh toán xong).
- [x] Tự động chuyển tiếp phần dư góp cầu (`carry_over_credits`), sửa dư ảo đầu tháng (`is_projected_cost`), bổ sung nút **Hoàn tác gạch nợ** (`undoSettlement`).
- [x] Đăng nhập Google cho mọi thành viên (`verifyUserToken` & `MemberIdentityModal`), bộ lọc `"Tôi đang nợ gì?"` & cảnh báo quá hạn 10 / 15 / 20 / 30+ ngày (`OverdueBadge`).
- [x] Nút **Copy tin nhắn Zalo** (`utils/zaloShare.ts`), tích hợp `react-router-dom`, bật quét hóa đơn AI cho cả buổi Cầu lông.
