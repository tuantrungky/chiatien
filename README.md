# CLB Cầu Lông & Nhậu — Web App Quản Lý Lịch, Quỹ CLB & Chia Tiền

Ứng dụng Web **Mobile-first** nội bộ CLB (bắt buộc đăng nhập Google theo Whitelist / Mã mời CLB) giúp quản lý **Lịch Cầu Lông**, **5 Quỹ CLB + Kho cầu FIFO (Ống/Cái)**, **Hóa đơn Cầu lông theo tháng** (tách Người cũ / Người mới, tự cấn trừ dư/thiếu, góp ống cầu và tiền vãng lai sang tháng sau) và **Chia tiền Ăn nhậu** (hỗ trợ cả ra quán & góp món tại nhà, làm tròn lên `Math.ceil` toàn dự án để người ứng tiền không bị hụt), tích hợp **VietQR**, thuật toán **Debt Simplification** tách biệt Cầu lông / Ăn nhậu + **Đối soát gộp `1+2+3+4`**, **Quản lý công nợ khớp Excel thủ quỹ** (`Manual_Debts`), **Lịch sử thu & Hoàn tác trực tiếp trong chi tiết buổi**, **Xuất báo cáo Excel công thức thật (8 sheet CLB / 3 sheet cá nhân)**, **Google Drive** lưu hóa đơn và **Gemini AI** đọc ảnh hóa đơn.

- **Frontend (`/frontend`):** React + Vite + TypeScript + Tailwind CSS + Recharts + ExcelJS + PWA (deploy **Vercel** kèm Security Headers, CSP và `robots.txt` chặn bot tìm kiếm).
- **Backend & Storage (Hybrid):** **Cloud Firestore + Firebase Auth** làm database chính (realtime, chống echo reload & gộp query song song, tự gia hạn phiên) + **Google Apps Script (`/gas-backend`)** làm proxy bảo mật `GEMINI_API_KEY`, upload Google Drive và đồng bộ 2 chiều theo yêu cầu với **Google Sheets (12 tabs)**.
- **Database (12 bảng nghiệp vụ + vùng riêng tư & bảo mật):**
  - 12 bảng đồng bộ Firestore ↔ Google Sheets: `Members` (`billing_payer_id`), `Sessions`, `Attendance`, `Session_Items`, `Schedule`, `Monthly_Bills`, `Monthly_Dues` (`is_new_member`, `issued_at`), `Settlements`, `Club_Fund_Ledger` (`fund_ledger` — 5 quỹ & Kho cầu FIFO), `Manual_Debts` (`manual_debts` — công nợ tùy chỉnh khớp Excel), `Settings` (`shuttles_per_tube`, `monthly_fee`), `Editors`.
  - Collections bảo mật & realtime trên Firestore: `members_private` (ẩn `phone`/`email` khỏi người không có quyền), `member_links` (tự liên kết `email <-> member_id`), `allowed_emails` (Whitelist thành viên nội bộ), `club_security` (mã mời CLB), `_meta/sync_state`.
- **Phân quyền 3 cấp độ (`RBAC`):**
  - **`MEMBER`:** Chỉ xem toàn bộ module **Lịch tháng (`/calendar`)** (lịch cố định, hoạt động thực tế trong ngày, chi tiết buổi cầu lông & ăn nhậu); không được tạo/sửa/xóa và không xem các module tài chính.
  - **`EDITOR`:** Toàn quyền trong module **Lịch tháng (`/calendar`)** và **Tạo/Sửa buổi (`/create`)** kể cả nút **`+ Thêm nhanh`** (lập/sửa lịch tháng, điểm danh & ghi buổi cố định/cầu phát sinh/ăn nhậu, thêm khách vãng lai mới khi điểm danh, quét hóa đơn AI); không truy cập dữ liệu tài chính/cài đặt và không xóa buổi.
  - **`ADMIN`:** Toàn quyền tất cả 6 màn hình, 5 Quỹ & Kho cầu FIFO, Đối soát gộp `1+2+3+4`, Chỉnh nợ từng thành viên khớp Excel, Lịch sử đóng tiền & Hoàn tác trực tiếp trong chi tiết buổi, Biểu đồ Ngày/Tuần, Xuất Excel, Reset sổ Go-Live, Whitelist/Mã mời/Editors & Sync Sheet.
