# ADR-0001: Kiến Trúc Database Hybrid — Cloud Firestore (Chính) & Google Sheets (Sao Lưu / Dự Phòng)

- **Trạng thái:** Đã chấp nhận, đã triển khai & nâng cấp lên 12 bảng + RBAC 3 cấp (cập nhật **2026-12-03**)
- **Tài liệu vận hành:** [FIREBASE_HYBRID_GUIDE.md](../FIREBASE_HYBRID_GUIDE.md)
- **Security Rules chuẩn (Single Source of Truth):** [firebase/firestore.rules](../../firebase/firestore.rules)

---

## 1. Bối Cảnh & Quyết Định Kiến Trúc

Hệ thống ban đầu chỉ chạy trên Google Sheets + Google Apps Script (GAS), gặp các giới hạn: độ trễ 1.5–5 giây, không tự cập nhật real-time giữa các thiết bị, phiên Google Identity Services hết hạn sau 1 giờ, và giới hạn 95 KB của GAS `CacheService`.

Dự án đã chọn mô hình **Hybrid** với các quyết định sau:

| Hạng mục | Quyết định |
| :--- | :--- |
| **Database chính (Production)** | **Cloud Firestore** (gói miễn phí Spark, khu vực `asia-southeast1` Singapore, bật `persistentLocalCache` IndexedDB). Chống echo reload bằng `lastSelfWrittenRevision` và gộp các truy vấn `fetchScopedDataset` chạy song song bằng `inflightScopedFetches`. |
| **Đồng bộ Google Sheets** | **Manual Push / Pull 2 chiều theo yêu cầu** bởi `ADMIN` trong `Cài đặt → Database & Sync` (12 bảng nghiệp vụ, không chạy auto-mirror ngầm trên mỗi lần ghi). |
| **Ảnh hóa đơn & Gemini OCR (`parseBillAI`)** | **Giữ nguyên GAS** (`DriveService.gs` + `GeminiService.gs`) làm proxy miễn phí, lưu ảnh vào Google Drive theo thư mục `YYYY-MM`. |
| **Chuyển đổi nguồn dữ liệu** | Cấu hình mặc định qua `VITE_DB_PROVIDER` (`firebase` \| `gas` \| `mock`), kết hợp **Admin Runtime Switcher** lưu cục bộ ở `localStorage` (`cln_db_provider_override_v1`) để đối chiếu số liệu hoặc fallback khẩn cấp. |
| **Xác thực & Phân quyền (Auth + RBAC)** | **Firebase Auth (Google Sign-In)** tự gia hạn token + cổng nội bộ `ClubAccessGate` (`allowed_emails` / `club_security/invite`). Security Rules áp dụng **RBAC 3 cấp (`MEMBER` / `EDITOR` / `ADMIN`)**. [AuthService.gs](../../gas-backend/AuthService.gs) chấp nhận song song cả Firebase ID Token lẫn GIS ID Token cũ; GAS `doGet` đã tắt toàn bộ endpoint đọc công khai (chỉ giữ `ping`). |
| **Logic nghiệp vụ dùng chung** | [domainEngine.ts](../../frontend/src/services/domainEngine.ts) (pure TypeScript cho `FirebaseProvider` & `MockProvider`) phải giữ **100% parity** với [SheetService.gs](../../gas-backend/SheetService.gs) (`GasProvider`). |

---

## 2. Ánh Xạ Dữ Liệu (12 Bảng Nghiệp Vụ + Collections Bảo Mật & `_meta`)

Từ hệ thống kế toán 5 Quỹ & Công nợ khớp Excel (v4.3–v5.1), hệ thống đồng bộ **12 bảng** nghiệp vụ giữa Firestore và Google Sheets, cùng 4 collection bảo mật riêng trên Firestore và 1 document trạng thái đồng bộ:

