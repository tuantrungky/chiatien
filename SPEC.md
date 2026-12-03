# SPEC.md — Hệ Thống Quản Lý Lịch Cầu Lông, Quỹ CLB & Chia Tiền Ăn Nhậu

> **Vai trò tài liệu:** Nguồn chân lý duy nhất (Single Source of Truth) cho kiến trúc Hybrid (**Cloud Firestore** làm DB chính + **Google Sheets** 12 tabs sao lưu/dự phòng), cổng bảo mật nội bộ (`ClubAccessGate`) & phân quyền **RBAC 3 cấp độ** (`MEMBER` / `EDITOR` / `ADMIN`), bảo mật riêng tư (`members_private` / `member_links`), hệ thống kế toán **5 Quỹ + Kho cầu FIFO**, quản lý công nợ khớp Excel (`Manual_Debts`), tách biệt Cầu lông / Ăn nhậu (`Math.ceil` toàn dự án) + **Đối soát gộp `1+2+3+4`**, hợp đồng API và giao diện Mobile-first (cập nhật **v5.1 — 2026-12-03**).

---

## 1. Tổng quan & Mục tiêu dự án

### 1.1. Bối cảnh & Phạm vi sản phẩm
Dự án xây dựng một Web Application tối ưu cho thiết bị di động (**Mobile-first**) giúp câu lạc bộ cầu lông và hội ăn nhậu quản lý minh bạch toàn diện:
- **Cầu lông (`BADMINTON`):**
  - **Lập lịch tháng (`Schedule`):** Tích ngày đánh, khung giờ, số sân, danh sách người chơi chính dự kiến; hỗ trợ điền nhanh khi tạo buổi thực tế.
  - **Chi tiết chi phí & Điểm danh từng buổi:** Hỗ trợ **buổi cố định (`MONTHLY`)** (`0đ` cho `MAIN`, thu phí vãng lai `guest_fee`, thêm dòng **Sân thêm giờ** + xuất cầu theo **Ống / Cái** từ Kho hoặc mua ngoài) và **buổi phát sinh ngoài lịch (`AD_HOC`)** (`Tiền sân + Tiền cầu + Chi phí khác`, hỗ trợ ghi đè nhập tay; tách tiền cầu Kho về Quỹ CLB hoặc tiền mua ngoài cho người ứng).
  - **Hệ thống 5 Quỹ CLB & Kho cầu FIFO (`Club_Fund_Ledger`):** Tách 5 ví độc lập trong tài khoản Thủ quỹ (`OPERATING_FUND`, `RESERVE_FUND`, `DEPOSIT_FUND`, `SHUTTLE_INVENTORY`, `DRINKING_EVENT_FUND`) + khay trung chuyển (`TREASURER_CLEARING`) giúp khớp số dư Ngân hàng thực tế theo phương trình vàng; Kho cầu quản lý cả **Ống** lẫn **Cái** (10 hoặc 12 cái/ống), tự trừ tồn kho theo giá từng lô nhập **FIFO**, có 4 phương thức bổ sung kho.
  - **Hóa đơn Cầu lông theo tháng (`Monthly_Bills` & `Monthly_Dues`):** Đầu tháng Admin phát hành hóa đơn (mặc định chốt 4 ống cầu vào Kho, tách suất **Người cũ / Người mới** — người mới miễn `carryIn` & `prevOvertime`, hỗ trợ checklist *"Đã trả chủ sân"* & *"Đã mua cầu vào Kho"* chống trừ trùng, cấn trừ phần dư/thiếu kỳ trước `carry_in` và góp ống cầu). Cuối tháng chốt chi phí thực tế (`actual_cost`) và chuyển kết dư/bù thiếu (`OPERATING_FUND` ↔ `RESERVE_FUND`).
  - **Khách vãng lai (`GUEST`):** Đóng phí theo buổi (`guest_fee`) trực tiếp cho Thủ quỹ (`treasurer_member_id`); **không tạo chuyển khoản chéo giữa các thành viên chính**.
- **Ăn nhậu (`DRINKING`):**
  - Hỗ trợ cả ăn ngoài quán (`RESTAURANT`) lẫn tụ tập ở nhà (`HOME`) có góp món (`Session_Items`: `BILL` | `ITEM`) và **tách riêng người trả hộ không tham gia ăn**.
  - Tổng chi phí bàn nhậu bằng tổng các khoản `BILL` và `ITEM` (hoặc tổng hóa đơn nhập tay/AI); chia đều và **làm tròn lên (`Math.ceil`)** cho những người tham gia; tính `net_amount = per_person - contributed_amount` (`> 0` phải trả thêm, `< 0` được nhận lại), bù phần dư làm tròn về người góp nhiều nhất (ưu tiên `payer_id` nếu hòa) để $\sum \text{net\_amount} = 0$.
  - Thuật toán cấn trừ nợ vòng tròn (**Debt Simplification**) **chỉ chạy nội bộ trong nhóm Ăn nhậu**, không bao giờ trộn lẫn trực tiếp vào sổ cầu lông (chỉ gộp thanh toán cuối tháng qua **Đối soát gộp `1+2+3+4`** có khay trung chuyển `TREASURER_CLEARING`). Phần chênh lệch lẻ nhỏ từ buổi nhậu chỉ **Admin** mới thấy để du di hoặc hạch toán vào Quỹ Liên hoan.
- **Quản lý công nợ khớp Excel, Đối soát gộp `1+2+3+4` & Hoàn tác tiện lợi:**
  - **Công nợ tùy chỉnh (`Manual_Debts` — mục `[4]`):** Cho phép Admin nhập/sửa khoản nợ ngoài luồng hoặc dư nợ đầu kỳ Excel (ghi nợ về Quỹ CLB hoặc giữa 2 thành viên, 2 chiều `DEBTOR_OWES` / `CREDITOR_OWES`, cảnh báo trùng ngày/số tiền, không cộng ảo tiền mặt trước khi thu).
  - **Quản lý công nợ từng thành viên (`MemberDebtManagerModal`):** Xem, sửa số tiền/ngày/chủ nợ cho từng khoản mở `[1]–[4]` lẫn mục **Đã đóng của thành viên này** (cầu tháng, `Settlements`, nợ tùy chỉnh).
  - **Lịch sử đóng tiền toàn diện (`PaymentHistoryTab`) & Hoàn tác trực tiếp trong chi tiết buổi (`SessionDetailPanel` + `useSessionDetailActions`):** Cho phép sửa/hoàn tác cầu tháng đầu tháng (`Monthly_Dues`) và hoàn tác ngay từng dòng đã đóng khi xem chi tiết buổi (xử lý cả khoản đã đối soát qua `undoSettlement` lẫn khoản `paidImmediately` tại buổi qua `updateAttendanceDebt({ isPaid: false })`).
- **Tích hợp AI (Gemini), Xuất Excel thật & Reset Go-Live:**
  - Bóc tách hóa đơn từ ảnh chụp (lưu ảnh trên Google Drive theo thư mục tháng `YYYY-MM`).
  - Xuất Excel `.xlsx` công thức thật ([ExcelExportModal.tsx](./frontend/src/components/ExcelExportModal.tsx)): **8 Sheet Tổng hợp CLB** (kèm tùy chọn tách từng thành viên thành sheet riêng) hoặc **3 Sheet Sao kê 1 thành viên** theo 6 chế độ kỳ thời gian.
  - Reset sổ kế toán đầu năm / Go-Live (`ResetAccountingModal`) với 2 chế độ (`FULL_GOLIVE` giữ thành viên/cài đặt hoặc `BY_PERIOD`).