- Logic nghiệp vụ dùng chung ở [domainEngine.ts](./frontend/src/services/domainEngine.ts) (Firebase/Mock) và song song ở [SheetService.gs](./gas-backend/SheetService.gs) (GAS) — hai nơi giữ parity 1–1.

> **Tài liệu chính:**
> - Đặc tả nguồn chân lý: [SPEC.md](./SPEC.md)
> - Sổ tay Kế toán 5 Quỹ, Kho cầu FIFO & Công nợ: [docs/HUONG_DAN_KE_TOAN_CLB.md](./docs/HUONG_DAN_KE_TOAN_CLB.md) *(bản Word: [docs/HUONG_DAN_KE_TOAN_CLB.docx](./docs/HUONG_DAN_KE_TOAN_CLB.docx))*
> - Thiết lập Firebase & vận hành Hybrid: [docs/FIREBASE_HYBRID_GUIDE.md](./docs/FIREBASE_HYBRID_GUIDE.md)
> - Triển khai GAS Backend: [gas-backend/DEPLOY_GAS.md](./gas-backend/DEPLOY_GAS.md)
> - Kiến trúc Hybrid (ADR): [docs/adr/0001-firebase-hybrid.md](./docs/adr/0001-firebase-hybrid.md)
> - Kế hoạch & trạng thái bảo mật nội bộ: [docs/KE_HOACH_RA_SOAT_BAO_MAT.md](./docs/KE_HOACH_RA_SOAT_BAO_MAT.md)
> - Báo cáo rà soát Excel & Webapp: [docs/BAO_CAO_RA_SOAT_EXCEL_VA_WEBAPP.md](./docs/BAO_CAO_RA_SOAT_EXCEL_VA_WEBAPP.md)
> - Lịch sử audit & cập nhật nghiệp vụ: [docs/CHANGELOG_AUDIT.md](./docs/CHANGELOG_AUDIT.md)
> - Nợ kỹ thuật & lộ trình tương lai: [docs/ROADMAP.md](./docs/ROADMAP.md)

---

## Hướng Dẫn Triển Khai Từ A–Z

