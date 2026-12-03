# Kế Hoạch Rà Soát Bảo Mật & Giới Hạn Truy Cập Nội Bộ CLB

> [!NOTE]
> **Trạng thái cập nhật (03/12/2026 — v5.0–v5.1):** **Đã triển khai hoàn tất Giai đoạn 1, 2 và phần mã nguồn của Giai đoạn 3.** Web App đã chuyển từ chế độ mở đọc công khai sang **hệ thống nội bộ CLB có xác thực bắt buộc (`ClubAccessGate`)**, khóa đọc/ghi Firestore theo **RBAC 3 cấp (`MEMBER` / `EDITOR` / `ADMIN`)**, khóa hoàn toàn endpoint `doGet` đọc dữ liệu trên Google Apps Script, và cấu hình `robots.txt` + Security Headers/CSP trên Vercel. Phần còn lại ở Mục 4 chỉ là 2 thao tác tùy chọn trên giao diện Google Cloud / Firebase Console.

---

## 1. Các lỗ hổng đã phát hiện & kết quả khắc phục

| Mức độ | Vấn đề trước đây | Biện pháp đã triển khai | Vị trí hiện tại trong mã nguồn |
| :---: | :--- | :--- | :--- |
| **Nghiêm trọng** | **Mở đọc công khai 100% Firestore không cần đăng nhập** | Thay toàn bộ bằng `isClubMember()`, `isEditor()`, `isAdmin()` (bắt buộc `email_verified == true`); tách riêng dữ liệu tài chính (`monthly_bills`, `monthly_dues`, `settlements`, `fund_ledger`, `manual_debts`) chỉ cho `isAdmin()`. | [firebase/firestore.rules](../firebase/firestore.rules) |
| **Nghiêm trọng** | **Người lạ có thể tự gán Email chiếm danh tính thành viên** | Khóa `members_private` chỉ `isAdmin()` hoặc chính chủ đọc; tách `member_links/{email}` cho thành viên đã duyệt tự liên kết tên. | [firebase/firestore.rules](../firebase/firestore.rules) |
| **Cao** | **Web App chưa có màn hình Auth Gate & GAS `doGet` mở tự do** | Thêm cổng chặn [ClubAccessGate.tsx](../frontend/src/components/ClubAccessGate.tsx) + Whitelist `allowed_emails` + Mã mời `club_security/invite`; **tắt toàn bộ đọc công khai trên GAS `doGet`** (chỉ giữ `?action=ping`) và kiểm tra `editorAllowedActions` ở `doPost`. | [App.tsx](../frontend/src/App.tsx), [Code.gs](../gas-backend/Code.gs) |
| **Trung bình** | **Chưa chặn bot tìm kiếm & thiếu HTTP Security Headers** | Thêm `noindex, nofollow` ở `index.html`, tạo `robots.txt` (`Disallow: /`), cấu hình `X-Robots-Tag`, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy`, `Permissions-Policy` và `CSP` trong Vercel. | [index.html](../frontend/index.html), [robots.txt](../frontend/public/robots.txt), [vercel.json](../frontend/vercel.json) |
| **Trung bình** | **Giới hạn API Key Console, App Check & kiểm tra file Drive/Repo** | Đang mở để Admin cấu hình thêm trên Google Cloud / Firebase Console (xem Mục 4). | Google Cloud / Firebase Console |

---

## 2. Kiến trúc hiện hành: "Nội bộ CLB + Phân quyền RBAC 3 cấp"

```mermaid
flowchart TD
    U["Người truy cập mở Web App"] --> AG["Cổng Đăng Nhập Google (ClubAccessGate)"]
    AG -->|"Chưa đăng nhập"| LOGIN["Màn hình khóa: Yêu cầu Đăng nhập Google"]
    AG -->|"Đã đăng nhập Google"| WL{"Kiểm tra Nội bộ<br/>(editors hoặc allowed_emails)"}
    WL -->|"Chưa thuộc nhóm"| INVITE["Từ chối (403) hoặc Nhập Mã mời CLB (club_security/invite)"]
    WL -->|"Hợp lệ trong nhóm"| ROLE{"Phân quyền RBAC 3 cấp"}
    ROLE -->|"MEMBER"| M_VIEW["Chỉ xem Lịch tháng (/calendar), ẩn toàn bộ tài chính & nút sửa"]
    ROLE -->|"EDITOR"| E_EDIT["Xem & Thao tác Lịch tháng (/calendar), + Thêm nhanh, Tạo/Sửa buổi (/create)"]
    ROLE -->|"ADMIN"| A_ALL["Toàn quyền 6 màn hình, 5 Quỹ FIFO, Đối soát 1+2+3+4, Chỉnh nợ, Whitelist & Sync"]