- **Hiệu năng & Offline-tolerant:**
  - **Firestore Primary:** Query theo phạm vi (`fetchScopedDataset`), IndexedDB `persistentLocalCache`, gộp các lệnh `fetchScopedDataset` song song trùng tham số (`inflightScopedFetches`), 1 listener `onSnapshot` duy nhất trên `_meta/sync_state` kèm cờ `lastSelfWrittenRevision` chống echo reload từ chính tab vừa ghi.
  - **Frontend Bundle Optimization (v5.1):** Lazy-load toàn bộ 6 trang chính + `ExcelExportModal`, tách vendor chunks (`vendor-react`, `vendor-firebase`, `vendor-charts`, `vendor-icons`, `exceljs`), giữ entry chunk khởi động gọn nhẹ (`~98 kB` raw / `~28 kB` gzip).
  - **Fallback & SWR Cache:** Hỗ trợ fallback GAS + `localStorage` Stale-While-Revalidate (`cln_swr_v6`), lưu phiên đăng nhập (`cln_editor_session_v2`, `cln_my_member_id_v1`) và màn hình khôi phục lỗi kèm nút **Thử tải lại** khi bootstrap ban đầu thất bại.

### 1.2. Nguyên tắc thiết kế cốt lõi
1. **Nội bộ CLB — Auth Gate & Bảo mật theo dữ liệu (Security-by-Default):** Khác với bản công khai cũ, toàn bộ Web App đứng sau cổng đăng nhập **`ClubAccessGate`**. Chỉ tài khoản Google đã xác minh email nằm trong **`editors`** hoặc **`allowed_emails`** (admin duyệt hoặc tự gia nhập qua **Mã mời CLB**) mới đọc được dữ liệu từ Firestore (`isClubMember()`). API GAS `doGet` đã tắt toàn bộ endpoint đọc công khai.
2. **Phân quyền RBAC 3 cấp độ rõ ràng (`MEMBER` / `EDITOR` / `ADMIN`):** Thành viên thường (`MEMBER`) chỉ xem được toàn bộ module Lịch tháng; `EDITOR` được toàn quyền thao tác Lịch tháng, Điểm danh/Ghi buổi và nút `+ Thêm nhanh` (không xem/sửa tài chính, công nợ, quỹ, cài đặt, không xóa buổi); `ADMIN` giữ toàn quyền tài chính, quỹ, công nợ, cấu hình và đồng bộ.
3. **Tách biệt tuyệt đối Cầu lông, Ăn nhậu & 5 Quỹ:** Công nợ Cầu lông, Ăn nhậu, Sổ quỹ CLB và Công nợ tùy chỉnh hạch toán tách bạch theo từng ví; chỉ gộp thanh toán thực chuyển cuối tháng trên bảng **Đối soát gộp `1+2+3+4`** qua khay trung chuyển `TREASURER_CLEARING`.
4. **Hybrid Cloud Firestore (Chính) + Google Sheets (12 Tabs Backup/Fallback):** Dữ liệu vận hành chính trên Firestore (~50–250ms, real-time), đồng bộ 2 chiều theo yêu cầu với Google Sheets qua `exportRawTables`/`importRawTables`. Trên Sheet tự động format plain text (`@`) cho các cột ID, ngày, `phone`, `email`, `bank_bin`, `account_no`, `issued_at`, `fund_id`, `entry_type`, `target_type`, `creditor_id`, `direction`, `settlement_id`, `fund_ledger_entry_id`.

---

## 2. Kiến trúc hệ thống & Cấu trúc thư mục

### 2.1. Sơ đồ kiến trúc tổng thể

```mermaid
flowchart LR
    U_GUEST["Người ngoài / Bot"] -->|"Chặn tại ClubAccessGate & noindex"| FE["Frontend: React + Vite + TS + Tailwind (Vercel)"]
    U_MEMBER["MEMBER (Chỉ xem Lịch)"] -->|"Firebase Auth + allowed_emails"| FE
    U_EDITOR["EDITOR (Lịch + Tạo/Sửa buổi)"] -->|"Firebase Auth + editors"| FE
    U_ADMIN["ADMIN (Toàn quyền Tài chính & Quỹ)"] -->|"Firebase Auth + editors (ADMIN)"| FE

    FE -->|"Default: firebaseProvider + domainEngine.ts"| FS[("Cloud Firestore\n12 Collections + members_private\n+ member_links + allowed_emails + _meta")]
    FE -.->|"parseBillAI / Fallback GAS / Manual Sync"| GAS["GAS Proxy & Fallback (Code.gs + AuthService.gs)"]
    FE -->|"Hiển thị ảnh QR trực tiếp"| VQR["VietQR Image CDN\n(img.vietqr.io)"]

    GAS -->|"Verify Firebase / GIS Token"| OAUTH["Identity Toolkit / OAuth2"]
    GAS -->|"Backup / Fallback 12 Tabs\n(LockService + CacheService)"| GS[("Google Sheets Database")]
    GAS -->|"Tạo subfolder YYYY-MM & lưu ảnh"| GD["Google Drive"]
    GAS -->|"Proxy Vision\n(Giấu GEMINI_API_KEY)"| GEM["Gemini API"]
```

### 2.2. Cấu trúc thư mục dự án

