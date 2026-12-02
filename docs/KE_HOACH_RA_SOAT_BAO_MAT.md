# Kế Hoạch Rà Soát Bảo Mật & Giới Hạn Truy Cập Nội Bộ CLB

> **Mục tiêu:** Chuyển ứng dụng từ chế độ *Ai có link đều xem được dữ liệu công khai* sang **Hệ thống nội bộ chỉ thành viên được duyệt trong nhóm mới xem và thao tác được**, ngăn chặn truy cập trái phép, dò quét bot/Google Search, lộ thông tin cá nhân/tài khoản ngân hàng và tấn công spam đốt quota Firebase/GAS.

---

## 1. Kết quả rà soát lỗ hổng bảo mật hiện tại

Qua kiểm tra trực tiếp mã nguồn hệ thống hiện tại, ghi nhận **5 điểm yếu bảo mật cần khắc phục ngay**:

| Mức độ | Vấn đề phát hiện | Vị trí chính xác trong mã nguồn | Rủi ro thực tế nếu giữ nguyên |
| :---: | :--- | :--- | :--- |
| **Nghiêm trọng** | **Mở đọc công khai 100% Firestore không cần đăng nhập** | [firebase/firestore.rules](file:///d:/Temp/2026/Antigravity/caulong-nhau/firebase/firestore.rules#L30-L45) (`allow read: if true` trên tất cả 11 collection) | Bất kỳ ai biết `projectId` / API key trong bundle JS đều đọc được toàn bộ họ tên, số tài khoản ngân hàng (`account_no`), số dư 5 quỹ, lịch sử ăn nhậu, công nợ từng người mà **không cần đăng nhập**. |
| **Nghiêm trọng** | **Người lạ có thể tự gán Email chiếm danh tính thành viên** | [firebase/firestore.rules](file:///d:/Temp/2026/Antigravity/caulong-nhau/firebase/firestore.rules#L48-L65) (`members_private`) & [gas-backend/AuthService.gs](file:///d:/Temp/2026/Antigravity/caulong-nhau/gas-backend/AuthService.gs#L225-L283) (`verifyUserToken`) | Mọi tài khoản Gmail bất kỳ trên thế giới đều qua được bước `isSignedIn()`, có thể tự link email của mình vào hồ sơ 1 thành viên chưa gắn email trong `members_private` hoặc đọc qua API GAS. |
| **Cao** | **Web App chưa có màn hình chặn đăng nhập (Auth Gate) & API GAS `doGet` mở tự do** | [frontend/src/App.tsx](file:///d:/Temp/2026/Antigravity/caulong-nhau/frontend/src/App.tsx#L69-L97) & [gas-backend/Code.gs](file:///d:/Temp/2026/Antigravity/caulong-nhau/gas-backend/Code.gs#L14-L99) (`doGet`) | Chỉ cần mở link Vercel hoặc gọi `?action=getAll` tới URL GAS Web App là tải toàn bộ dữ liệu CLB về máy. |
| **Trung bình** | **Chưa chặn công cụ tìm kiếm & thiếu HTTP Security Headers** | [frontend/index.html](file:///d:/Temp/2026/Antigravity/caulong-nhau/frontend/index.html), thiếu `frontend/public/robots.txt`, [frontend/vercel.json](file:///d:/Temp/2026/Antigravity/caulong-nhau/frontend/vercel.json) | Google Bot có thể index trang web lên kết quả tìm kiếm; thiếu `X-Frame-Options`, `X-Content-Type-Options`, `Referrer-Policy`, `X-Robots-Tag: noindex, nofollow`. |
| **Trung bình** | **Chưa khóa giới hạn domain (HTTP Referrer) cho API Key, chưa bật App Check & cần rà soát repo/Drive** | Firebase Console API Key, chưa có Firebase App Check; cần kiểm tra [Nhom_cau_long_thu_quy.xlsx](file:///d:/Temp/2026/Antigravity/caulong-nhau/docs/reference/Nhom_cau_long_thu_quy.xlsx) & quyền Drive | Người ngoài có thể gọi API bằng Postman/script để spam read làm hết hạn mức miễn phí Firebase (50k reads/ngày) hoặc đoán link ảnh hóa đơn Google Drive. |

> [!NOTE]
> **Điểm đã làm tốt hiện tại:** Các thao tác ghi (`write`), sửa bảng cấu hình, xóa phiên, sửa sổ quỹ, quản lý Editors đều đã được chặn bắt buộc `isEditor()` / `isAdmin()` cả ở tầng [firestore.rules](file:///d:/Temp/2026/Antigravity/caulong-nhau/firebase/firestore.rules#L18-L27) lẫn backend [Code.gs](file:///d:/Temp/2026/Antigravity/caulong-nhau/gas-backend/Code.gs#L193-L199). Vì vậy **kẻ lạ hiện chưa sửa/xóa được dữ liệu**, nhưng **đang đọc lén được dữ liệu**.

---

## 2. Kiến trúc mục tiêu: "Chỉ nhóm mình xem được"

```mermaid
flowchart TD
    U["Người truy cập mở Web App"] --> AG["Cổng Đăng Nhập Google (Auth Gate)"]
    AG -->|"Chưa đăng nhập"| LOGIN["Màn hình khóa: Yêu cầu Đăng nhập Google CLB"]
    AG -->|"Đã đăng nhập Google"| WL{"Kiểm tra Danh sách Nội bộ<br/>(allowed_emails hoặc Editors)"}
    WL -->|"Email KHÔNG có trong nhóm"| DENY["Từ chối truy cập (403) + Nút Yêu cầu/Nhập mã mời"]
    WL -->|"Email hợp lệ trong nhóm"| READ["Firestore Rules + GAS Verify Token cho phép đọc"]
    READ --> ROLE{"Quyền hạn"}
    ROLE -->|"Member (Thành viên)"| VIEW["Chỉ xem & Mở QR / Xem nợ của mình"]
    ROLE -->|"Editor / Admin (Thủ quỹ)"| EDIT["Xem + Tạo buổi, Chốt bill, Sổ quỹ, Quản lý Whitelist"]
```

### So sánh 3 phương án khóa truy cập để lựa chọn

| Phương án | Cách hoạt động | Mức độ bảo mật | Độ tiện cho thành viên | Khuyến nghị |
| :--- | :--- | :---: | :---: | :--- |
| **A. Whitelist Email (Khuyên dùng)** | Admin/Thủ quỹ thêm danh sách Gmail của từng thành viên vào mục **Cài đặt -> Thành viên / Whitelist**. Khi vào app, người dùng bấm **Đăng nhập Google** 1 lần -> Firestore Rules chỉ mở quyền đọc nếu email nằm trong `allowed_emails` hoặc `editors`. | **Rất cao (khóa tận gốc ở Database)** | Thành viên chỉ bấm đăng nhập Google **1 lần duy nhất**, trình duyệt tự nhớ phiên. | **NÊN DÙNG** |
| **B. Mã mời nhóm 1 lần + Whitelist** | Kết hợp Phương án A: thành viên mới tự bấm Đăng nhập Google rồi nhập **1 mã mời bí mật** của CLB (Admin cấp) -> hệ thống tự xác thực mã rồi thêm email vào `allowed_emails`. | **Rất cao** | Không cần Thủ quỹ phải gõ tay trước 100% Gmail của mọi người. | Phù hợp nếu nhóm hay thêm người mới |
| **C. Chỉ dùng 1 mật khẩu chung (không Google Login)** | Gõ chung 1 mật khẩu để mở app trên frontend. | **Thấp** | Dễ nhớ nhưng ai chụp lại hoặc share ra ngoài là lộ vĩnh viễn; không khóa được `firestore.rules` trực tiếp theo từng người. | **KHÔNG khuyến nghị đứng một mình** |

---

## 3. Lộ trình triển khai 4 Giai đoạn

### Giai đoạn 1 — Khóa tầng Database & Cổng đăng nhập trên Web App *(Ưu tiên #1)*
1. **Thêm collection/bảng `allowed_emails` (hoặc đồng bộ từ `members_private.email` + `editors.email`):**
   - Trong `SettingsPage.tsx`, Admin/Editor nhập Gmail cho từng thành viên (hoặc quản lý trực tiếp danh sách Email được phép xem app).
   - Bổ sung script/nút 1-click **"Đồng bộ email từ Members & Editors sang Whitelist"** để không phải nhập lại danh sách cũ.
2. **Siết `firebase/firestore.rules`:**
   - Thay toàn bộ `allow read: if true;` bằng `allow read: if isClubMember();`, trong đó:
     ```
     function isClubMember() {
       return isEditor() || (
         isSignedIn() && exists(/databases/$(database)/documents/allowed_emails/$(userEmail()))
       );
     }
     ```
   - Chỉ `isAdmin()` hoặc `isEditor()` mới được thêm/xóa document trong `allowed_emails`.
3. **Bật Auth Gate bắt buộc trong [App.tsx](file:///d:/Temp/2026/Antigravity/caulong-nhau/frontend/src/App.tsx) & `useClubData.ts`:**
   - **Không gọi `fetchAllData` / `fetchBootstrap` trước khi người dùng đăng nhập hợp lệ.**
   - Nếu chưa đăng nhập -> hiện màn hình khóa gọn gàng *"CLB Nội Bộ — Đăng nhập bằng Google để xem dữ liệu"* (vẫn giữ nút xem chế độ Demo chỉ khi `VITE_USE_MOCK=true` ở local).
   - Nếu đã đăng nhập nhưng email **không có trong `allowed_emails`** -> hiện màn hình báo **"Tài khoản chưa được cấp quyền truy cập nhóm — Vui lòng liên hệ Thủ quỹ/Admin để thêm email"**.

### Giai đoạn 2 — Chặn chiếm danh tính & Khóa API Google Apps Script (`GAS`)
1. **Chặn tự link email tùy tiện trong `firestore.rules` & `SheetService.gs`:**
   - Sửa rule của `members_private` sao cho chỉ `isClubMember()` mới được tự link/đọc đúng bản ghi của mình, **tuyệt đối không cho tài khoản Google lạ ngoài CLB ghi vào `members_private`**.
2. **Khóa `doGet` công khai trên `gas-backend/Code.gs`:**
   - Hiện tại `doGet` đang mở công khai (`?action=getAll` trả hết dữ liệu).
   - Giải pháp: Vô hiệu hóa các action trả dữ liệu trong `doGet` (chỉ giữ `ping` không chứa dữ liệu CLB) và chuyển `getAll` / `bootstrap` / `getMonthlyBill` sang `doPost` bắt buộc `verifyUserToken(idToken)` và **chặn ngay nếu email không thuộc `Editors` hoặc `Members.email` (Whitelist)**.
   - Tương ứng cập nhật [gasProvider.ts](file:///d:/Temp/2026/Antigravity/caulong-nhau/frontend/src/services/providers/gasProvider.ts) gửi POST kèm `idToken`.

### Giai đoạn 3 — Chống bot, chống đánh cắp quota & bảo vệ tài sản bên ngoài
1. **Chặn công cụ tìm kiếm (Google/Bing) & Thêm Security Headers trên Vercel:**
   - Thêm `<meta name="robots" content="noindex, nofollow" />` vào [frontend/index.html](file:///d:/Temp/2026/Antigravity/caulong-nhau/frontend/index.html).
   - Tạo `frontend/public/robots.txt` với nội dung:
     ```text
     User-agent: *
     Disallow: /
     ```
   - Bổ sung `headers` vào [frontend/vercel.json](file:///d:/Temp/2026/Antigravity/caulong-nhau/frontend/vercel.json):
     - `X-Robots-Tag: noindex, nofollow, noarchive`
     - `X-Frame-Options: DENY` (chống nhúng iframe / Clickjacking)
     - `X-Content-Type-Options: nosniff`
     - `Referrer-Policy: strict-origin-when-cross-origin`
2. **Giới hạn Google Cloud / Firebase Console (Thao tác 5 phút trên giao diện Console):**
   - Vào **Google Cloud Console -> Credentials -> Browser API Key**: bật **Application restrictions -> Websites (HTTP referrers)**, chỉ cho phép domain Vercel của CLB + `http://localhost:*`.
   - Bật **Firebase App Check (reCAPTCHA v3)** cho Web App để ngăn script/tool ngoài trình duyệt spam read/write vào Firestore.
   - Đặt **Budget Alert / Usage Quota** trên Firebase để nhận cảnh báo ngay nếu lượt đọc tăng bất thường.
3. **Kiểm tra quyền Google Drive lưu hóa đơn & Git Repository:**
   - Đảm bảo thư mục Drive (`drive_folder_id`) **không bật "Anyone with the link"** nếu không cần thiết (hoặc chỉ bật xem cho danh sách Gmail của nhóm).
   - Kiểm tra GitHub repository đặt chế độ **Private**, không commit `.env.local`, cân nhắc xóa hoặc di chuyển file Excel dữ liệu thật [Nhom_cau_long_thu_quy.xlsx](file:///d:/Temp/2026/Antigravity/caulong-nhau/docs/reference/Nhom_cau_long_thu_quy.xlsx) ra khỏi repo nếu muốn public source.

### Giai đoạn 4 — Kiểm thử bảo mật (Verification) sau khi khóa
- Dùng trình duyệt ẩn danh (chưa login) mở URL Vercel -> bắt buộc đứng ở màn hình khóa, tab Network không tải được bất kỳ document Firestore nào.
- Đăng nhập bằng 1 Gmail **ngoài danh sách CLB** -> báo lỗi 403 / Từ chối truy cập; kiểm tra Firestore SDK trực tiếp từ console trả về `PERMISSION_DENIED`.
- Gọi trực tiếp URL GAS Web App `GET ?action=getAll` bằng `curl` -> bị từ chối, không trả về dữ liệu CLB.
- Đăng nhập bằng Gmail **thành viên trong CLB** -> xem đủ Công nợ, Lịch, Quỹ; thử gọi mutation ghi -> bị chặn ở mức `MEMBER`.

---

## 4. Các câu hỏi cần bạn quyết định trước khi tiến hành khóa

1. **Cách duyệt thành viên vào xem app:** Bạn chọn **Phương án A** *(Admin/Thủ quỹ nhập sẵn danh sách Gmail của anh em trong Cài đặt)*, hay **Phương án B** *(Anh em tự đăng nhập Google + gõ 1 Mã mời bí mật của nhóm lần đầu)*?
2. **Mức độ lộ thông tin cho thành viên thường (`MEMBER`):** Khi thành viên đã đăng nhập vào được app, họ **xem toàn bộ bảng công nợ chung & số dư quỹ để minh bạch** (như hiện tại), hay muốn ẩn bớt thông tin gì (VD: ẩn số điện thoại người khác — hiện đã tách `members_private`, còn STK ngân hàng thì giữ để hiện VietQR chuyển trả chủ chi)?
3. **Chế độ hoạt động Backend hiện tại:** CLB mình đang chạy chính bằng **Firebase** (GAS chỉ dùng để Sync Backup Sheet + AI Scan hóa đơn Drive), hay vẫn còn thành viên mở thẳng chế độ **GAS**? *(Để biết ưu tiên khóa `doGet` trên GAS song song với `firestore.rules` ngay trong Giai đoạn 1).*