```

---

## 3. Checklist triển khai các giai đoạn

### Giai đoạn 1 — Khóa tầng Database & Cổng đăng nhập trên Web App
- [x] Thêm collection `allowed_emails` (Whitelist Admin duyệt + tự gia nhập qua `club_security/invite` mã ≥ 8 ký tự) và giao diện quản lý trong [SettingsPage.tsx](../frontend/src/pages/SettingsPage.tsx).
- [x] Siết [firebase/firestore.rules](../firebase/firestore.rules) với `isClubMember()`, `isEditor()`, `isAdmin()` (bắt buộc `email_verified == true`), tách quyền `MEMBER` (chỉ đọc lịch/buổi), `EDITOR` (ghi lịch/buổi + tạo khách vãng lai), `ADMIN` (toàn quyền tài chính `monthly_bills`, `monthly_dues`, `settlements`, `fund_ledger`, `manual_debts`, cấu hình, editors).
- [x] Tách `member_links/{email}` để thành viên tự liên kết `email <-> member_id` an toàn, không chạm vào `members_private`.
- [x] Bật [ClubAccessGate.tsx](../frontend/src/components/ClubAccessGate.tsx) trong [App.tsx](../frontend/src/App.tsx) & `useClubData.ts` — chỉ tải dữ liệu sau khi xác thực hợp lệ.

### Giai đoạn 2 — Chặn chiếm danh tính & Khóa API Google Apps Script (`GAS`)
- [x] Khóa rule `members_private` ở [firebase/firestore.rules](../firebase/firestore.rules) & tách `linkMemberEmail` sang kiểm tra quyền thành viên ở [Code.gs](../gas-backend/Code.gs).
- [x] Tắt toàn bộ action đọc dữ liệu trong `doGet` trên [Code.gs](../gas-backend/Code.gs) (chỉ giữ `ping`, còn lại trả `403 FORBIDDEN`).
- [x] Áp dụng `editorAllowedActions` trong `doPost` trên [Code.gs](../gas-backend/Code.gs) để `EDITOR` không gọi được các API tài chính/quỹ/xóa buổi.

### Giai đoạn 3 — Chống bot & HTTP Security Headers
- [x] Thêm `<meta name="robots" content="noindex, nofollow" />` vào [frontend/index.html](../frontend/index.html).
- [x] Tạo [frontend/public/robots.txt](../frontend/public/robots.txt) với `User-agent: *` và `Disallow: /`.
- [x] Bổ sung Security Headers (`X-Robots-Tag`, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy`, `Permissions-Policy`, `Content-Security-Policy`) vào [frontend/vercel.json](../frontend/vercel.json).

---

## 4. Các thao tác bảo mật bổ sung trên Console (Khuyến nghị hoàn thiện nốt)

1. **Giới hạn HTTP Referrer cho Browser API Key (Google Cloud Console):**
   - Vào **Google Cloud Console -> APIs & Services -> Credentials -> Browser API Key**: bật **Application restrictions -> Websites (HTTP referrers)**, chỉ cho phép domain Vercel của CLB (`https://<domain>.vercel.app/*`) và `http://localhost:*`.
2. **Firebase App Check & Quota Alert (Firebase Console):**
   - Bật **Firebase App Check (reCAPTCHA v3)** nếu muốn chống tool/script ngoài trình duyệt; đặt **Usage / Budget Alert** để theo dõi quota Firestore.
3. **Kiểm tra Google Drive & Git Repository:**
   - Rà soát quyền chia sẻ thư mục Google Drive (`ROOT_DRIVE_FOLDER_ID`) và giữ GitHub repository ở chế độ **Private** (file Excel đối chiếu mẫu [Nhom_cau_long_thu_quy.xlsx](./reference/Nhom_cau_long_thu_quy.xlsx) hiện đang nằm trong repo phục vụ đối soát).