```text
caulong-nhau/
├── SPEC.md                          # Tài liệu đặc tả nguồn chân lý duy nhất
├── README.md                        # Hướng dẫn triển khai từ A-Z
├── docs/                            # HUONG_DAN_KE_TOAN_CLB(.md/.docx), FIREBASE_HYBRID_GUIDE.md,
│                                    # KE_HOACH_RA_SOAT_BAO_MAT.md, BAO_CAO_RA_SOAT_EXCEL_VA_WEBAPP.md,
│                                    # CHANGELOG_AUDIT.md, ROADMAP.md, adr/0001-firebase-hybrid.md
├── firebase/                        # firestore.rules, firestore.indexes.json
├── frontend/                        # Web App React + Vite + TypeScript + Tailwind (Deploy Vercel)
│   ├── vercel.json                  # SPA rewrite + HTTP Security Headers & CSP
│   ├── public/                      # robots.txt, manifest.json, icon-192.png, icon-512.png, apple-touch-icon.png
│   └── src/
│       ├── components/              # Layout, ClubAccessGate, MobileExitGuard, SessionDetailPanel, ExcelExportModal,
│       │   │                        # VietQRModal, ReauthModal, MemberIdentityModal, EditorLoginButton, OverdueBadge,
│       │   │                        # PeriodFilterBar, DebtFilterBar, MyDebtFilterBar, GlobalSavingOverlay, SkeletonLoader
│       │   ├── calendar/            # GenerateScheduleModal, ScheduleDayModal
│       │   ├── debts/               # CombinedReconciliationTab, MemberDebtManagerModal, PaymentHistoryTab
│       │   ├── monthly/             # CloseMonthModal, IssueMonthlyBillModal, MonthlyContributionsModal,
│       │   │                        # MonthlyFundTransactionsModal, ShuttleRestockModal, TransferFundsModal, TreasurerBalanceCard
│       │   └── settings/            # ResetAccountingModal
│       ├── contexts/                # AuthContext (Firebase Auth + Whitelist/Invite + RBAC + GIS fallback), ToastContext
│       ├── hooks/                   # useClubData (SWR localStorage + Firestore onSnapshot), useSessionDetailActions
│       ├── pages/                   # DashboardPage, CalendarPage, DebtsAndSessionsPage, MonthlyBadmintonPage, CreateSessionPage, SettingsPage
│       ├── services/                # api.ts (facade), providerRegistry.ts, domainEngine.ts (logic dùng chung),
│       │                            # providers/ (firebase|gas|mock), firebase/config.ts, sync/manualSync.ts, mockData.ts
│       ├── types/                   # index.ts (khớp 100% Schema 12 bảng + Bảo mật & API Contract)
│       └── utils/                   # badmintonCost.ts, monthlyBill.ts, drinkingSplit.ts, schedule.ts, debtSimplifier.ts,
│                                    # combinedReconciliation.ts, dashboardCharts.ts, debtFilters.ts, excelExportData.ts,
│                                    # excelExport.ts, vietqr.ts, banks.ts, dateFilters.ts, imageCompress.ts, overdue.ts,
│                                    # zaloShare.ts, writeTracker.ts, optimisticLock.ts
└── gas-backend/                     # Google Apps Script REST API (AI Proxy + Sheets Sync + Fallback)
    ├── Code.gs                      # Entrypoint doGet (chỉ giữ ping) / doPost (RBAC + CacheService + LockService)
    ├── AuthService.gs               # Verify song song Firebase ID Token & GIS ID Token + kiểm tra Editors
    ├── SheetService.gs              # Schema 12 tabs, CRUD, nghiệp vụ parity 1-1 với domainEngine.ts
    ├── DriveService.gs              # Upload ảnh hóa đơn vào subfolder YYYY-MM
    ├── GeminiService.gs             # Bóc tách ảnh hóa đơn (parseBillImage)
    └── DEPLOY_GAS.md                # Hướng dẫn deploy GAS chi tiết
```

### 2.3. Biến môi trường & Cấu hình

#### Frontend (`/frontend/.env`)
| Biến | Bắt buộc | Mô tả |
| :--- | :--- | :--- |
| `VITE_GAS_API_URL` | Có | URL Web App deployment của Google Apps Script (`https://script.google.com/macros/s/.../exec`) |
| `VITE_GOOGLE_CLIENT_ID` | Khi dùng GIS thuần | OAuth 2.0 Client ID (Web Application) dùng cho Google Identity Services khi chưa bật Firebase |
| `VITE_USE_MOCK` | Không | `true` = luôn chạy mock (bỏ qua `VITE_DB_PROVIDER`); production phải `false` |
| `VITE_DB_PROVIDER` | Không | `firebase` \| `gas` \| `mock`. Trống: tự chọn firebase → gas → mock theo cấu hình có sẵn. `ADMIN` có thể override cục bộ (`cln_db_provider_override_v1`) |
| `VITE_FIREBASE_API_KEY`, `_AUTH_DOMAIN`, `_PROJECT_ID`, `_STORAGE_BUCKET`, `_MESSAGING_SENDER_ID`, `_APP_ID` | Khi dùng Firebase | Cấu hình Firebase Web App |

> **Kiến trúc Hybrid:** Cloud Firestore (12 collection nghiệp vụ + `members_private` + `member_links` + `allowed_emails` + `club_security` + `_meta/sync_state`) là DB chính khi `firebase`; Google Sheets (12 tabs) là nguồn backup/fallback, đồng bộ thủ công 2 chiều bởi `ADMIN` (`exportRawTables` / `importRawTables`). Logic nghiệp vụ dùng chung ở `services/domainEngine.ts`, song song với `SheetService.gs` — hai nơi phải luôn khớp 1–1. Ảnh hóa đơn & Gemini vẫn đi qua GAS.

#### GAS Backend (`PropertiesService.getScriptProperties()`)
| Property Key | Bắt buộc | Mô tả |
| :--- | :--- | :--- |
| `SPREADSHEET_ID` | Có (nếu standalone) | ID của Google Sheet chứa 12 tabs dữ liệu (không bắt buộc nếu GAS gắn trực tiếp với Sheet) |
| `ROOT_DRIVE_FOLDER_ID` | Có | ID thư mục gốc trên Google Drive dùng để tự động tạo subfolder `YYYY-MM` |
| `GEMINI_API_KEY` | Có | API Key của Google Gemini (chỉ lưu ở Script Properties, không lộ ra Frontend) |
| `GEMINI_MODEL` | Không | Tên model Gemini mặc định (VD: `gemini-2.5-flash`) |
| `GOOGLE_CLIENT_ID` | Có | Trùng với `VITE_GOOGLE_CLIENT_ID`, dùng xác minh trường `aud` của ID Token |
| `FIREBASE_WEB_API_KEY` | Khi dùng Firebase | Để GAS xác thực Firebase ID Token (`identitytoolkit accounts:lookup`); GAS nhận song song cả Firebase token và GIS token |

---

## 3. Phân quyền & Bảo mật (AuthN / AuthZ — RBAC v5.0+)

### 3.1. Mô hình truy cập nội bộ & 3 vai trò người dùng
| Trạng thái / Vai trò | Điều kiện truy cập | Quyền hạn trong hệ thống |
| :--- | :--- | :--- |
| **Chưa đăng nhập / Ngoài CLB** | Chưa login Google, hoặc email đã xác minh nhưng không nằm trong `allowed_emails` & `editors` | Bị chặn hoàn toàn tại [ClubAccessGate.tsx](./frontend/src/components/ClubAccessGate.tsx) (không tải dữ liệu CLB từ Firestore). Nếu Admin bật **Mã mời CLB (`club_security/invite`)**, người dùng đã đăng nhập Google có thể nhập mã (≥ 8 ký tự) để tự thêm email vào `allowed_emails` với `joined_via = 'INVITE_CODE'`. |
| **`MEMBER`** | Email nằm trong `allowed_emails` (`is_active == true`), không thuộc `editors` | Chỉ xem toàn bộ module **Lịch tháng (`/calendar`)**: lịch cố định, hoạt động thực tế trong ngày, danh sách điểm danh & chi tiết buổi cầu lông / ăn nhậu trong ngày. **Không được tạo/sửa/xóa**, không truy cập được `/`, `/debts`, `/monthly`, `/create`, `/settings`, không thấy các collection tài chính (`monthly_bills`, `monthly_dues`, `settlements`, `fund_ledger`, `manual_debts`). Tự liên kết tên thành viên qua `member_links/{email}`. |
| **`EDITOR`** | Email nằm trong `editors` (`is_active == true`, `role = 'EDITOR'`) | Toàn quyền trong module **Lịch tháng (`/calendar`)** và **Tạo/Sửa buổi (`/create`)** kể cả nút **`+ Thêm nhanh`** trên desktop/mobile: tạo/chỉnh lịch tháng (`Schedule`), điểm danh & ghi/sửa buổi cố định, cầu phát sinh, ăn nhậu (`Sessions`, `Attendance`, `Session_Items`), thêm khách vãng lai mới (`members` với `type == 'GUEST'` & `members_private` rỗng), quét hóa đơn AI (`parseBillAI`). **Không** xem/sửa module Tổng quan, Công nợ, Tháng cầu, Cài đặt và **không** được xóa buổi. |
| **`ADMIN`** | Email nằm trong `editors` (`is_active == true`, `role = 'ADMIN'`) | Toàn quyền tất cả 6 route (`/`, `/calendar`, `/debts`, `/monthly`, `/create`, `/settings`): xóa buổi chơi, phát hành/chốt hóa đơn tháng, quản lý **5 Quỹ & Kho cầu FIFO**, **Đối soát gộp `1+2+3+4`**, chỉnh nợ khớp Excel (`MemberDebtManagerModal` / `Manual_Debts`), xem/hoàn tác trong **Lịch sử đóng tiền** & inline trên chi tiết buổi, Xuất Excel 8/3 sheet, Reset sổ Go-Live, quản lý Thành viên, Whitelist (`allowed_emails`), Mã mời (`club_security`), `Editors`, và Sync 2 chiều Firestore ↔ Google Sheets. |

