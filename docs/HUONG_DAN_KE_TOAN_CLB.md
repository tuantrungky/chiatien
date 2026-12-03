# Sổ Tay Kế Toán Quỹ CLB Cầu Lông & Ăn Nhậu (v5.1 — Cập nhật 03/12/2026)

> Tài liệu này giải thích toàn bộ quy tắc tiền đi vào, nằm ở đâu, và đi ra khỏi tài khoản Thủ quỹ trên ứng dụng **Cầu Lông & Ăn Nhậu**, viết theo ngôn ngữ đời thường để bất kỳ thành viên, Thư ký sân hoặc Thủ quỹ mới nào cũng hiểu, đối chiếu và nhập liệu chính xác ngay từ ngày đầu.

---

## 0. Phân quyền nhanh trên Web App (RBAC 3 cấp độ)

| Vai trò | Được xem gì? | Được thao tác gì? |
| :--- | :--- | :--- |
| **Thành viên (`MEMBER`)** | Xem toàn bộ module **Lịch tháng** (lịch đánh, hoạt động thực tế trong ngày, chi tiết người đi đánh / đi nhậu). | Chỉ xem, không tạo/sửa/xóa và không vào các mục Tổng quan, Công nợ, Tháng cầu, Cài đặt. |
| **Thư ký sân (`EDITOR`)** | Xem **Lịch tháng** & màn hình **Tạo/Sửa buổi**. | Toàn quyền trong Lịch tháng: lập/sửa lịch tháng, bấm **`+ Thêm nhanh`**, **Điểm danh & Ghi buổi** (cố định, cầu phát sinh, ăn nhậu), thêm khách vãng lai mới và quét hóa đơn AI. Không xóa buổi và không sửa số liệu tiền/quỹ/công nợ. |
| **Thủ quỹ (`ADMIN`)** | Xem toàn bộ 6 màn hình của hệ thống. | Toàn quyền kế toán & quản trị: 5 Quỹ CLB, Kho cầu FIFO, Phát hành/Chốt hóa đơn tháng, Đối soát gộp `1+2+3+4`, Chỉnh nợ từng người khớp Excel, Hoàn tác trong chi tiết buổi & Lịch sử thu, Biểu đồ Ngày/Tuần, Xuất Excel, Reset Go-Live, Whitelist & Sync Sheet. |

---

## 1. Tư duy cốt lõi: Mô hình "5 chiếc ví + 1 khay trung chuyển"

Hãy tưởng tượng tài khoản ngân hàng của **Thủ quỹ** giống như **một chiếc két sắt tổng**. Bên trong két sắt đó, app chia tiền làm **5 chiếc ví riêng (5 Quỹ)** và **1 khay tiền tạm giữ (Trung chuyển)** để tránh việc nhìn số dư ngân hàng rồi vô tình tiêu nhầm tiền cọc của thành viên hay tiền giữ hộ từ buổi ăn nhậu.

| STT | Tên Quỹ / Tài khoản | Ví von đời thường | Chứa những khoản tiền gì? | Mang sang tháng sau? |
| :-: | :--- | :--- | :--- | :--- |
| **1** | **Quỹ Sân tháng** (`OPERATING_FUND`) | **Ví đi chợ hàng tháng** | Tiền sân cố định tháng (`Monthly_Dues`), phí vãng lai, tiền cầu Kho thu từ buổi Đánh lẻ (`AD_HOC`), trừ tiền trả chủ sân + sân thêm giờ + hoàn dư tháng. Có checklist **"Đã trả chủ sân"** để khớp dòng tiền mặt ngay đầu tháng. | Chốt tháng có thể chuyển phần dư sang Ví #2 (**Dự phòng**) hoặc giữ `carry_in` sang tháng mới. |
| **2** | **Quỹ Dự phòng CLB** (`RESERVE_FUND`) | **Heo đất tích lũy chung** | Tiền dư chốt tháng chuyển vào, quỹ đầu kỳ, thu/chi giao lưu, bánh sinh nhật thành viên, thăm hỏi, mua quà. | **Có (cộng dồn xuyên nhiều tháng)**, không bị trừ nhầm vào tiền sân hàng tháng. |
| **3** | **Quỹ Cọc & Ký quỹ** (`DEPOSIT_FUND`) | **Hộc tủ giữ tiền cọc hộ** | (a) Thành viên nạp **tiền cọc giữ chỗ** (+tiền mặt vào TK, nhưng CLB đang *nợ* lại thành viên).<br>(b) CLB **đặt cọc chủ sân** (-tiền mặt khỏi TK, nhưng CLB có *tài sản cọc* gửi chủ sân).<br>(c) Hiển thị kèm **Dư góp cầu** (`carry_over_credits`) chờ trừ đầu tháng sau. | **Có (xuyên tháng)** tới khi hoàn cọc hoặc chủ sân trả lại cọc. |
| **4** | **Kho Cầu CLB** (`SHUTTLE_INVENTORY`) | **Tủ đựng ống cầu & tiền mua cầu** | Quản lý theo **cả Ống cầu và Cái cầu** (quy ước **10 hoặc 12 cái/ống** trong Cài đặt) và **định giá tồn kho theo từng lô FIFO** (lô giá cũ dùng hết trước lô giá mới). Đầu tháng mặc định chốt **4 ống** (có thể chỉnh). Khi buổi cố định (`MONTHLY`) hay phát sinh (`AD_HOC`) dùng **"Trong Kho cầu CLB"**, app tự trừ tồn kho. Hết cầu app sẽ cảnh báo và cho **4 cách bổ sung**. | **Có (tồn kho liên tục)**. Giá trị cầu tồn kho tính theo giá từng lô nhập FIFO là *Tài sản phi tiền mặt* của CLB. |
| **5** | **Quỹ Liên hoan / Nhậu** (`DRINKING_EVENT_FUND`) | **Phong bì quỹ tiệc tùng** | Tiền quỹ riêng cho liên hoan, tất niên, tách biệt 100% khỏi tiền sân. Phần dư/âm lẻ nhỏ của buổi Nhậu (chỉ **Admin** thấy) có thể du di bỏ qua hoặc ghi nhanh vào mục **Tiền khác** tại đây. | **Có (xuyên tháng)**. |
| **6** | **Khay Trung chuyển Thủ quỹ** (`TREASURER_CLEARING`) | **Khay tiền nhờ chuyển giúp** | Trong màn hình **Công nợ Gộp 1+2+3+4**, khi thành viên A chuyển 1 cục cho Thủ quỹ bao gồm cả phần tiền Nhậu để Thủ quỹ trả lại người ứng tiền nhậu B, phần tiền đang chờ Thủ quỹ trả/đối soát nằm ở đây. | **Tự về 0đ** ngay khi Thủ quỹ trả chủ chi và bấm **Đã đối soát**. |