| Firestore Collection | Document ID | Tab Google Sheet | Ghi chú thiết kế & Quyền truy cập (`firestore.rules`) |
| :--- | :--- | :--- | :--- |
| `members` | `{member_id}` | `Members` (công khai) | Tên, loại, thông tin ngân hàng VietQR, `has_email`, `billing_payer_id`. **Không lưu `phone`/`email`**. `isClubMember()` đọc; `ADMIN` toàn quyền; `EDITOR` chỉ được tạo mới `GUEST`. |
| `sessions` | `{session_id}` | `Sessions` | Query cutoff 6 tháng + tải bù buổi còn nợ. `isClubMember()` đọc; `EDITOR`/`ADMIN` tạo & sửa; chỉ `ADMIN` xóa. |
| `attendance` | `{attendance_id}` | `Attendance` | Điểm danh & công nợ buổi; composite `(session_type, is_paid)`. `isClubMember()` đọc; `EDITOR`/`ADMIN` ghi. |
| `session_items` | `{item_id}` | `Session_Items` | Chi tiết góp món buổi nhậu; đọc on-demand khi xem/sửa/undo. `isClubMember()` đọc; `EDITOR`/`ADMIN` ghi. |
| `schedule` | `{plan_id}` | `Schedule` | Lịch cố định tháng, thêm trường `month` (`YYYY-MM`). `isClubMember()` đọc; `EDITOR`/`ADMIN` ghi. |
| `monthly_bills` | `{month}` (`YYYY-MM`) | `Monthly_Bills` | Hóa đơn cầu lông tháng (tách Người cũ/mới, checklist trả sân/cầu). **Chỉ `ADMIN`** đọc & ghi. |
| `monthly_dues` | `{due_id}` | `Monthly_Dues` | Công nợ cầu tháng từng `MAIN`, có `is_new_member` & `issued_at`; composite `(month, is_paid)`. **Chỉ `ADMIN`** đọc & ghi. |
| `settlements` | `{settlement_id}` | `Settlements` | Lịch sử đối soát/thanh toán; composite `(is_reconciled, settled_at DESC)`. **Chỉ `ADMIN`** đọc & ghi. |
| `fund_ledger` | `{entry_id}` | `Club_Fund_Ledger` | Sổ cái 5 Quỹ CLB (`OPERATING_FUND`, `RESERVE_FUND`, `DEPOSIT_FUND`, `SHUTTLE_INVENTORY` FIFO, `DRINKING_EVENT_FUND`). **Chỉ `ADMIN`** đọc & ghi. |
| `manual_debts` | `{debt_id}` | `Manual_Debts` | Công nợ tùy chỉnh khớp Excel (quỹ hoặc giữa 2 thành viên). **Chỉ `ADMIN`** đọc & ghi. |
| `settings` | `club` *(1 doc)* | `Settings` | Lưu `SettingsMap` + mảng `raw` (gồm `shuttles_per_tube` 10/12). `isClubMember()` đọc; chỉ `ADMIN` ghi. |
| `editors` | `{email}` *(lowercase)* | `Editors` | Doc ID là email để Rules kiểm tra `isEditor()` / `isAdmin()` O(1). User chỉ get doc của mình; chỉ `ADMIN` list & ghi. |
| `members_private` | `{member_id}` | `Members` (`phone`, `email`) | **Firestore-only tách riêng PII:** `ADMIN` toàn quyền; chính chủ đọc dòng khớp email; `EDITOR` chỉ được tạo rỗng khi thêm vãng lai mới. Sync tự tách/gộp. |
| `member_links` | `{email}` | *(Firestore-only)* | Thành viên tự liên kết `email <-> member_id` tách rời khỏi `members_private` (`isClubMember()` cho email của mình hoặc `ADMIN`). |
| `allowed_emails` | `{email}` | *(Firestore-only)* | Whitelist thành viên nội bộ: `ADMIN` quản lý; user đã login có thể tự tạo khi khớp mã mời CLB. |
| `club_security` | `invite` *(1 doc)* | *(Firestore-only)* | Cấu hình bật/tắt & chuỗi mã mời CLB (≥ 8 ký tự). Chỉ `ADMIN` đọc/ghi; Rules tự đối chiếu server-side khi thành viên nhập mã. |
| `_meta` | `sync_state` *(1 doc)* | *(Firestore-only)* | Listener `onSnapshot` duy nhất báo thay đổi real-time (`dataRevision`, `lastPullFromSheetAt`, `lastPushToSheetAt`). |

---

## 3. Rủi Ro & Giới Hạn Kỹ Thuật Cần Lưu Ý

1. **Xung đột ghi đồng thời trên Firestore:** Các thao tác tài chính nhạy cảm (`confirmPayment`, `undoSettlement`, `issueMonthlyBill`, `markDuePaid`, `closeMonth`, ...) đã dùng `runTransaction` kèm kiểm tra lạc quan `dataRevision` trên `_meta/sync_state` (trả `CONFLICT_LOCK` 409 nếu có người khác vừa ghi). Các thao tác còn lại dùng `writeBatch` (chia chunk 450 ops). Bản v5.1 bổ sung `lastSelfWrittenRevision` để tab vừa ghi bỏ qua thông báo echo reload của chính mình.
2. **Giới hạn 6 phút của GAS khi Push toàn bộ 12 bảng:** `importRawTablesRecord` ghi đè tuần tự **12 tab** Google Sheets trong 1 request POST. Nếu dữ liệu tích lũy quá lớn qua nhiều năm, cần tách thành API ghi theo từng bảng.
3. **Tính toàn vẹn schema & phân quyền RBAC:** Firestore Security Rules kiểm tra chặt phân quyền 3 cấp (`isClubMember()`, `isEditor()`, `isAdmin()`, bắt buộc `email_verified == true`), chặn `MEMBER`/`EDITOR` đọc toàn bộ collection tài chính (`monthly_bills`, `monthly_dues`, `settlements`, `fund_ledger`, `manual_debts`), và chặn `EDITOR` sửa/xóa `members` (chỉ tạo mới `GUEST`). Công thức tính tiền chạy ở code TypeScript đã được kiểm thử đơn vị (`111` tests).