### 3.2. Bảo vệ tầng Database, Backend GAS & HTTP Security
1. **Firestore Security Rules ([firebase/firestore.rules](./firebase/firestore.rules)):**
   - Bắt buộc `request.auth != null && request.auth.token.email_verified == true`.
   - Tách riêng dữ liệu công khai trong CLB (`schedule`, `sessions`, `attendance`, `session_items`, `members`, `settings`, `_meta` — `isClubMember()` đọc được) khỏi dữ liệu tài chính (`monthly_bills`, `monthly_dues`, `settlements`, `fund_ledger`, `manual_debts` — chỉ `isAdmin()` đọc/ghi).
   - `members_private/{memberId}` chứa `phone`/`email`: chỉ `isAdmin()` đọc/ghi toàn bộ; `isEditor()` chỉ được `create` hồ sơ rỗng (`phone == '' && email == ''`) khi tạo khách vãng lai mới trong buổi chơi; thành viên chỉ đọc dòng có `resource.data.email == userEmail()`.
   - `member_links/{email}`: tách việc tự liên kết `email <-> member_id` của thành viên khỏi `members_private` để không đụng vào SĐT.
   - `allowed_emails/{email}`: `isAdmin()` quản lý toàn bộ; người dùng mới chỉ tự `create` doc của chính email mình khi khớp mã mời đang bật tại `club_security/invite`.
2. **GAS Backend ([Code.gs](./gas-backend/Code.gs) & [AuthService.gs](./gas-backend/AuthService.gs)):**
   - `doGet` đã **tắt toàn bộ endpoint đọc dữ liệu công khai**, chỉ giữ `?action=ping`; các request GET khác trả `403 FORBIDDEN`.
   - Mọi `doPost` đều xác thực `idToken` (hỗ trợ song song Firebase ID Token qua `accounts:lookup` & GIS JWT), ép danh sách `editorAllowedActions` cho `EDITOR` (`generateSchedule`, `updateScheduleDay`, `createSession`, `updateSession`, `parseBillAI`, `parseReceipt`), chặn `403 FORBIDDEN` nếu `EDITOR` gọi action tài chính/cài đặt/xóa buổi, và bọc toàn bộ thao tác ghi trong `LockService.getScriptLock().tryLock(15000)`.
3. **Chống index & Security Headers ([frontend/vercel.json](./frontend/vercel.json), [frontend/public/robots.txt](./frontend/public/robots.txt), [frontend/index.html](./frontend/index.html)):**
   - Chặn bot bằng `robots.txt` (`Disallow: /`), `<meta name="robots" content="noindex, nofollow" />`, và header `X-Robots-Tag: noindex, nofollow, noarchive`.
   - Áp dụng `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy`, và `Content-Security-Policy` chặt chẽ cho Firebase / Google / VietQR / GAS.
4. **Phiên làm việc `localStorage` & gia hạn:** Lưu phiên tại `localStorage` (`cln_editor_session_v2`, `cln_editor_profile_v2`, `cln_my_member_id_v1`). Khi dùng Firebase Auth, token tự gia hạn ngầm; nếu hết hạn trên luồng GIS cũ, `ReauthModal` cho phép đăng nhập lại 1 chạm mà không mất dữ liệu form đang nhập.

---

## 4. Quy tắc nghiệp vụ chi tiết (Business Logic)

### 4.1. Luồng Cầu lông (`BADMINTON`)

#### A. Chi phí từng buổi Cầu lông (Buổi cố định 0đ + Vãng lai + Sân thêm giờ vs Buổi phát sinh)
- **Buổi đánh theo lịch cố định (`billing_mode = MONTHLY`):**
  - Do tiền sân & cầu cố định thu từ đầu tháng qua hóa đơn tháng, khi bấm **Điểm danh & Ghi buổi** không phát sinh tiền buổi cho thành viên `MAIN` (`fee_amount = 0`, `is_paid = TRUE`).
  - Hỗ trợ nhập số cầu sử dụng theo đơn vị kép **Cái** hoặc **Ống** và chọn nguồn cầu: **Trong Kho cầu CLB (`CLUB_FUND`)** (tự động trừ tồn kho theo FIFO) hoặc **Mua ngoài (`PAYER`)**.
  - Chỉ tính phí **Vãng lai theo buổi** (`guest_fee`, mặc định `50000đ` cho khách `GUEST`) và **Sân thêm giờ** (tự tổng hợp thành gợi ý `suggestedPrevOvertime` cho hóa đơn đầu tháng kế tiếp).
- **Buổi cầu phát sinh ngoài lịch (`billing_mode = AD_HOC`):**
  - Tính đầy đủ chi phí buổi: **Tiền sân** (`courtLines[]`: `số sân * số giờ * giá/giờ`, hỗ trợ thêm nhiều dòng Sân thêm giờ) + **Tiền cầu** (`shuttle_qty * shuttlePrice`, hỗ trợ đơn vị Ống/Cái & FIFO) + **Chi phí khác** (`other_amount`), cho phép ghi đè tay độc lập.
  - **Tách tiền cầu Kho CLB vs Tiền sân người ứng:**
    - Nếu dùng **Trong Kho cầu CLB (`CLUB_FUND`)**: Kho cầu tự trừ tồn kho FIFO; trong đối soát, người ứng sân chỉ nhận lại phần `Tiền sân + Chi phí khác`, còn phần tiền cầu chảy về Quỹ CLB (`Ví 1: OPERATING_FUND`). Đặc biệt nếu **Tiền sân = `0đ`**, hệ thống tự khóa người thu = Thủ quỹ và **không cho người tạo buổi được miễn phí**.
    - Nếu **Mua ngoài (`PAYER`)**: Không trừ Kho cầu; toàn bộ chia đều (làm tròn lên `Math.ceil`) hoàn trả cho người đã ứng tiền (`payer_id`), phần dư làm tròn cộng về người đứng ra thanh toán hộ.
- Tự động khớp `plan_id` sang `DONE` nếu buổi cố định trùng ngày `Schedule` đang mở (`!= CANCELLED`).