---

## 2. Sơ đồ dòng tiền qua Tài khoản Thủ quỹ

```mermaid
flowchart LR
    TV["Thành viên / Khách"] -->|"1. Tiền sân tháng & Vãng lai"| Q1["Ví 1: Quỹ Sân tháng"]
    TV -->|"2. Tiền cầu Kho ở buổi Đánh lẻ"| Q1
    TV -->|"3. Nạp cọc giữ chỗ"| Q3["Ví 3: Quỹ Cọc & Ký quỹ"]
    TV -->|"4. Đóng Gộp 1+2+3+4 phần Nhậu"| K6["Khay 6: Trung chuyển Nhậu"]
    TV -->|"5. Nạp Quỹ Liên hoan"| Q5["Ví 5: Quỹ Liên hoan"]

    Q1 -->|"Chốt tháng: Cất tiền dư"| Q2["Ví 2: Quỹ Dự phòng CLB"]
    Q1 -.->|"Rút bù khi thiếu tiền sân"| Q2
    Q1 -->|"Bấm Đã trả chủ sân"| CS["Chủ sân (đầu tháng)"]
    Q3 -->|"Đặt cọc giữ sân cố định"| CS
    Q4["Ví 4: Kho Cầu CLB (FIFO)"] -->|"Mua đầu tháng (4 ống) hoặc Mua bổ sung"| SHOP["Cửa hàng cầu"]
    Q4 -.->|"Xuất cái/ống cầu cho buổi Cố định & Phát sinh"| Q1
    Q2 -->|"Bánh sinh nhật, Giao lưu"| SK["Hoạt động CLB"]
    K6 -->|"Bấm Đã đối soát trả chủ chi"| CC["Người đã ứng tiền Nhậu"]
```

---

## 3. Phương trình Vàng kiểm tra số dư Ngân hàng & Tài sản ròng

Mở **Tháng cầu -> Bảng cân đối 5 Quỹ (`TreasurerBalanceCard`)**, bạn sẽ thấy ô lớn trên cùng: **"Số dư kỳ vọng TK Ngân hàng Thủ quỹ"**.

$$\text{Số dư TK Ngân hàng kỳ vọng} = \text{Ví 1 (Tiền mặt sân)} + \text{Ví 2 (Dự phòng)} + \text{Ví 3 (Dòng tiền cọc)} + \text{Ví 4 (Tiền mặt kho cầu)} + \text{Ví 5 (Liên hoan)} + \text{Khay 6 (Trung chuyển Nhậu)}$$

