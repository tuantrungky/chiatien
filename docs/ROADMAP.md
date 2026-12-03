# Lộ Trình Kỹ Thuật & Phát Triển Tương Lai (Roadmap)

Tài liệu theo dõi **Nợ kỹ thuật cần dọn dẹp** và **Lộ trình mở rộng sản phẩm** của hệ thống **CLB Cầu Lông & Nhậu** (cập nhật **v5.1 — 2026-12-03**; kiến trúc chính: **Cloud Firestore + Firebase Auth** kết hợp AI proxy & sync 12 bảng với **Google Sheets / GAS**).

---

## 1. Nợ Kỹ Thuật & Tối Ưu Codebase

- [ ] **Tách monolith Backend GAS:** Tách [SheetService.gs](../gas-backend/SheetService.gs) (~6.400 dòng) thành các module nhỏ (`SchemaService.gs`, `SessionService.gs`, `MonthlyBillService.gs`, `FundLedgerService.gs`, `DebtService.gs`, `SyncService.gs`) để dễ bảo trì trên Apps Script IDE.
- [ ] **Chia chunk khi Push `importRawTables` lên GAS:** Hiện `importRawTablesRecord` ghi tuần tự **12 tab** trong 1 request; khi dữ liệu lớn dần qua nhiều năm cần tách gọi từng bảng để tránh nguy cơ chạm giới hạn 6 phút của GAS.
- [ ] **Tùy chọn Console Firebase (ngoài mã nguồn):** Bật giới hạn HTTP Referrer cho Browser API Key và Firebase App Check (reCAPTCHA v3) trên Console nếu lưu lượng tăng cao (chi tiết tại [KE_HOACH_RA_SOAT_BAO_MAT.md](./KE_HOACH_RA_SOAT_BAO_MAT.md)).
- [x] **Hoàn thiện bảo mật nội bộ CLB & RBAC 3 cấp (v5.0):** Khóa đọc công khai toàn app qua `ClubAccessGate` (`allowed_emails` + `club_security/invite`), tách quyền `MEMBER` / `EDITOR` / `ADMIN` trong [firestore.rules](../firebase/firestore.rules) & [Code.gs](../gas-backend/Code.gs), tắt đọc công khai `doGet` GAS, thêm `robots.txt` + Security Headers/CSP.
- [x] **Tách nhỏ các Component & Hợp nhất chi tiết buổi dùng chung (v4.5–v5.1):** Đã tách modal trong `components/monthly/`, `components/calendar/`, `components/debts/`, `components/settings/`, hợp nhất chi tiết buổi và hoàn tác inline vào [SessionDetailPanel.tsx](../frontend/src/components/SessionDetailPanel.tsx) + [useSessionDetailActions.ts](../frontend/src/hooks/useSessionDetailActions.ts).
- [x] **Tối ưu bundle Frontend & Firestore realtime (v5.1):** Lazy-load toàn bộ 6 route trang và [ExcelExportModal.tsx](../frontend/src/components/ExcelExportModal.tsx) trong [App.tsx](../frontend/src/App.tsx) (giảm entry JS từ `239.53 kB` xuống `97.96 kB` / `28.25 kB` gzip), chống echo reload (`lastSelfWrittenRevision`) và gộp query `fetchScopedDataset` song song (`inflightScopedFetches`) trong [firebaseProvider.ts](../frontend/src/services/providers/firebaseProvider.ts).
- [x] **Dọn `icon.svg`:** Đã gỡ khỏi [manifest.json](../frontend/public/manifest.json) và xóa `frontend/public/icon.svg` (giữ `icon-192.png`, `icon-512.png`, `apple-touch-icon.png`).
- [x] **Giảm rủi ro xung đột ghi đồng thời trên Firestore:** Đã bổ sung `runTransaction` + kiểm tra lạc quan `dataRevision` ([optimisticLock.ts](../frontend/src/utils/optimisticLock.ts)) cho các thao tác tài chính nhạy cảm (`confirmPayment`, `undoSettlement`, `issueMonthlyBill`, `markDuePaid`, `closeMonth`).

---

## 2. Lộ Trình Sản Phẩm (v6.0+ — Multi-Tenant trên Hệ Sinh Thái Firebase)

> Kiến trúc lưu trữ đã chốt sử dụng **Cloud Firestore + Firebase Auth** (đã loại bỏ phương án chuyển sang Supabase khỏi lộ trình).

- [ ] **Kiến trúc Multi-Tenant & Multi-User Hub (`/groups`):**
  - Mỗi nhóm (`clubs/{clubId}/...`) có không gian dữ liệu và danh sách `editors` / `allowed_emails` riêng.
  - Tài khoản người dùng lưu thông tin ngân hàng cá nhân 1 lần dùng cho nhiều nhóm.
  - Tạo nhóm mới, quản lý danh sách nhóm và tạo link mời tham gia 1 chạm (`.../join/<slug>`).
- [ ] **Hệ thống "Plugin Luật chia tiền" cho nhiều môn thể thao:**
  - Cầu lông / Pickleball / Tennis (hóa đơn tháng + góp vật tư + Kho FIFO + vãng lai + buổi phát sinh).
  - Bóng đá (chia thắng–thua 60/40 hoặc 70/30, tiền trọng tài, quỹ phạt).
  - Ăn nhậu / Du lịch / Sự kiện (chia theo trọng số nhóm có/không uống bia, người lớn/trẻ em).
- [ ] **Tự động đối soát VietQR (Webhook SePay / Casso qua Cloud Functions / Vercel API):** Gắn mã giao dịch duy nhất trong nội dung chuyển khoản → khi tiền vào tài khoản Thủ quỹ tự động gạch nợ không cần bấm tay.
- [ ] **Voting đi sân trước buổi chơi & Tổng kết cuối tháng/năm ("Club Wrapped").**