#### B. Lập lịch Cầu lông theo tháng (`Schedule`) & Giờ hệ thống `Asia/Ho_Chi_Minh`
- Toàn bộ ngày/giờ trên Frontend (`getNowVN`, `getTodayDateStr`, `formatTimeVN`, `Date.UTC` tính thứ) và Backend chuẩn hóa theo múi giờ `Asia/Ho_Chi_Minh`.
- Hỗ trợ tạo lịch tháng (`generateSchedule`, có tùy chọn *"Chỉ tạo từ hôm nay trở đi"*), thêm/sửa/hủy (`CANCELLED`)/khôi phục/đánh dấu hoàn thành từng ngày lẻ (`updateScheduleDay`), và tạo trực tiếp buổi cố định, `+ Buổi cầu phát sinh`, hoặc `+ Buổi nhậu` trên ngày đang chọn.
- Giao diện Lịch xác định **5 trạng thái hiệu lực** (`getEffectiveScheduleStatus`): `DONE` (Đã diễn ra), `CANCELLED` (Đã hủy / Nghỉ), `PAST_UNLOGGED` (Đã qua — chưa ghi buổi), `ONGOING` (Đang diễn ra), `UPCOMING` (Sắp diễn ra).

#### C. Hóa đơn Cầu lông theo tháng (`Monthly_Bills` & `Monthly_Dues`)
1. **Phát hành đầu tháng (`issueMonthlyBill`):**
   - `Tổng hóa đơn chủ sân = Tiền sân (court_fee) + (Số ống cầu * Giá/ống) + Tiền thêm giờ tháng trước (prev_overtime_fee)` (mặc định **4 ống cầu** đầu tháng). Hỗ trợ ghi đè tổng tiền hoặc sửa tay `carry_in`.
   - **Tách Người cũ vs Người mới (`newMemberIds` / `is_new_member`):** Cho phép chọn thành viên mới tham gia từ tháng đang phát hành; người mới được **miễn `carryIn` và `prevOvertime`** (chỉ chia đều phần sân + cầu hiện hành), phần dư/thâm hụt và giờ thêm tháng trước chỉ phân bổ cho nhóm người cũ.
   - **Đồng bộ danh sách thành viên (`syncMemberTypes = true`):** Tự cập nhật người được tích thành `MAIN`, người bỏ tích thành `GUEST` (giữ nguyên `Attendance.member_type_snapshot` lịch sử).
   - **Đặt lịch tùy chọn (`scheduleConfig`):** Có thể tạo luôn lịch đánh cố định tháng ngay trong hộp thoại phát hành hóa đơn.
   - **Khấu trừ góp ống cầu (`appliedCredits`):** Tổng hợp góp cầu tháng trước (`PREV_MONTH` hoặc chưa hoàn từ Quỹ); phần góp dư (`credit_amount > per_member`) lưu sang `carry_over_credits` để trừ tiếp tháng kế tiếp; người không đánh `MAIN` được tạo mục `refundCredits` (Thủ quỹ hoàn riêng) và trừ khỏi `carry_out`.
   - Checklist đầu tháng chống trừ trùng (`updateMonthlyBillChecklist`): **"Đã trả chủ sân"** (trừ tiền mặt Ví 1) và **"Đã mua cầu vào Kho"** (trừ tiền mặt Ví 4 & nhập lô mới vào Kho cầu FIFO — không trừ 2 lần).
2. **Chốt tháng (`closeMonth`):**
   - Tháng `OPEN` dùng `actual_cost` dự kiến (`estimate`) nếu `logged_sessions_cost < estimate` để tránh dư ảo đầu tháng (`is_projected_cost = true`).
   - Công thức chuyển dư mặc định: $\text{carry\_out} = \text{carry\_in} + \text{billed\_total} + \text{guest\_income} - \text{actual\_cost}$ (cộng/trừ thêm hoàn trả góp cầu nếu có), và hỗ trợ kết chuyển dư sang **Quỹ Dự phòng (`RESERVE_FUND`)** hoặc rút bù thiếu idempotent.

#### D. Hệ thống 5 Quỹ CLB & Kho cầu FIFO (`Club_Fund_Ledger` / `fund_ledger`)
*(Xem chi tiết ví dụ & phương trình kiểm tra ngân hàng tại [docs/HUONG_DAN_KE_TOAN_CLB.md](./docs/HUONG_DAN_KE_TOAN_CLB.md))*
- **5 Quỹ độc lập + 1 Khay trung chuyển:**
  1. `OPERATING_FUND` — **Quỹ Sân tháng (Vận hành)**: tiền sân tháng, vãng lai, cầu Kho từ buổi `AD_HOC`, trả chủ sân, chốt tháng.
  2. `RESERVE_FUND` — **Quỹ Dự phòng CLB**: nhận kết chuyển dư chốt tháng, chi bánh sinh nhật/giao lưu/quà, quỹ đầu kỳ.
  3. `DEPOSIT_FUND` — **Quỹ Tiền cọc & Ký quỹ**: thành viên nạp cọc (`MEMBER_DEPOSIT`), CLB đặt cọc giữ sân (`COURT_DEPOSIT`), hiển thị kèm `carry_over_credits`.
  4. `SHUTTLE_INVENTORY` — **Kho cầu CLB (FIFO)**: tính giá trị tồn kho theo từng lô nhập thực tế (VD: lô cũ `240k/ống` dùng hết trước lô mới `310k/ống`). Hỗ trợ 4 cách nạp kho (`ShuttleRestockModal`): Quỹ mua, Thành viên góp cầu trừ tháng sau, Thành viên mua hộ quỹ hoàn ngay, Kiểm kê/chỉnh tay `0đ`.
  5. `DRINKING_EVENT_FUND` — **Quỹ Liên hoan / Nhậu**: quỹ riêng tiệc tùng, cho phép **Admin** ghi nhanh phần dư/âm lẻ buổi nhậu.
  6. `TREASURER_CLEARING` — **Khay Trung chuyển Thủ quỹ**: giữ tạm phần tiền nhậu được đóng gộp qua Thủ quỹ trong bảng `1+2+3+4`, tự về `0đ` khi bấm **Đã đối soát**.
- Hỗ trợ chuyển tiền nội bộ cân bằng giữa các quỹ (`transferBetweenFunds`, xóa cả cặp qua `deleteFundLedgerEntry`).

---

### 4.2. Luồng Ăn nhậu (`DRINKING`) & Góp món (`Session_Items`)
- Hỗ trợ 2 hình thức: **`RESTAURANT` (Ra quán)** và **`HOME` (Tại nhà)** có góp món (`BILL` | `ITEM`).
- **Tách riêng Người trả tiền và Người ăn:** Người ứng/trả hộ nhưng không tick trong danh sách người tham gia ăn có `fee_amount = 0đ` và nhận lại đủ 100% số tiền đã ứng (`net_amount = -contributed_amount`).
- **Công thức chia tiền (`calculateDrinkingSplit`):**
  1. `total_amount` = tổng `Session_Items.amount` (hoặc `payload.totalAmount`).
  2. Chia đều cho `attendee_count` người tham gia ăn, **làm tròn lên (`Math.ceil`)** theo `rounding_unit`: `per_person = Math.ceil(total_amount / attendee_count / unit) * unit`.
  3. `net_amount = per_person - contributed_amount`; phần dư làm tròn được cộng bù về người góp nhiều nhất (ưu tiên `payer_id` nếu hòa) để **người ứng tiền không bị hụt** và **giữ bất biến** $\sum \text{net\_amount} = 0$.
  4. Nếu `net_amount > 0`: phải trả thêm; `net_amount < 0`: được nhận lại; `net_amount === 0`: tự động `is_paid = TRUE`.

---

