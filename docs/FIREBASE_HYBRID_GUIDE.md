# Hướng Dẫn Thiết Lập Firebase & Triển Khai Hybrid (Zero-Downtime)

Tài liệu này hướng dẫn từng bước thiết lập **Cloud Firestore + Firebase Auth** miễn phí (gói **Spark \$0/tháng**, không cần thẻ tín dụng) và chuyển đổi dữ liệu từ Google Sheets sang Firebase an toàn tuyệt đối (cập nhật **v5.1 — 2026-12-03**).

---

## Bước 1 — Cấu hình Firebase Console

1. Truy cập [Firebase Console](https://console.firebase.google.com/) và mở Project bạn đã tạo Firestore.
2. **Đảm bảo Firestore nằm ở khu vực `asia-southeast1` (Singapore)** (độ trễ từ Việt Nam chỉ ~30–50ms).
3. **Bật đăng nhập Google (Firebase Auth):**
   - Menu bên trái: **Authentication** → **Sign-in method** → **Add new provider** → chọn **Google** → **Enable** → nhập Email hỗ trợ → **Save**.
   - Chuyển sang tab **Settings** → **Authorized domains** → thêm domain Vercel của bạn (VD: `caulong-nhau.vercel.app`) — `localhost` đã có sẵn mặc định.
4. **Dán Security Rules:**
   - Menu bên trái: **Firestore Database** → tab **Rules**.
   - Copy toàn bộ nội dung file [firestore.rules](../firebase/firestore.rules) dán vào trình soạn thảo và bấm **Publish**.
   - Rules mới áp dụng cơ chế bảo mật nội bộ **`isClubMember()`** + **RBAC 3 cấp (`MEMBER` / `EDITOR` / `ADMIN`)**: chặn đọc công khai, bảo vệ `members_private` (SĐT/Email), tách `member_links/{email}`, hỗ trợ `allowed_emails` (Whitelist) và `club_security/invite` (Mã mời CLB).
5. **Tạo Composite Indexes (khuyến nghị tạo trước để không bị lỗi thiếu index khi query):**
   - Trong **Firestore Database** → tab **Indexes** → **Add index** (3 index theo file [firestore.indexes.json](../firebase/firestore.indexes.json)):
     - Collection `attendance`: `session_type` (Ascending), `is_paid` (Ascending)
     - Collection `monthly_dues`: `month` (Ascending), `is_paid` (Ascending)
     - Collection `settlements`: `is_reconciled` (Ascending), `settled_at` (Descending)
   *(Hoặc nếu bỏ qua bước này, lần đầu app chạy query sẽ báo link tạo index 1 chạm trong Console DevTools — bấm vào link đó là Firebase tự tạo).*
6. **Lấy `firebaseConfig` & `Web API Key`:**
   - Bấm biểu tượng bánh răng ⚙️ cạnh *Project Overview* → **Project settings** → mục **General**:
     - Lưu lại **`Web API Key`** (dùng cho GAS bước 2).
     - Cuộn xuống **Your apps** → chọn biểu tượng Web `</>` → đăng ký app (VD: `caulong-nhau-web`, không cần tick Firebase Hosting) → copy 6 giá trị `apiKey`, `authDomain`, `projectId`, `storageBucket`, `messagingSenderId`, `appId`.

---

## Bước 2 — Cập nhật Google Apps Script (GAS)

1. Mở trình soạn thảo Apps Script của file Google Sheet hiện tại.
2. Cập nhật nội dung các file mới nhất trong `/gas-backend`:
   - `AuthService.gs` ← [gas-backend/AuthService.gs](../gas-backend/AuthService.gs)
   - `Code.gs` ← [gas-backend/Code.gs](../gas-backend/Code.gs)
   - `SheetService.gs` ← [gas-backend/SheetService.gs](../gas-backend/SheetService.gs)
   *(Chạy lại `setupDatabase()` nếu đang nâng cấp từ bản cũ để Sheet có đủ **12 tabs**, gồm `Club_Fund_Ledger` và `Manual_Debts`).*
3. Vào **Project Settings (⚙️)** → **Script Properties** → kiểm tra biến:
   - `FIREBASE_WEB_API_KEY`: dán `Web API Key` lấy ở Bước 1.6.
4. Bấm **Deploy** → **Manage deployments** → biểu tượng bút chì (**Edit**) → *Version* chọn **New version** → **Deploy** (giữ nguyên URL `/exec` cũ).

---

## Bước 3 — Quy Trình Migrate Không Gián Đoạn & Thiết Lập Truy Cập Nội Bộ

1. **Cập nhật biến môi trường trên Vercel (hoặc `frontend/.env.local` để test trước):**
   - Thêm 6 biến `VITE_FIREBASE_API_KEY`, `VITE_FIREBASE_AUTH_DOMAIN`, `VITE_FIREBASE_PROJECT_ID`, `VITE_FIREBASE_STORAGE_BUCKET`, `VITE_FIREBASE_MESSAGING_SENDER_ID`, `VITE_FIREBASE_APP_ID`.
   - Trong đợt deploy đầu tiên (nếu chuyển từ GAS), đặt tạm:
     - `VITE_DB_PROVIDER=gas`
     - `VITE_USE_MOCK=false`
   *(Nhờ vậy CLB không bị gián đoạn trong lúc bạn chuẩn bị dữ liệu trên Firebase).*
2. **Pull dữ liệu từ Google Sheets sang Firebase:**
   - Mở web đã deploy, đăng nhập bằng tài khoản **ADMIN** (bấm *Đăng nhập bằng Google*).
   - Vào **Quản trị & Cài đặt** → tab **Database & Sync**.
   - Bấm nút **Pull: Google Sheet → Firebase**. Hệ thống sẽ kéo toàn bộ **12 bảng** (`members`, `sessions`, `attendance`, `session_items`, `schedule`, `monthly_bills`, `monthly_dues`, `settlements`, `fund_ledger`, `manual_debts`, `settings`, `editors`) sang Firestore và tự tách `phone`/`email` sang `members_private`.
   - Bấm **So sánh dữ liệu** để xác nhận tất cả **12 bảng** có chênh lệch = `0`.
   - *(Nếu Firestore đã có dữ liệu chạy trước bản cập nhật bảo mật)* Hãy đảm bảo đã publish [firestore.rules](../firebase/firestore.rules) mới **trước**, sau đó bấm nút **Tách SĐT/Email sang vùng riêng tư** để chuyển toàn bộ SĐT/Email sang `members_private`.
3. **Thiết lập danh sách truy cập nội bộ (`allowed_emails` & Mã mời CLB):**
   - Trong **Quản trị & Cài đặt**, **ADMIN** mở mục **Whitelist & Mã mời CLB**:
     - Thêm danh sách Gmail thành viên được phép vào xem lịch (`allowed_emails`), hoặc bấm **Đồng bộ từ Members/Editors**.
     - *(Tùy chọn)* Bật **Mã mời CLB (`club_security/invite`)** với mã ≥ 8 ký tự để thành viên tự nhập 1 lần sau khi đăng nhập Google.
   - Phân loại rõ trong tab **Editors**: `ADMIN` (toàn quyền tài chính/quỹ/cài đặt) và `EDITOR` (chỉ thao tác Lịch tháng & Tạo/Sửa buổi chơi).
4. **Đối chiếu chéo số liệu:**
   - Ngay trong tab **Database & Sync**, bấm chuyển nguồn cục bộ sang **Firebase** (chỉ ảnh hưởng trình duyệt của bạn).
   - Kiểm tra Tổng quan, Lịch tháng, 5 Quỹ & Kho cầu FIFO, Công nợ & Đối soát `1+2+3+4` — đối chiếu với lúc chọn **Google Sheets** đảm bảo khớp từng đồng.
   - Thử tạo/sửa 1 buổi nháp hoặc thử **Quét hóa đơn AI** (ảnh vẫn tự lưu lên Google Drive như cũ).
5. **Chính thức chuyển Production sang Firebase:**
   - Vào Vercel → đổi `VITE_DB_PROVIDER=firebase` → **Redeploy**.
   - Trên máy Admin, bấm **Theo .env** trong tab *Database & Sync* để bỏ override cục bộ.

---

> **Lưu ý `VITE_USE_MOCK`:** nếu `VITE_USE_MOCK=true`, app luôn chạy Mock và bỏ qua `VITE_DB_PROVIDER`. Trên Vercel phải để `false`.
> **Quyền riêng tư & RBAC 3 cấp:** Security Rules ẩn hoàn toàn dữ liệu tài chính (`monthly_bills`, `monthly_dues`, `settlements`, `fund_ledger`, `manual_debts`) khỏi `MEMBER` & `EDITOR`, đồng thời ẩn `phone`/`email` trong `members_private` khỏi thành viên khác. Thành viên tự liên kết tên qua `member_links/{email}`.
> **Thứ tự deploy an toàn khi nâng cấp:** (1) Publish `firebase/firestore.rules` trên Firebase Console trước → (2) Deploy GAS (New version) → (3) Deploy Frontend → (4) Admin kiểm tra `allowed_emails` / chạy **Tách SĐT/Email sang vùng riêng tư**.

## Vận Hành Hằng Ngày & Sao Lưu Định Kỳ

- **Hằng ngày:** Mọi thao tác đọc/ghi chạy trực tiếp trên **Cloud Firestore** (tốc độ ~50–250ms, IndexedDB `persistentLocalCache`, cập nhật real-time giữa các máy qua `_meta/sync_state` đã chống echo reload `lastSelfWrittenRevision` và gộp các lệnh `fetchScopedDataset` song song qua `inflightScopedFetches`). Ảnh hóa đơn và AI OCR vẫn dùng GAS + Google Drive miễn phí.
- **Cuối tháng (hoặc khi cần sao lưu Google Sheets):** **ADMIN** vào **Cài đặt → Database & Sync → Push: Firebase → Google Sheet** để đồng bộ toàn bộ **12 bảng** về Google Sheet (tự gộp `members` + `members_private` vào tab `Members`). Ngoài ra có thể bấm **Xuất Excel** trực tiếp trên Web App để tải file `.xlsx` 8 sheet công thức thật.
- **Dự phòng khẩn cấp:** Nếu có sự cố bất khả kháng, Admin đổi `VITE_DB_PROVIDER=gas` trên Vercel (cùng chế độ đăng nhập Google xác thực vì `doGet` công khai trên GAS đã khóa) hoặc chọn nguồn trong *Database & Sync*.