> [!IMPORTANT]
> **Quy tắc chống trừ trùng tiền mua cầu đầu tháng (Chính sách #1):**
> - Đầu tháng khi Thủ quỹ chuyển trả tiền thuê sân cho chủ sân (kèm giờ đánh thêm tháng trước), bấm nút **"Đã trả chủ sân"** -> Ví 1 (`operatingCashBalance`) trừ đúng tiền thuê sân đã trả.
> - Khi Thủ quỹ mua cầu đầu tháng (mặc định **4 ống**, hoặc theo số ống đã chốt trên hóa đơn), bấm nút **"Đã mua cầu vào Kho"** -> app tự tạo phiếu nhập Kho cầu `SHUTTLE_INVENTORY` (cộng `số ống × 10 hoặc 12 cái` thành 1 lô FIFO mới vào tồn kho và trừ tiền mặt tại Ví 4). Phần tiền cầu đó **không bị trừ lại lần thứ 2** ở Ví 1!
> - Mở app Ngân hàng trên điện thoại: **Số dư Ngân hàng thật** phải khớp với **Số dư kỳ vọng TK Ngân hàng Thủ quỹ** trên web app.

### Công thức Tài sản ròng thực của CLB

$$\text{Tài sản ròng thực CLB} = \text{Số dư TK Ngân hàng} + \text{Công nợ phải thu} + \text{Cọc đang gửi chủ sân} + \text{Giá trị cầu tồn kho (FIFO)} - \text{Nợ cọc thành viên} - \text{Dư góp cầu chờ trừ} - \text{Tiền nhậu giữ hộ}$$

---

## 4. Chính sách Quy ước & Quản lý Kho cầu CLB (FIFO)

1. **Đơn vị kép Ống & Cái:** Trong **Cài đặt -> Cấu hình CLB**, Admin chọn **1 ống = 12 cái** (hoặc **10 cái** tùy loại cầu CLB hay đánh). Toàn app (Kho cầu, Phát hành hóa đơn, Tạo buổi, Chi tiết buổi) tự động quy đổi và hiển thị đồng thời cả hai (VD: `4 ống 2 cái (50 cái)`).
2. **Định giá tồn kho theo lô nhập FIFO:** Khi mua thêm cầu với giá mới (VD: lô cũ `240.000đ/ống` còn 2 ống, nhập thêm lô mới `310.000đ/ống` x 6 ống), hệ thống tính giá trị tồn kho **đúng theo giá từng lô nhập theo thứ tự Nhập trước – Xuất trước (FIFO)**: xuất hết 2 ống `240k` rồi mới trừ tiếp sang lô `310k`. Nếu xuất vượt quá số cái còn trong kho, phần âm tự quy đổi theo giá mặc định hiện tại.
3. **Chốt Kho cầu đầu tháng mặc định 4 ống + Tách Người cũ / Người mới:** Khi mở form **Phát hành hóa đơn tháng** cho tháng mới, ô **Số ống cầu** mặc định là **4 ống** (có thể tăng/giảm tùy ý). Ngoài ra có thể đánh dấu **Người mới** để miễn phần `carryIn` và `prevOvertime` tháng cũ cho thành viên mới vào.
4. **Điểm danh & tích số lượng cầu cho cả buổi Cố định và Phát sinh:**
   - Khi tạo/sửa buổi cầu lông (**Cố định `MONTHLY`** lẫn **Phát sinh `AD_HOC`**), **Editor hoặc Admin** chọn đơn vị nhập (**Cái** hoặc **Ống**) và chọn nguồn cầu:
     - **Trong Kho cầu CLB (`CLUB_FUND`)**: tự động trừ số cái vào tồn kho FIFO của Kho cầu; nếu là buổi Phát sinh, tiền cầu chảy về Quỹ CLB (không trả nhầm vào túi người ứng tiền sân).
     - **Mua ngoài (`PAYER`)**: không trừ tồn kho của CLB (buổi Phát sinh sẽ hoàn lại cho người đã mua cầu).
5. **Cảnh báo hết cầu & 4 cách thức bổ sung Kho cầu:**
   - Khi tồn kho $\le 0$ hoặc ít hơn số cầu sắp đánh, hệ thống bật cảnh báo đỏ tại **Bảng cân đối 5 Quỹ** và ngay trên màn hình **Tạo buổi**.
   - Bấm **Bổ sung Kho cầu (`ShuttleRestockModal`)**, Admin có **4 lựa chọn**:
     1. **Mua từ Quỹ CLB:** Thủ quỹ lấy tiền quỹ đi mua (nhập theo Ống hoặc Cái lẻ) -> tăng tồn kho FIFO, trừ tiền mặt Ví 4.
     2. **Thành viên góp cầu (trừ đầu tháng sau):** Thành viên đóng góp ống cầu trước, app cộng ngay số cái vào tồn kho FIFO và tự động trừ tiền vào hóa đơn tháng tới của người góp.
     3. **Thành viên mua hộ (Quỹ hoàn tiền ngay):** Thành viên mua giúp ngoài đường rồi Quỹ hoàn tiền lại -> tăng tồn kho FIFO, trừ tiền hoàn ở Ví 1.
     4. **Kiểm kê / Bổ sung tay (`0đ`):** Điều chỉnh cộng/trừ số cái khi đếm thực tế trong tủ khác sổ.
6. **Quy tắc tiền lẻ làm tròn lên (`ceil`, mặc định `1.000đ`):**
   - **Chính sách #4:** Phần tiền lẻ dư vài nghìn do làm tròn `ceil` ở buổi Đánh lẻ (`AD_HOC`) được **trả cho người đứng ra thanh toán hộ**; khi phát hành hóa đơn tháng, app vẫn dùng làm tròn `ceil` theo quy ước.
7. **Quy tắc chênh lệch nhỏ của buổi Ăn nhậu (`DRINKING`):**
   - **Chính sách #6:** Khoản dư/âm nhỏ do làm tròn khi chia tiền nhậu **chỉ Admin mới nhìn thấy** (hiển thị trong chi tiết buổi và trên Thẻ Quỹ Liên hoan). Admin có thể du di bỏ qua hoặc bấm **"+ Dư/Âm nhậu"** để ghi nhanh phần **Dư (+)** hoặc **Âm (−)** vào Ví 5.

---

## 5. Giải thích chi tiết Công nợ, Chỉnh sửa khớp Excel & Đối soát gộp (`1 + 2 + 3 + 4`)

Khi mở menu **Công nợ** trên App (dành cho **Admin / Thủ quỹ**), bạn sẽ thấy **4 tab rõ ràng**:
1. **`Công nợ`**: Xem & nhắc nợ từng khoản lẻ theo 3 khung `[1+2] Cầu lông`, `[3] Ăn nhậu`, `[4] Quỹ khác / Nợ lẻ`, kèm nút **Quản lý nợ từng người** (`MemberDebtManagerModal`) để đối chiếu & chỉnh khớp với Excel thủ quỹ.
2. **`Đối soát gộp (1+2+3+4)`**: Gom tất cả 4 nhóm khoản nợ của mỗi thành viên (và tự gộp thêm người được đóng hộ nếu có ghép cặp đôi) thành **1 con số thực chuyển cuối cùng + 1 mã VietQR**.
3. **`Lịch sử đóng tiền`**: Toàn bộ lịch sử tiền đã thu — từ **Tiền cầu cố định đầu tháng** (`paidMonthlyDues`), danh sách giao dịch **Settlements** (`Cầu lông` / `Ăn nhậu` / `Quỹ khác`, không bị cắt 30 dòng), cho tới **Khoản nợ tùy chỉnh đã gạch** — cho phép **Sửa trực tiếp số tiền / ngày đóng / ghi chú** hoặc **Hoàn tác** ngay tại chỗ.
4. **`Lịch sử buổi`**: Lọc theo trạng thái `Tất cả` / `Còn nợ` / `Đã đủ`, mở chi tiết từng buổi và bấm **Hoàn tác** ngay trên từng người đã đóng mà **không cần chuyển qua lại tab Lịch sử đóng tiền** (hệ thống tự phân biệt khoản đã đối soát `settlement_id` với khoản đóng ngay tại buổi `paidImmediately`).

### 5.1. Ý nghĩa 4 con số `1`, `2`, `3`, `4`

| Ký hiệu | Tên nguồn nợ | Gồm những khoản nào? | Bình thường chuyển cho ai? |
| :-: | :--- | :--- | :--- |
| **`[1]`** | **Cầu lông tháng (Cố định)** | Tiền chia đầu tháng từ Hóa đơn tháng (`Monthly_Dues`) cho thành viên cố định (`MAIN`). | **Thủ quỹ CLB** (vào *Ví 1: Quỹ Sân tháng*). |
| **`[2]`** | **Vãng lai & Đánh lẻ phát sinh** | Gồm 2 phần:<br>• Khách vãng lai (`GUEST`) đánh ké các buổi cố định.<br>• Tiền chia các buổi cầu đánh lẻ phát sinh (`AD_HOC`). | • Khách vãng lai / Cầu Kho CLB -> **Thủ quỹ CLB**.<br>• Sân + cầu mua ngoài ở buổi Phát sinh -> **Người đã ứng tiền buổi đó**. |
| **`[3]`** | **Ăn nhậu** | Tiền ăn nhậu các buổi chưa thanh toán (`DRINKING`), tự động **cấn trừ chéo** giữa nhiều buổi nhậu, các món đã ứng/góp (hỗ trợ người trả hộ không ăn). | **Người ứng tiền nhậu** (nếu trả lẻ ở tab Công nợ) hoặc **qua Thủ quỹ** (nếu trả gộp). |
| **`[4]`** | **Quỹ khác / Nợ lẻ (`Manual_Debts`)** | Các khoản nhập tay để **khớp với Excel thủ quỹ**: dư nợ đầu kỳ, tiền phạt, bù quỹ cũ, hoàn tiền quỹ... Gán được theo **ngày**, **Quỹ CLB (1 trong 5 quỹ)** hoặc **nợ giữa 2 thành viên** (`Phải trả` / `Được nhận`). | **Thủ quỹ CLB** (vào đúng Ví đã chọn) hoặc **Thành viên còn lại**. *Không cộng ảo vào tiền mặt khi chưa thu.* |

> [!TIP]
> **Nguyên tắc chống chồng chéo với Excel thủ quỹ (`MemberDebtManagerModal`):**
> - Nếu khoản nợ đã có trong hệ thống ở mục **`[1]`**, **`[2]`** hoặc **`[3]`** nhưng lệch số tiền / ngày / người thu: bấm nút **Chỉnh nợ** (biểu tượng bút chì bên cạnh tên thành viên) để **sửa thẳng** trên dòng `[1]`, `[2]`, `[3]` đó (hoặc vào mục **Đã đóng của thành viên này** ở dưới cùng hộp thoại để sửa/hoàn tác khoản đã thu), **không tạo thêm dòng `[4]`** tránh tính trùng!
> - Chỉ tạo khoản mới ở mục **`[4]` Quỹ khác / Nợ lẻ** cho các khoản **chưa hề nằm trong `[1]–[3]`** (như dư nợ đầu kỳ chuyển từ file Excel cũ, tiền phạt, bù quỹ); hộp thoại sẽ tự bật **cảnh báo trùng** nếu thành viên đó đã có khoản cùng ngày hoặc cùng số tiền ở `[1]–[3]`.

### 5.2. Khi nào dùng Tab `Công nợ` vs Tab `Đối soát (1+2+3+4)`?

- **Dùng Tab `Công nợ`:** Khi cần thu/nhắc từng khoản nhỏ ngay sau mỗi buổi (VD: thu ngay tiền vãng lai, thu tiền buổi đánh lẻ, hoặc ai muốn chuyển khoản trực tiếp cho người ứng tiền nhậu không qua Thủ quỹ).
- **Dùng Tab `Đối soát gộp (1+2+3+4)`:** Vào **đầu tháng / cuối tháng**, khi mỗi người vừa nợ tiền sân tháng (`[1]`), vừa đánh lẻ hoặc dẫn khách (`[2]`), vừa đi nhậu (`[3]` — có thể đang *nợ* hoặc đang *được nhận lại*), lại vừa có dư nợ cũ hoặc hoàn tiền ở mục `[4]`. Tab này **cộng đại số `1 + 2 + 3 + 4`** qua Thủ quỹ (và **gộp luôn cặp đôi** nếu đã ghép cặp trong *Cài đặt -> Thành viên*) thành **duy nhất 1 số tiền + 1 mã VietQR**!

### 5.3. Ví dụ thực tế cách App tính `Đối soát (1+2+3+4)`

Giả sử cuối tháng anh **Minh** có 4 khoản đang mở như sau:
1. **`[1]` Cầu tháng:** Nợ tiền sân tháng cố định = **`+400.000đ`** (phải đóng cho Thủ quỹ).
2. **`[2]` Vãng lai & Phát sinh:** Đánh thêm 1 buổi phát sinh = **`+60.000đ`** (tiền cầu trong Kho CLB -> về Quỹ CLB).
3. **`[3]` Ăn nhậu:** Tuần trước anh Minh đứng ra trả hộ cả bàn nhậu, sau khi cấn trừ các buổi khác anh Minh đang được nhóm nhậu hoàn lại = **`-150.000đ`** (âm tức là được nhận về).
4. **`[4]` Quỹ khác / Nợ lẻ:** Dư nợ tiền quỹ đầu kỳ từ Excel = **`+40.000đ`** (về *Ví 2: Dự phòng CLB*).

-> Trên bảng **Đối soát (1+2+3+4)**, App tính dòng của anh Minh:
$$\text{Thực chuyển} = 400.000 + 60.000 + (-150.000) + 40.000 = \mathbf{350.000\text{đ}}$$

**Chuyện gì xảy ra phía sau sổ sách để không bị lệch Quỹ cầu?**
1. Anh Minh chỉ cần quét **1 mã VietQR** chuyển đúng **`350.000đ`** cho Thủ quỹ.
2. Thủ quỹ bấm **Xác nhận Đã thu**: App hạch toán đủ **`400.000đ` (`[1]`) + `60.000đ` (`[2]`)** vào **Quỹ Sân**, **`40.000đ` (`[4]`)** vào **Quỹ Dự phòng**; phần chênh lệch `-150.000đ` của anh Minh được bù trừ bởi **Khay 6 (Trung chuyển Nhậu)** — tức là người khác nợ tiền nhậu đóng vào Khay 6 qua Thủ quỹ sẽ gánh hộ `150.000đ` đó cho anh Minh!
3. Nếu anh Minh có ghép cặp đôi với chị **Lan** (ví dụ chị Lan nợ `[1] = 350.000đ`), bật **"Gộp cặp đôi"** sẽ cộng cả hai thành **1 dòng chuyển khoản duy nhất** (`350k + 350k = 700k`) cho Thủ quỹ.

---

## 6. Bảng tra cứu nhanh 18 tình huống nhập liệu phổ biến

| # | Tình huống thực tế | Vào màn hình nào? | Chọn Quỹ / Nút nào? | Tác động Tiền & Kho |
| :-: | :--- | :--- | :--- | :--- |
| **1** | **Phát hành hóa đơn đầu tháng (mặc định 4 ống cầu)** | **Tháng cầu** -> `Phát hành hóa đơn tháng` | Nhập tiền sân + thêm giờ T.trước + số ống cầu (mặc định 4 ống) + chọn Người mới nếu có | Tạo công nợ `Monthly_Dues` cho từng thành viên `MAIN`. |
| **2** | **Chuyển trả tiền thuê sân đầu tháng cho chủ sân** | **Tháng cầu** -> Card Hóa đơn tháng | Bấm nút **Đánh dấu: Đã trả chủ sân** | Ví 1 (Tiền mặt) trừ đúng số tiền sân đã trả chủ sân -> khớp sao kê ngân hàng. |
| **3** | **Mua 4 ống cầu đầu tháng cất vào tủ CLB** | **Tháng cầu** -> Card Hóa đơn tháng | Bấm nút **Đã mua cầu vào Kho** | Ví 4 trừ tiền mua 4 ống & Kho nhập thêm 1 lô FIFO (`+48` hoặc `+40 cái`), không trừ 2 lần. |
| **4** | **Kho cầu báo hết — cần mua bổ sung giữa tháng** | **Tháng cầu** -> nút **Bổ sung Kho cầu** | Chọn 1 trong 4 cách (Quỹ mua / Thành viên góp / Mua hộ / Kiểm kê) | Tồn kho tăng lô FIFO mới và ghi nhận dòng tiền tương ứng. |
| **5** | **Điểm danh buổi Cố định (`MONTHLY`), dùng cầu Kho** | **Lịch / `+ Thêm nhanh` -> Cố định** | Nhập số cầu (`Cái` hoặc `Ống`) · Chọn **Trong Kho cầu** *(Editor/Admin)* | Không tăng tiền buổi của thành viên, nhưng tồn kho tự trừ theo FIFO. |
| **6** | **Điểm danh buổi Phát sinh (`AD_HOC`), dùng cầu Kho** | **Lịch / `+ Thêm nhanh` -> Phát sinh** | Nhập tiền sân + Người ứng · Nguồn cầu: **Trong Kho cầu CLB** *(Editor/Admin)* | Chủ chi sân chỉ nhận phần sân; tiền cầu về Quỹ CLB & Kho tự trừ FIFO. |
| **7** | **Đánh lẻ sân miễn phí (`0đ` sân), xài cầu trong Kho** | **Lịch / `+ Thêm nhanh` -> Phát sinh** | Tiền sân: `0đ` · Nguồn cầu: **Trong Kho cầu CLB** | App khóa Người thu = Thủ quỹ, **không ai miễn phí**, toàn bộ chảy về Quỹ CLB. |
| **8** | **Chốt tháng có dư 283.000đ muốn cất vào Quỹ Dự phòng** | **Tháng cầu** -> nút `Chốt tháng` | Chọn **Kết chuyển sang Quỹ Dự phòng** (`283.000đ`) | Ví 1 về `0đ` (tháng sau không bị trừ nhầm), Ví 2 tăng `+283.000đ`. |
| **9** | **Mua bánh sinh nhật thành viên từ quỹ (150.000đ)** | **Tháng cầu** -> `Sổ Thu / Chi 5 Quỹ CLB` | **Chi (-)** · Quỹ **2. Dự phòng** · `Quà / Sinh nhật CLB` | Ví 2 giảm `-150.000đ`, hoàn toàn không ảnh hưởng tiền sân hàng tháng. |
| **10** | **Thành viên nạp 300.000đ tiền cọc giữ chỗ** | **Tháng cầu** -> `Sổ Thu / Chi 5 Quỹ CLB` | **Thu (+)** · Quỹ **3. Cọc & Ký quỹ** · `Thành viên nạp cọc` · Chọn Tên | TK Ngân hàng `+300.000đ`, Nợ cọc TV tăng `+300.000đ`. |
| **11** | **CLB đặt cọc 1.000.000đ giữ sân với chủ sân** | **Tháng cầu** -> `Sổ Thu / Chi 5 Quỹ CLB` | **Chi (-)** · Quỹ **3. Cọc & Ký quỹ** · `Đặt cọc giữ sân` | TK Ngân hàng `-1.000.000đ`, Tài sản cọc sân tăng `+1.000.000đ`. |
| **12** | **Ghi nhận chênh lệch dư/âm nhỏ buổi Nhậu (chỉ Admin)** | **Tháng cầu** -> Card **5. Quỹ Liên hoan** | Bấm **+ Dư/Âm nhậu** -> chọn Tăng (`+`) hoặc Giảm (`−`) | Chỉ Admin thấy bút toán này; tách biệt 100% khỏi tiền cầu. |
| **13** | **Kiểm kê tủ thấy thiếu 2 quả cầu hỏng** | **Tháng cầu** -> `Bổ sung Kho cầu` (Tab 4) | Số tiền: `0đ` · Số cái điều chỉnh: `-2` | TK Ngân hàng giữ nguyên, tồn kho giảm `-2 cái`. |
| **14** | **Đối soát gộp `1+2+3+4` (sân + đánh lẻ + nhậu + nợ lẻ)** | **Công nợ -> Đối soát (1+2+3+4)** | Bấm **Xác nhận Thu**, trả chủ chi xong bấm **Đã đối soát** | Khay 6 (Trung chuyển Nhậu) tự động quay về `0đ`. |
| **15** | **Chỉnh sửa từng người nợ tiền gì / thêm dư nợ Excel cũ** | **Công nợ** -> nút **Chỉnh nợ** *(hoặc `+ Nợ lẻ / Điều chỉnh`)* | Sửa trực tiếp `[1]–[3]` hoặc tạo mục `[4]` chọn Quỹ / Chủ nợ / Ngày | Khớp 100% với sổ Excel; khoản `[4]` chưa thu không cộng ảo vào tiền mặt. |
| **16** | **Sửa hoặc Hoàn tác tiền cầu cố định đầu tháng đã đóng** | **Công nợ -> `Lịch sử đóng tiền`** *(hoặc trong modal **Chỉnh nợ** -> Đã đóng)* | Bấm **Sửa** (đổi số tiền/ngày đóng/ghi chú) hoặc **Hoàn tác** | Trả `Monthly_Due` về chưa đóng (hoặc cập nhật lại số tiền thực thu). |
| **17** | **Hoàn tác nhanh 1 khoản vừa bấm thu nhầm ngay trong chi tiết buổi** | **Lịch sử buổi / Lịch tháng / Tổng quan** -> mở chi tiết buổi | Bấm **Hoàn tác** cạnh dòng người đã đóng *(kể cả thu ngay tại buổi)* | Hủy `Settlement` hoặc mở lại `Attendance` (`is_paid = false`) tại chỗ, không cần đổi tab. |
| **18** | **Xuất báo cáo Excel đối chiếu hoặc Reset sổ Go-Live** | **Cài đặt** *(hoặc nút Xuất Excel trên thanh công cụ)* | **Xuất Excel** (8 sheet CLB / 3 sheet cá nhân) hoặc **Reset sổ kế toán** | Xuất file `.xlsx` công thức thật; Reset Go-Live xóa dữ liệu thử nghiệm giữ Thành viên & Cài đặt. |

---

## 7. 6 Ví dụ thực tiễn bằng số liệu

### Ví dụ 1: Đầu tháng phát hành hóa đơn 4 ống cầu + Trả chủ sân + Mua cầu vào Kho (Chính sách #1 & #2)
- **Tình huống:** Đầu tháng 12, CLB cài quy ước **12 cái/ống** (`25.000đ/cái` = `300.000đ/ống`). Hóa đơn chủ sân: tiền sân **2.000.000đ**, tiền thêm giờ tháng trước **200.000đ**, chốt mua **4 ống cầu** (`1.200.000đ`) -> Tổng cần thu cả tháng là **3.400.000đ** chia cho 10 thành viên MAIN (`340.000đ/người`).
- **Thao tác từng bước & số dư:**
  1. Bấm **Phát hành hóa đơn tháng** (số ống mặc định tự điền `4 ống = 48 cái`). Khi chưa ai đóng và chưa trả ai: TK Ngân hàng kỳ vọng = `0đ`, Công nợ phải thu = `3.400.000đ`.
  2. Chiều hôm đó 10 thành viên chuyển khoản đủ `3.400.000đ` -> TK Ngân hàng = `+3.400.000đ`.
  3. Thủ quỹ chuyển khoản trả chủ sân `2.200.000đ` rồi bấm **"Đánh dấu: Đã trả chủ sân"** -> Ví 1 còn `+1.200.000đ`, TK Ngân hàng kỳ vọng = `+1.200.000đ`.
  4. Thủ quỹ đi mua 4 ống cầu hết `1.200.000đ` rồi bấm **"Đã mua cầu vào Kho"** -> Ví 4 trừ `-1.200.000đ` và Kho cầu tăng **+4 ống (48 cái, giá trị 1.200.000đ)**.
  5. Tổng cộng: TK Ngân hàng kỳ vọng = `+1.200.000 (Ví 1) - 1.200.000 (Ví 4) = 0đ` -> **Khớp chính xác tuyệt đối với sao kê ngân hàng, không bao giờ bị trừ 2 lần kể cả trước và sau khi Chốt tháng!**

### Ví dụ 2: Buổi Đánh lẻ Hưng Phú & tiền lẻ làm tròn (Chính sách #4)
- **Tình huống A (chia chẵn):** Ngày 31/10, 5 người đánh lẻ sân Hưng Phú. **Anh Chung** ứng `110.000đ` tiền sân + lấy `3 cái` cầu từ **Kho cầu CLB** (`75.000đ`) = `185.000đ / 5 = 37.000đ/người`.
  - Kết quả: Kho tự trừ `-3 cái` (theo lô FIFO); anh Chung chỉ nhận lại `110.000 - 37.000 = 73.000đ`; phần `75.000đ` chảy về **Ví 1 (Quỹ Sân tháng)**.
- **Tình huống B (có tiền lẻ làm tròn `ceil`):** Nếu anh Chung ứng `100.000đ` sân + `75.000đ` cầu Kho cho 4 người = `175.000đ / 4 = 43.750đ` -> làm tròn lên `44.000đ/người` (tổng thu `4 × 44.000 = 176.000đ`, **dư lẻ +1.000đ**).
  - Theo **Chính sách #4**, `+1.000đ` làm tròn thuộc về **anh Chung (người đứng ra thanh toán hộ)**: anh Chung nhận lại `(100.000 - 44.000) + 1.000 = 57.000đ`; Quỹ CLB thu đúng giá trị cầu `75.000đ`. Tổng `57k + 75k + 44k = 176k` cân bằng 100%!

### Ví dụ 3: Buổi Đánh lẻ Sân miễn phí 29/11 (`0đ` sân, chỉ dùng cầu trong Kho CLB)
- **Tình huống:** Được miễn phí sân (`0đ`), 9 người vào đánh hết `10 cái` cầu Kho (`250.000đ`).
- **Kết quả:** `250.000 / 9 = 27.777đ -> 28.000đ/người`. App tự khóa **Người thu = Thủ quỹ**, **không ai được miễn phí**, cả 9 người đóng `28.000đ` cho Thủ quỹ. Kho cầu tự trừ `-10 cái`. Trước khi mọi người chuyển khoản, tiền mặt ngân hàng Thủ quỹ vẫn là `0đ` (nằm ở Công nợ phải thu); khi có người đóng tiền, tiền mặt mới tăng lên.

### Ví dụ 4: Chốt tháng 11 dư `283.000đ` chuyển sang Quỹ Dự phòng CLB
- Cuối tháng 11, Quỹ Sân dư `283.000đ`. Bấm **Chốt tháng** và chuyển `283.000đ` sang **Quỹ Dự phòng CLB** -> `carry_out` về `0đ` (tháng 12 không bị trừ nhầm), Ví 2 tăng `+283.000đ`, số dư TK Ngân hàng giữ nguyên.

### Ví dụ 5: Thành viên cọc tiền + Đặt cọc chủ sân (`DEPOSIT_FUND`)
- Minh nạp `300.000đ` cọc giữ chỗ (chọn tên Minh) và CLB chuyển `1.000.000đ` cọc chủ sân -> Tiền mặt Quỹ Cọc = `-700.000đ`, Nợ cọc TV = `300.000đ`, Tài sản cọc sân = `1.000.000đ`. Tài sản ròng thực CLB cân bằng = `0đ`, không bị lỗ giả hay lãi giả.

### Ví dụ 6: Buổi Ăn nhậu + Bù trừ Gộp `1+2+3+4` & Chênh lệch nhỏ (Chính sách #6)
- Trong Gộp `1+2+3+4`, Hà đóng `500k` sân + `200k` nhậu cho Thủ quỹ (`700k`), còn Chung ứng `200k` nhậu sẽ được cấn trừ vào tiền sân. Trong thời gian chờ Thủ quỹ hoàn/đối soát phần nhậu, `200k` nằm tạm ở **Khay 6 (Trung chuyển Nhậu)** để Thủ quỹ không tưởng nhầm là tiền sân; bấm **Đã đối soát** thì Khay 6 về `0đ`.
- Nếu cuối buổi nhậu có khoản dư/âm vài nghìn do làm tròn (VD: `+3.000đ`), Admin nhìn thấy trong chi tiết buổi và có thể du di hoặc bấm **+ Dư/Âm nhậu** trên Ví 5 để ghi sổ (thành viên thường & Editor không thấy).

---

## 8. Quy trình vận hành hàng tháng cho Thủ quỹ & Thư ký sân

| Thời điểm | Checklist thao tác nhanh |
| :--- | :--- |
| **Đầu tháng (Ngày 1–5)** | 1. **Admin:** Vào **Tháng cầu -> Phát hành hóa đơn tháng** (kiểm tra danh sách `MAIN`, đánh dấu **Người mới** nếu có, giờ thêm tháng trước, số ống cầu mặc định 4 ống, trừ góp cầu tháng trước).<br>2. Trả tiền sân cho chủ sân rồi bấm **Đã trả chủ sân**; đi mua cầu đầu tháng xong bấm **Đã mua cầu vào Kho**.<br>3. Sang **Công nợ -> Đối soát (1+2+3+4)**, dùng **Chỉnh nợ** (nếu cần điều chỉnh khớp Excel) rồi copy tin nhắn Zalo + VietQR gửi nhóm. |
| **Trong tháng (Sau mỗi buổi)** | 1. **Editor hoặc Admin:** Tạo buổi bằng **`+ Thêm nhanh`** hoặc trực tiếp trên **Lịch tháng**: nhập số cầu theo **Cái** hoặc **Ống** và chọn **Trong Kho cầu** / **Mua ngoài** cho cả buổi Cố định lẫn Phát sinh; ghi buổi Ăn nhậu nếu có.<br>2. **Admin:** Nếu thấy cảnh báo **Kho cầu hết**, bấm **Bổ sung Kho cầu** và chọn 1 trong 4 cách nạp lại kho.<br>3. **Admin:** Khi nhận tiền chuyển khoản, bấm xác nhận thu ở tab **Công nợ**; nếu bấm nhầm có thể bấm **Hoàn tác** ngay trong **Chi tiết buổi** hoặc tab **Lịch sử đóng tiền**. |
| **Cuối tháng (Ngày 28–2)** | 1. **Admin:** Đánh dấu **Đã đối soát** các khoản nhậu đang treo để **Khay 6** về `0đ`.<br>2. Đối chiếu **Số dư kỳ vọng TK Ngân hàng Thủ quỹ** với sao kê app Ngân hàng và xem **Biểu đồ Ngày / Tuần** trên Tổng quan.<br>3. Bấm **Chốt tháng**: chuyển phần dư (nếu có) sang **Quỹ Dự phòng CLB**.<br>4. Bấm **Xuất Excel (8 sheet CLB)** để lưu file đối chiếu cuối tháng (và có thể bấm **Push: Firebase → Google Sheet** trong Cài đặt để sao lưu định kỳ). |