### 4.3. Tách biệt Công nợ, Quản lý khớp Excel (`Manual_Debts`), Đối soát gộp `1+2+3+4` & Hoàn tác
1. **4 nguồn công nợ tách bạch:**
   - **`[1]` Cầu lông tháng (`monthlyDues`):** Hóa đơn `Monthly_Dues` chưa đóng của `MAIN` → chuyển Thủ quỹ.
   - **`[2]` Vãng lai & Đánh lẻ phát sinh (`guestDues`, `adhocDues`):** Khách vãng lai hoặc cầu Kho → chuyển Thủ quỹ; phần sân/cầu mua ngoài của `AD_HOC` → chuyển người ứng tiền (`creditor_id`).
   - **`[3]` Ăn nhậu (`debts.drinking`):** Chạy Greedy Debt Simplification nội bộ nhóm ăn nhậu (`simplifiedTransfers`), hỗ trợ tất toán kiểu hub-and-spoke qua Thủ quỹ.
   - **`[4]` Quỹ khác / Nợ lẻ (`debts.manual` — `Manual_Debts`):** Khoản nợ tùy chỉnh khớp Excel (với Quỹ CLB theo 1 trong 5 `fund_id`, hoặc giữa 2 thành viên theo chiều `DEBTOR_OWES` / `CREDITOR_OWES`). Khoản chưa thu **không cộng vào tiền mặt thực có** (tránh double-count), chỉ ghi sổ quỹ khi bấm **Đã thu / Đã hoàn**.
2. **Đối soát gộp `1+2+3+4` (`CombinedReconciliationTab`) & Cặp đôi (`billing_payer_id`):**
   - Gom tất cả 4 nhóm `[1] + [2] + [3] + [4]` của từng thành viên (và tự gộp thêm người được đóng hộ nếu có `billing_payer_id`) thành **1 con số thực chuyển cuối cùng + 1 mã VietQR** về Thủ quỹ; kèm nút xác nhận đối soát chéo cho phần nhậu trung chuyển.
3. **Chỉnh sửa khớp Excel (`MemberDebtManagerModal`) & Lịch sử đóng tiền (`PaymentHistoryTab`):**
   - Admin có thể sửa trực tiếp số tiền/ghi chú/ngày/chủ nợ trên từng dòng `[1]`, `[2]`, `[3]`, `[4]`, xóa hoặc hoàn tác trong mục **Đã đóng của thành viên này**.
   - Tab **Lịch sử đóng tiền** hiển thị đầy đủ lịch sử `paidMonthlyDues`, `recentSettlements` (không cắt 30 dòng) và `manual.paidItems`, cho phép sửa/hoàn tác tiền cầu tháng đã đóng từ đầu tháng.
4. **Hoàn tác trực tiếp trong chi tiết buổi (`SessionDetailPanel` + `useSessionDetailActions`):**
   - Khi xem chi tiết một buổi ở **Lịch sử buổi**, **Lịch tháng**, hoặc **Tổng quan**, Admin bấm **Hoàn tác** ngay trên dòng người đã đóng mà không cần chuyển sang tab Lịch sử thu:
     - Có `settlement_id`: gọi `undoSettlement` để hoàn tác giao dịch/đối soát.
     - Không có `settlement_id` (thu ngay tại buổi `paidImmediately`): gọi `updateAttendanceDebt({ attendanceId, isPaid: false })` để mở lại khoản nợ (`is_paid = FALSE`, `paid_at = ""`).

---

## 5. Tính năng AI & Ảnh hóa đơn (Gemini + Google Drive)

- Toàn bộ lệnh gọi Gemini chạy ở GAS (`GeminiService.gs`) để bảo vệ `GEMINI_API_KEY`.
- Trước khi upload từ Frontend (`utils/imageCompress.ts`), ảnh được nén ở client (Canvas resize + JPEG) để payload nhẹ.
- Backend (`DriveService.gs` + `GeminiService.gs`) lưu ảnh vào subfolder `YYYY-MM` trong `ROOT_DRIVE_FOLDER_ID`, bật quyền xem `ANYONE_WITH_LINK`, và trả về `receipt_drive_id`, `receipt_url`, `total_amount`, `items_summary`, `suggested_title`.
- Cả `EDITOR` và `ADMIN` đều dùng được chức năng quét ảnh hóa đơn AI khi tạo/sửa buổi chơi.

---

## 6. Database Schema (12 Bảng Nghiệp Vụ + Collections Bảo Mật & `_meta`)

Quy ước chung:
- **Primary DB (Firestore):** 12 collection nghiệp vụ + 4 collection bảo mật (`members_private`, `member_links`, `allowed_emails`, `club_security`) + `_meta/sync_state` (`dataRevision` real-time). Security Rules chuẩn tại [firebase/firestore.rules](./firebase/firestore.rules).
- **Google Sheets (12 tabs backup/fallback):** Dòng 1 là Header chính xác theo tên cột bên dưới. Toàn bộ cột ID, ngày `YYYY-MM-DD`, tháng `YYYY-MM`, `phone`, `bank_bin`, `account_no`, `email`, `issued_at`, `fund_id`, `entry_type`, `target_type`, `creditor_id`, `direction`, `settlement_id`, `fund_ledger_entry_id` được hàm `setupDatabase()` đặt định dạng plain text (`@`) và đọc qua `normalizeCellValue_()` để không bao giờ bị mất số `0` đầu hay chuyển thành số khoa học (`E+`).

### 6.1. Tab `Members` & Firestore `members` / `members_private`
- **Google Sheet (`Members`):** `member_id`, `name`, `aliases`, `type` (`MAIN` | `GUEST`), `phone`, `bank_bin`, `bank_name`, `account_no`, `account_name`, `is_active`, `created_at`, `updated_at`, `email`, `billing_payer_id`
- **Firestore `members/{member_id}` (Đọc bởi thành viên CLB):** `member_id`, `name`, `aliases`, `type`, `bank_bin`, `bank_name`, `account_no`, `account_name`, `has_email`, `billing_payer_id`, `is_active`, `created_at`, `updated_at` *(KHÔNG chứa `phone`/`email`)*.
- **Firestore `members_private/{member_id}` (Riêng tư — `ADMIN` hoặc chính chủ; `EDITOR` chỉ tạo rỗng cho khách vãng lai mới):** `member_id`, `phone`, `email`, `updated_at`.

### 6.2. Tab `Sessions`
`session_id`, `date`, `type` (`BADMINTON` | `DRINKING`), `title`, `total_amount`, `guest_fee`, `payer_id`, `per_person_amount`, `attendee_count`, `receipt_drive_id`, `receipt_url`, `receipt_summary`, `note`, `court_amount`, `shuttle_qty`, `shuttle_amount`, `other_amount`, `cost_detail` (JSON), `venue_type` (`RESTAURANT` | `HOME` | `""`), `plan_id`, `billing_mode` (`MONTHLY` | `AD_HOC` | `""`), `created_by`, `created_at`, `updated_at`

### 6.3. Tab `Attendance`
`attendance_id`, `session_id`, `session_date`, `session_type`, `member_id`, `member_type_snapshot`, `fee_amount`, `creditor_id`, `contributed_amount`, `net_amount`, `is_paid`, `paid_at`, `settlement_id`, `note`