### Bước 1 — Chuẩn bị Google Sheet & Google Drive
1. Truy cập [Google Sheets](https://sheets.google.com) và tạo một bảng tính mới (VD: `CLB Cầu Lông & Nhậu - DB`).
2. Truy cập [Google Drive](https://drive.google.com) và tạo một thư mục mới để lưu ảnh hóa đơn (VD: `CLB_Hoa_Don`).
3. Mở thư mục `CLB_Hoa_Don` và copy **Folder ID** trên thanh URL:
   - URL dạng `https://drive.google.com/drive/folders/1AbCdEfGhIjKlMnOpQrStUvWxYz`
   - Thì **`ROOT_DRIVE_FOLDER_ID`** là `1AbCdEfGhIjKlMnOpQrStUvWxYz`.
4. Truy cập [Google AI Studio](https://aistudio.google.com/apikey), bấm **Create API key** để lấy **`GEMINI_API_KEY`**.

---

### Bước 2 — Triển khai Google Apps Script (`/gas-backend`)
*(Xem hướng dẫn chi tiết thêm tại [gas-backend/DEPLOY_GAS.md](./gas-backend/DEPLOY_GAS.md))*

1. Mở file Google Sheet ở Bước 1 -> menu **Tiện ích mở rộng (Extensions)** -> **Apps Script**.
2. Dán toàn bộ code từ thư mục `/gas-backend` vào Apps Script IDE:
   - File `Code.gs` <- `gas-backend/Code.gs`
   - Tạo thêm 4 file Script (`AuthService`, `DriveService`, `GeminiService`, `SheetService`) và dán nội dung 4 file `.gs` tương ứng.
3. Vào **Project Settings (⚙️)** -> **Script Properties** -> thêm các biến sau:
   - `GEMINI_API_KEY`: API key từ Google AI Studio.
   - `GEMINI_MODEL`: `gemini-2.5-flash`
   - `ROOT_DRIVE_FOLDER_ID`: Folder ID ở Bước 1.
   - `GOOGLE_CLIENT_ID`: *(Sẽ điền ngay sau khi hoàn tất Bước 3 bên dưới)*.
   - `FIREBASE_WEB_API_KEY`: *(Khi dùng Firebase — xem [docs/FIREBASE_HYBRID_GUIDE.md](./docs/FIREBASE_HYBRID_GUIDE.md))*.
4. Mở file `SheetService.gs`, chọn hàm **`setupDatabase`** trên thanh công cụ và bấm **Run** (cấp quyền truy cập Sheet & Drive cho script). Script sẽ tự tạo / nâng cấp đủ **12 tabs** hoạt động, đóng băng header, đặt định dạng plain text `@` cho cột mã/ngày/SĐT/STK/`issued_at` và điền cấu hình mặc định vào `Settings`.
5. Quay lại Google Sheet:
   - Vào tab **`Editors`**, thêm dòng đầu tiên cho chính bạn (`email` viết thường, `name`, `role = ADMIN`, `is_active = TRUE`).
   - Vào tab **`Members`**, thêm ít nhất 1 dòng Thủ quỹ (`member_id = MEM_001`, `type = MAIN`, kèm `bank_bin`, `bank_name`, `account_no` nhớ giữ số `0` đầu, `account_name`, `is_active = TRUE`).
   - Vào tab **`Settings`**, điền `value` cho dòng `treasurer_member_id` là `MEM_001`.
6. Bấm **Deploy** -> **New deployment** -> chọn loại **Web app**:
   - **Execute as:** `Me`
   - **Who has access:** `Anyone`
7. Bấm **Deploy** và lưu lại **Web App URL** (kết thúc bằng `/exec`).
   *(Lưu ý: GAS `doGet` đã tắt các endpoint đọc công khai để bảo mật nội bộ CLB, chỉ giữ `?action=ping`; mọi thao tác đọc/ghi dữ liệu CLB chạy qua Firestore có xác thực hoặc qua `doPost` có kiểm tra ID Token).*

> **⚠️ Lưu ý cực kỳ quan trọng khi cập nhật code GAS:**
> Mỗi lần chỉnh sửa code `.gs`, bạn **KHÔNG** tạo deployment mới mà phải vào **Deploy** -> **Manage deployments** -> bấm biểu tượng bút chì (**Edit**) -> ở mục *Version* chọn **New version** -> bấm **Deploy** để giữ nguyên Web App URL cho Frontend.

---

### Bước 3 — Cấu hình Google Cloud Console (OAuth Client ID)
1. Truy cập [Google Cloud Console](https://console.cloud.google.com/) -> chọn/tạo Project -> **APIs & Services** -> **OAuth consent screen**:
   - Chọn **External**, điền tên app (VD: `CLB Cau Long`), email hỗ trợ và lưu.
2. Vào **Credentials** -> **+ Create Credentials** -> **OAuth client ID**:
   - Application type: **Web application**.
   - **Authorized JavaScript origins**: thêm cả local dev lẫn domain Vercel:
     - `http://localhost:5173`
     - `https://<ten-du-an-cua-ban>.vercel.app`
3. Copy **Client ID** (dạng `1234567890-xxxx.apps.googleusercontent.com`).
4. Quay lại **GAS Script Properties** (Bước 2.3) để dán **`GOOGLE_CLIENT_ID`** này vào và lưu lại.

---

### Bước 4 — Deploy Frontend lên Vercel
1. Push toàn bộ source code lên GitHub repository của bạn.
2. Truy cập [Vercel](https://vercel.com) -> **Add New...** -> **Project** -> Import GitHub repo vừa tạo.
3. Trong phần **Configure Project**:
   - **Root Directory:** bấm **Edit** và chọn **`frontend`**.
   - **Framework Preset:** `Vite` (Vercel tự nhận diện).
   - **Environment Variables:** thêm các biến:
     | Name | Value |
     | :--- | :--- |
     | `VITE_GAS_API_URL` | Web App URL `/exec` từ Bước 2.7 |
     | `VITE_GOOGLE_CLIENT_ID` | Client ID từ Bước 3.3 |
     | `VITE_USE_MOCK` | `false` (**bắt buộc**; `true` bỏ qua mọi provider khác) |
     | `VITE_DB_PROVIDER` | `firebase` (khuyên dùng) hoặc `gas` |
     | `VITE_FIREBASE_*` (6 biến) | Cấu hình Firebase Web App — xem [FIREBASE_HYBRID_GUIDE](./docs/FIREBASE_HYBRID_GUIDE.md) |
4. Bấm **Deploy**. File [frontend/vercel.json](./frontend/vercel.json) đã cấu hình sẵn SPA rewrite `/(.*) -> /index.html` cùng các HTTP Security Headers (`X-Robots-Tag`, `X-Frame-Options`, `CSP`, ...) và [frontend/public/robots.txt](./frontend/public/robots.txt) chặn bot lập chỉ mục.
5. Nếu domain `.vercel.app` mới tạo khác với domain bạn nhập trước ở Bước 3.2, hãy quay lại Google Cloud Console bổ sung đúng domain đó vào **Authorized JavaScript origins** (và Firebase **Authorized domains**).

> **Mẹo dùng như App trên điện thoại:** Mở link Vercel bằng Chrome (Android) hoặc Safari (iOS) -> bấm **"Thêm vào màn hình chính" (Add to Home Screen)** để cài đặt icon app PWA.

---

### Bước 5 — Checklist Nghiệm Thu (Smoke Test)
Sau khi deploy xong, kiểm tra nhanh các bài test thực tế sau:

- [ ] **1. Cổng nội bộ (`ClubAccessGate`) & Whitelist:** Mở link Vercel bằng **Tab ẩn danh** -> đứng ở màn hình yêu cầu đăng nhập Google (không đọc được dữ liệu CLB khi chưa xác thực). Thử Gmail chưa nằm trong `allowed_emails`/`editors` -> bị từ chối truy cập (hoặc hiện ô nhập **Mã mời CLB** nếu Admin đang bật).
- [ ] **2. Phân quyền 3 cấp (`MEMBER` / `EDITOR` / `ADMIN`):**
  - Tài khoản **`MEMBER`**: chỉ xem được tab **Lịch (`/calendar`)** và chi tiết các buổi trong ngày; không thấy nút tạo/sửa/xóa hay các tab Tổng quan, Công nợ, Tháng cầu, Cài đặt; bấm "Về Trang chủ" điều hướng về `/calendar`.
  - Tài khoản **`EDITOR`**: dùng được đầy đủ **Lịch (`/calendar`)**, **`+ Thêm nhanh`** và **Ghi buổi (`/create`)** (điểm danh, thêm khách vãng lai, cầu phát sinh, ăn nhậu, quét AI hóa đơn); không thấy các module tài chính/cài đặt.
  - Tài khoản **`ADMIN`**: truy cập đủ 6 route, giữ phiên qua `localStorage`, xuất Excel 8 sheet / 3 sheet và sync Sheet ↔ Firebase.
- [ ] **3. Lịch tháng, Kho cầu FIFO & Tạo buổi Cầu lông chi tiết:** Tạo lịch tháng trên tab **Lịch** -> bấm **"Điểm danh & Ghi buổi"** -> kiểm tra đơn vị **Ống / Cái**, chọn nguồn cầu (`Trong Kho cầu CLB` tự trừ tồn kho theo lô FIFO vs `Mua ngoài`), thêm nhanh vãng lai, sau khi lưu **KHÔNG** phát sinh chuyển khoản chéo giữa các thành viên `MAIN`.
- [ ] **4. Hóa đơn tháng, 5 Quỹ CLB, Quản lý nợ khớp Excel & Hoàn tác trực tiếp:** Vào tab **Tháng cầu** -> Phát hành hóa đơn tháng (tách Người cũ / Người mới, mặc định 4 ống cầu) -> kiểm tra Bảng cân đối 5 Quỹ & Sổ Thu/Chi -> mở **Quản lý công nợ thành viên** chỉnh khớp Excel (`Manual_Debts` / `Monthly_Dues` / `Attendance`) -> vào **Công nợ & Lịch sử buổi** thử **Hoàn tác** cả khoản đã đối soát (`settlement_id`) lẫn khoản đã thu ngay tại buổi, đồng thời kiểm tra **Lịch sử đóng tiền** (`PaymentHistoryTab`) và **Đối soát gộp `1+2+3+4`**.
- [ ] **5. Buổi Ăn nhậu góp món & Tách nợ:** Tạo buổi Ăn nhậu kiểu `HOME` hoặc `RESTAURANT` có thành viên góp món (`Session_Items`, hỗ trợ người trả hộ không ăn) -> kiểm tra nợ tối ưu **chỉ nằm ở nhóm Ăn nhậu** và cấn trừ đúng `per_person - contributed_amount` (`Math.ceil`).

---

## Chạy Dev Local với Mock Data

```bash
cd frontend
npm install
# Đảm bảo .env.local có VITE_USE_MOCK=true
npm run dev
```

Chạy unit test & build kiểm tra:
```bash
cd frontend
npm test
npm run build
```