### 6.4. Tab `Session_Items` (Góp món / Hóa đơn buổi Ăn nhậu)
`item_id`, `session_id`, `member_id`, `kind` (`BILL` | `ITEM`), `item_name`, `amount`

### 6.5. Tab `Schedule` (Lịch đánh cầu lông tháng)
`plan_id`, `date` (`YYYY-MM-DD`), `start_time` (`HH:mm`), `end_time` (`HH:mm`), `courts`, `planned_member_ids` (comma-separated), `status` (`PLANNED` | `DONE` | `CANCELLED`), `session_id`, `note`, `created_at`, `updated_at` *(Firestore có thêm field `month` `YYYY-MM` để query theo tháng).*

### 6.6. Tab `Monthly_Bills` (Hóa đơn Cầu lông hàng tháng)
`month` (`YYYY-MM`), `estimate`, `carry_in`, `to_collect`, `member_count`, `per_member`, `billed_total`, `actual_cost`, `actual_cost_override`, `guest_income`, `carry_out`, `status` (`OPEN` | `CLOSED`), `created_by`, `closed_at`, `updated_at`, `court_fee`, `shuttle_tube_qty`, `shuttle_tube_price`, `shuttle_tube_amount`, `prev_overtime_fee`, `bill_detail` (JSON), `shuttle_contributions` (JSON), `applied_credits_total`, `carry_over_credits` (JSON)

### 6.7. Tab `Monthly_Dues` (Khoản đóng tiền cầu theo tháng của từng `MAIN`)
`due_id`, `month` (`YYYY-MM`), `member_id`, `amount`, `is_paid`, `paid_at`, `confirmed_by`, `base_amount`, `credit_amount`, `credit_note`, `is_new_member`, `issued_at`

### 6.8. Tab `Settlements` (Lịch sử gạch nợ)
`settlement_id`, `from_member_id`, `to_member_id`, `amount`, `settled_at`, `method`, `category` (`BADMINTON` | `DRINKING`), `source_attendance_ids`, `source_ledger_ids`, `is_reconciled`, `transfer_content`, `note`, `confirmed_by`

### 6.9. Tab `Settings`
Cấu hình các khóa mặc định:

| `key` | Giá trị mặc định | Mô tả |
| :--- | :--- | :--- |
| `club_name` | `CLB Cầu Lông & Nhậu` | Tên hiển thị trên tiêu đề Web App |
| `treasurer_member_id` | `""` (điền `MEM_001`) | `member_id` của Thủ quỹ |
| `guest_fee` | `50000` | Phí vãng lai mặc định mỗi buổi cầu lông (VND) |
| `court_price_per_hour` | `0` | Giá thuê 1 sân / 1 giờ mặc định (VND) |
| `shuttle_price` | `0` | Giá mỗi quả cầu mặc định (VND) |
| `shuttles_per_tube` | `12` | Số cái cầu trong 1 ống cầu (`10` hoặc `12`) |
| `monthly_fee` | *(tùy chọn)* | Mức phí tháng tham chiếu (nếu cấu hình) |
| `default_court_count` | `2` | Số sân mặc định khi lập lịch / tạo buổi |
| `default_play_hours` | `1.5` | Số giờ chơi mặc định mỗi buổi |
| `drive_folder_id` | `""` | Ghi chú Folder ID Drive (tùy chọn) |
| `rounding_unit` | `1000` | Bội số làm tròn khi chia tiền (VND) |
| `vietqr_template` | `compact2` | Template VietQR (`compact`, `compact2`, `qr_only`, `print`) |
| `transfer_prefix` | `CLN` | Tiền tố nội dung chuyển khoản VietQR |

### 6.10. Tab `Editors`
`email`, `name`, `role` (`ADMIN` | `EDITOR`), `is_active`, `added_at`

### 6.11. Tab `Club_Fund_Ledger` (Sổ Thu / Chi 5 Quỹ & Kho cầu FIFO — Firestore `fund_ledger`)
`entry_id`, `date` (`YYYY-MM-DD`), `month` (`YYYY-MM`), `fund_id` (`OPERATING_FUND` | `RESERVE_FUND` | `DEPOSIT_FUND` | `SHUTTLE_INVENTORY` | `DRINKING_EVENT_FUND`), `entry_type` (`INCOME` | `EXPENSE` | `TRANSFER_IN` | `TRANSFER_OUT`), `category`, `amount`, `shuttle_qty_delta`, `member_id`, `transfer_group_id`, `ref_month`, `note`, `created_by`, `created_at`, `updated_at`

### 6.12. Tab `Manual_Debts` (Công nợ tùy chỉnh khớp Excel — Firestore `manual_debts`)
`debt_id`, `date` (`YYYY-MM-DD`), `member_id`, `member_name`, `title`, `target_type` (`CLUB_FUND` | `MEMBER`), `fund_id`, `creditor_id`, `creditor_name`, `direction` (`DEBTOR_OWES` | `CREDITOR_OWES`), `amount`, `is_paid`, `paid_at`, `settlement_id`, `fund_ledger_entry_id`, `note`, `created_by`, `created_at`, `updated_at`

### 6.13. Collections Bảo mật & Meta trên Firestore (không nằm trong Sheet)
- `allowed_emails/{email}`: `email`, `name`, `invite_code`, `joined_via` (`ADMIN` | `INVITE_CODE` | `SYNC`), `added_at`, `is_active`.
- `club_security/invite`: `enabled` (boolean), `code` (string ≥ 8 ký tự), `updated_at`, `updated_by`.
- `member_links/{email}`: `email`, `member_id`, `updated_at`.
- `_meta/sync_state`: `dataRevision`, `updatedAt`, `updatedBy`, `lastPullFromSheetAt`, `lastPushToSheetAt`.

---

## 7. API Contract (Firebase Provider & Google Apps Script)

### 7.1. GAS HTTP Endpoints ([gas-backend/Code.gs](./gas-backend/Code.gs))
- **`GET`:** Chỉ giữ `?action=ping` (trả `{ service, status: 'ready', pong: true }`). Mọi action đọc công khai (`getAll`, `bootstrap`, ...) qua `GET` đã bị **tắt và trả `403 FORBIDDEN`** để bảo mật nội bộ CLB.
- **`POST` (`Content-Type: text/plain;charset=utf-8`, body `{ action, idToken, payload }`):** Bắt buộc xác thực Firebase / GIS ID Token qua `verifyUserToken(idToken)`:
  - **Mọi tài khoản Google đã đăng nhập hợp lệ:** `verifyUser` (alias `verifyEditor`), `linkMemberEmail`.
  - **Nhóm action cho `EDITOR` & `ADMIN` (`editorAllowedActions`):** `generateSchedule`, `updateScheduleDay`, `createSession`, `updateSession`, `parseBillAI` (alias `parseReceipt`).
  - **Nhóm action chỉ `ADMIN`:**
    - Dữ liệu quản trị: `getEditors`, `manageEditors`, `getMembersPrivate`, `upsertMember`, `updateSettings`.
    - Buổi chơi & Thanh toán: `deleteSession`, `confirmPayment` (alias `confirmSettlement`), `undoSettlement`.
    - Chỉnh nợ khớp Excel & Hoàn tác từng dòng: `upsertManualDebt`, `deleteManualDebt`, `markManualDebtPaid`, `updateMonthlyDue`, `deleteMonthlyDue`, `updateAttendanceDebt` *(hỗ trợ `{ isPaid: false }` để hoàn tác khoản `paidImmediately`)*.
    - Hóa đơn tháng & 5 Quỹ CLB: `issueMonthlyBill`, `saveMonthlyContributions`, `saveMonthlyFundTransactions`, `transferBetweenFunds`, `deleteFundLedgerEntry`, `markDuePaid`, `closeMonth`, `updateMonthlyBillChecklist`.
    - Đồng bộ 12 bảng Sheet ↔ Firebase: `exportRawTables`, `importRawTables`.

### 7.2. Quy tắc kế toán & bất biến cốt lõi
> - **Làm tròn lên (`Math.ceil` toàn dự án):** Hóa đơn cầu lông tháng, buổi cầu phát sinh `AD_HOC`, và chia tiền Ăn nhậu đều dùng `Math.ceil` theo `rounding_unit`; riêng Ăn nhậu cộng bù phần dư về người góp nhiều nhất (ưu tiên `payer_id` nếu hòa) để $\sum \text{net\_amount} = 0$, và buổi `AD_HOC` trả phần dư lẻ làm tròn cho người ứng tiền.
> - **Chống trừ trùng đầu tháng:** Checklist `"Đã trả chủ sân"` trừ tiền thuê sân ở `OPERATING_FUND`; `"Đã mua cầu vào Kho"` trừ tiền mặt ở `SHUTTLE_INVENTORY` và nhập lô cầu vào tồn kho FIFO.
> - **Chi tiết toàn bộ quy tắc & lịch sử sửa lỗi:** xem [docs/CHANGELOG_AUDIT.md](./docs/CHANGELOG_AUDIT.md).

---

## 8. Cấu trúc màn hình & Quy tắc cảnh báo quá hạn (Mobile-first UI + React Router)

### 8.1. Cảnh báo quá hạn (`utils/overdue.ts` & `OverdueBadge`)
- Mốc tính từ `issued_at` (hóa đơn tháng) hoặc `session_date` (vãng lai / phát sinh / buổi nhậu lâu nhất chưa thanh toán):
  - `10–14 ngày`: Badge vàng (`⏰ Quá X ngày`).
  - `15–19 ngày`: Badge cam + viền nổi bật (`⚠️ Quá X ngày`).
  - `20–29 ngày`: Badge đỏ nhấp nháy `animate-pulse` (`🔥 Quá X ngày`).
  - `>= 30 ngày`: Badge đỏ thẫm nhấp nháy `animate-pulse` (`🚨 Quá 1 tháng (X ngày)`).

### 8.2. Các Route màn hình (`react-router-dom`)
| Route / Tab | Vai trò truy cập | Chức năng chính |
| :--- | :--- | :--- |
| `/` (**Tổng quan**) | `ADMIN` *(Member/Editor tự chuyển sang `/calendar`)* | 4 thẻ KPI (`Chi Cầu lông`, `Chi Ăn nhậu`, `Bù trừ Cầu tháng` kèm công thức giải thích, `Nợ chưa thu`); **Biểu đồ Tổng quan cải tiến theo Ngày / Tuần trong tháng** (`dashboardCharts.ts`); Bộ lọc `"Tôi là ai?"` + `"Chỉ xem của tôi"` / `"Cả CLB"`; Cảnh báo quá hạn & VietQR; 5 buổi gần nhất kèm chi tiết buổi & nút **Hoàn tác** trực tiếp. |
| `/calendar` (**Lịch**) | `MEMBER` (chỉ xem), `EDITOR` & `ADMIN` (xem + sửa) | Lịch tháng chuẩn giờ VN (`Asia/Ho_Chi_Minh`) với 5 trạng thái (`Đã diễn ra`, `Đang diễn ra`, `Sắp diễn ra`, `Qua ngày chưa ghi`, `Nghỉ/Hủy`), thanh tóm tắt tháng, nút `Hôm nay`; Editor/Admin tạo lịch tháng, thêm/sửa/hủy/khôi phục ngày lẻ, bấm **"Điểm danh & Ghi buổi"**, **"+ Buổi cầu phát sinh"**, **`+ Buổi nhậu`**, dùng **`+ Thêm nhanh`** trên thanh điều hướng, xem chi tiết buổi (Admin hoàn tác trực tiếp ngay tại đây). `MobileExitGuard` đưa Member/Editor quay về `/calendar`. |
| `/debts` (**Công nợ**) | `ADMIN` | Gồm 4 chế độ/tab rõ ràng: (1) **`Công nợ`** (`[1+2] Cầu lông`, `[3] Ăn nhậu`, `[4] Quỹ khác / Nợ lẻ`) kèm nút **Quản lý nợ từng người** (`MemberDebtManagerModal`) & **Copy Zalo**; (2) **`Đối soát gộp (1+2+3+4)`** tính tổng đại số + ghép cặp đôi thành 1 mã VietQR; (3) **`Lịch sử đóng tiền`** (`PaymentHistoryTab` — xem/sửa/hoàn tác toàn diện cả cầu tháng đầu tháng, `Settlements` và `Manual_Debts`); (4) **`Lịch sử buổi`** kèm lọc trạng thái `Tất cả` / `Còn nợ` / `Đã đủ`, deep-link `?source=...`, chi tiết buổi dùng chung `<SessionDetailPanel />` & hoàn tác trực tiếp. |
| `/monthly` (**Tháng cầu**) | `ADMIN` | **Bảng cân đối 5 Quỹ CLB + Tổng TK Ngân hàng kỳ vọng + Tài sản ròng** (`TreasurerBalanceCard`); quản lý **Kho cầu FIFO (Ống & Cái)** + cảnh báo hết cầu + **Bổ sung Kho cầu 4 cách** (`ShuttleRestockModal`); Chốt/Phát hành hóa đơn tháng (tách Người cũ/Người mới, mặc định 4 ống, checklist trả sân/mua cầu); Sổ Thu/Chi 5 Quỹ & Chuyển quỹ nội bộ; Copy báo thu Zalo; Thống kê Vãng lai. |
| `/create` (**Ghi buổi**) | `EDITOR`, `ADMIN` | Tạo/Sửa buổi `BADMINTON` cố định (0đ mặc định, thu Vãng lai + **Sân thêm giờ** + xuất cầu Ống/Cái từ Kho hoặc mua ngoài), `BADMINTON` phát sinh (`Sân + Cầu + Khác`, ghi đè tay, nguồn cầu `CLUB_FUND`/`PAYER`) hoặc `DRINKING` (`RESTAURANT`/`HOME` + `Session_Items` góp món + tách người trả hộ không ăn); Quét ảnh bill AI dùng chung; Tick tay + tìm kiếm + thêm nhanh vãng lai. |
| `/settings` (**Cài đặt**) | `ADMIN` | Cấu hình `Settings` (gồm `10`/`12` cái/ống), quản lý `Members` (gắn `billing_payer_id` cặp đôi), **Whitelist Email (`allowed_emails`) & Mã mời CLB (`club_security/invite`)**, `Editors` (`ADMIN`/`EDITOR`), chọn nguồn dữ liệu cục bộ, **Database & Đồng bộ 12 bảng** (Pull Sheet→Firebase, Push Firebase→Sheet, So sánh, Tách `members_private`), **Reset sổ kế toán Go-Live** (`ResetAccountingModal`), và nút **Xuất Excel (8 Sheet CLB / 3 Sheet cá nhân)**. |
