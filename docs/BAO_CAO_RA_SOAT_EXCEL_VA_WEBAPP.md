# Báo cáo Rà soát Excel Thủ quỹ & Webapp Cầu lông Ăn nhậu

> **Ngày lập:** 01/12/2026 *(Cập nhật trạng thái Webapp: **03/12/2026 — v5.1**)*  
> **Phạm vi:** Rà soát file `docs/reference/Nhom_cau_long_thu_quy.xlsx` và đối chiếu với logic Webapp.

> [!NOTE]
> **Cập nhật 03/12/2026 (v4.3–v5.1):** Hai lỗi tính tiền trên Webapp nêu tại **Phần 4** bên dưới (*Cầu Quỹ nhóm trong buổi đánh lẻ `AD_HOC`* và *Người ứng tiền nhậu không tham gia ăn*) **đã được sửa và kiểm thử hoàn tất** trong mã nguồn. Ngoài ra Webapp đã bổ sung đầy đủ **Quản lý 5 Quỹ & Kho cầu FIFO**, **Quản lý công nợ khớp Excel (`Manual_Debts` & sửa trực tiếp `[1]–[3]`)**, **Đối soát gộp `1+2+3+4`**, **Lịch sử đóng tiền & Hoàn tác trực tiếp trong chi tiết buổi**, và **Xuất Excel 8 sheet CLB / 3 sheet cá nhân**. Các mục kiểm tra nội bộ trong file Excel ở Phần 2 & Phần 3 được giữ nguyên để Thủ quỹ đối chiếu sổ cũ.

---

## Tóm tắt 1 phút (Đọc trước khi đi sâu)

- **Trên Webapp (tới v5.1):** Đã hoàn tất cả Đợt 1 (tách Người cũ/mới, Sổ Thu/Chi 5 Quỹ, Cầu Kho CLB/FIFO, Tiền mặt thực có, hoàn cầu từ Quỹ), Đợt 3 (gán cặp đôi `billing_payer_id`, bảng Đối soát gộp `1+2+3+4` qua Thủ quỹ), sửa xong 2 lỗi ở Phần 4, và bổ sung chỉnh nợ từng thành viên khớp Excel (`MemberDebtManagerModal`) + hoàn tác trực tiếp trong chi tiết buổi.
- **Trong file Excel (`Nhom_cau_long_thu_quy.xlsx`):** Đã kiểm tra toàn bộ công thức từ Tháng 1 đến Tháng 12 — phát hiện một số ô bị gõ nhầm công thức, bỏ sót dòng thu, và **3 người lệch tổng tay ~`112.610đ` ở bảng `1+2+3` cuối tháng 11**.

---

## Phần 1 — Bản đồ thao tác trên Webapp (Cập nhật v5.1)

| Bạn muốn làm gì | Vào Tab nào | Bấm nút / Xem chỗ nào |
| :--- | :--- | :--- |
| **1. Chia riêng Người cũ & Người mới** | **Tháng cầu** | Bấm **`Phát hành hóa đơn tháng`** *(hoặc `Sửa / Chia lại tháng`)* → bấm **`Gợi ý người mới`** hoặc gạt nút **`Cũ` / `Mới`** từng người |
| **2. Hoàn tiền góp cầu ngay từ Quỹ** | **Tháng cầu** | Mục góp cầu / **Bổ sung Kho cầu** → chọn **`Thành viên mua hộ (Quỹ hoàn tiền ngay)`** hoặc **`Đã hoàn tiền từ Quỹ`** (không trừ sang tháng sau) |
| **3. Ghi khoản Thu/Chi 5 Quỹ CLB** *(dự phòng, cọc, kho cầu FIFO, liên hoan)* | **Tháng cầu** | **Bảng cân đối 5 Quỹ (`TreasurerBalanceCard`)** → **`Sổ Thu / Chi 5 Quỹ CLB`** / **`Chuyển quỹ`** / **`Bổ sung Kho cầu`** |
| **4. Xem Số dư kỳ vọng TK Ngân hàng & Tiền mặt** | **Tháng cầu** | Ô tổng kết trên cùng trong **Bảng cân đối 5 Quỹ** đối chiếu trực tiếp với app Ngân hàng Thủ quỹ |
| **5. Nhập buổi đánh lẻ dùng Cầu Kho CLB** | Nút **`+ Thêm nhanh`** / **Lịch** → **Cầu lông** | Chọn **`Buổi cầu phát sinh (ngoài lịch cố định)`** → phần Nguồn cầu chọn **`Trong Kho cầu CLB`** *(tự trừ FIFO, `0đ` sân tự thu về Thủ quỹ)* |
| **6. Người trả hộ nhậu không tham gia ăn** | Nút **`+ Thêm nhanh`** / **Ghi buổi** → **Ăn nhậu** | Nhập **Người góp / Trả tiền (`Session_Items`)** riêng, chỉ tick người ăn trong danh sách tham gia → người không ăn `= 0đ` và nhận lại 100% |
| **7. Gán cặp đôi / Người đóng hộ** *(VD: Vũ đóng hộ Hà)* | **Cài đặt** → **Thành viên** | Bấm **Sửa** thành viên phụ → chọn mục **`Gộp thanh toán / Người đóng hộ (cặp đôi)`**; danh sách hiện nhãn `Gộp qua: ...` |
| **8. Đối soát gộp cuối tháng (`1+2+3+4`)** | **Công nợ** | Chọn tab **`Đối soát gộp (1+2+3+4)`** → xem VietQR gộp, **`Copy Zalo bảng 1+2+3+4`**, hoặc Admin bấm **`Xác nhận đã đối soát`** |
| **9. Chỉnh sửa công nợ khớp Excel thủ quỹ** | **Công nợ** | Bấm nút **`Chỉnh nợ`** ở từng thành viên *(hoặc `+ Nợ lẻ / Điều chỉnh`)* để sửa mục `[1]–[3]` hoặc tạo mục `[4]` Quỹ khác / Nợ lẻ |
| **10. Sửa/Hoàn tác tiền đã thu (không cần đổi tab)** | **Lịch sử đóng tiền** hoặc **Lịch sử buổi** | Tab **`Lịch sử đóng tiền`** sửa/hoàn tác cầu tháng đầu tháng; hoặc mở **Chi tiết buổi** bấm **`Hoàn tác`** trực tiếp cạnh từng người đã đóng |
| **11. Xuất Excel đối chiếu với thủ quỹ** | Thanh công cụ Admin / **Cài đặt** | Bấm **`Xuất Excel`** → chọn **Tổng hợp CLB (8 Sheet)** hoặc **Sao kê 1 thành viên (3 Sheet)** |

---

## Phần 2 — Việc cần kiểm tra lại trong File Excel (Ưu tiên Tháng 11 & 12)

| Mục / Ô Excel | File đang ghi | Vấn đề | Cần chốt / sửa gì |
| :--- | :--- | :--- | :--- |
| **`Tong hop!R84:R87`** *(Quỹ Tháng 12)* | `THU` = `2.463.000đ` *(gồm dư T11 `283k` + thu 6 hộp cầu `1.860k` + giao lưu `320k`)*; **`CHI` = `0đ`** | Đã cộng tiền thu 6 hộp cầu T12 vào Quỹ nhưng **chưa trừ tiền chi mua 6 hộp cầu (`-1.860.000đ`)** → Quỹ T12 đang bị phồng ảo `+1.860.000đ` | Bổ sung dòng **CHI `-1.860.000đ`** mua 6 hộp cầu T12 |
| **`chi tiet!R168:R172`** *(Chia tiền T12)* | Tổng thu T12 = `3.712.500đ` chia cho 12 suất (`309.375đ`/suất) | Chia 100% hóa đơn T12 mà **chưa trừ Quỹ dư T11 (`283.000đ`)** | Chốt rõ: trừ `283k` vào kỳ T12 luôn hay giữ lại Quỹ sang Tháng 1 năm sau |
| **`chi tiet!R185:R186`** *(Chốt tay bảng `1+2+3`)* | • Tuấn Thảo: tính `773.336đ` → chốt tay `829.586đ`<br>• Anh Bình: tính `-875.902đ` → chốt tay `-847.777đ`<br>• Thiện: tính `1.406.765đ` → chốt tay `1.435.000đ` | Cả 3 người bị lệch tổng cộng ~**`+112.610đ`** (`+56.250đ`, `+28.125đ`, `+28.235đ`) so với tổng các dòng ở trên nhưng không có ghi chú lý do | Kiểm tra lại xem 3 số chốt tay này có cộng thêm buổi lẻ/tiền nào ngoài bảng không *(lưu ý `56.250 = 2 × 28.125`)* |
| **`chi tiet!C185`** *(Ô kiểm tra cột Chung+Châu)* | `=E183-F183-H183-...` → ra **`-3.988.355đ`** | Bị gõ nhầm dấu trừ (`-`) hàng loạt thay vì cộng kiểm chéo | Sửa lại công thức nếu còn dùng ô kiểm tra này |
| **`Tong hop!H76:H85`** *(Bảng nháp T11)* | Tiền sân `H76 = 1.852.500đ`, Cầu `H77 = 1.240.000đ`, nhưng `H78` chỉ lấy `1.240.000đ` → chia ra **`83.444đ`/người cũ** | Bảng nháp bị bỏ quên tiền sân `1.852.500đ` (bảng đúng là bên `chi tiet!R142:R148` ra `268.694đ` / `309.250đ`) | Xóa hoặc sửa lại bảng nháp để tránh ai mở nhầm số `83.444đ` |
| **`chi tiet!M168:M169`** *(Cột Ngọc ở T12)* | Chia cho **`11`** (`$B168/11*M167`) thay vì **`12`** | Hiện `M167 = 0` nên chưa sai số, nhưng nếu bật Ngọc tham gia sẽ tính sai | Sửa thành `/12` (hoặc `/$B$167`) cho khớp cả hàng |
| **`chi tiet!O162`** *(Ghi chú buổi 29/11)* | Ghi *"1 nam VL, 1 nữ VL (thu sau)"*, cột `N162` tính 2 suất (`55.556đ`) cho `a.Nam` | Cần theo dõi 2 suất vãng lai *"thu sau"* đã nhận tiền về Quỹ hay chưa | Đánh dấu khi đã thu xong |
| **`chi tiet!G164`** *(Anh Bình đã chi)* | `=B157+B158+B159+220000+220000-B157` (`1.060.000đ`) | Cộng `B157` rồi lại trừ `B157` hơi rối | Rút gọn thành `=B158+B159+220000+220000` cho dễ kiểm tra |

---

## Phần 3 — Các lỗi cũ trong Excel (Tháng 1 – Tháng 10, ảnh hưởng Quỹ cộng dồn)

| Tháng & Ô | Chuyện gì xảy ra | Số tiền lệch | Gợi ý xử lý |
| :--- | :--- | :--- | :--- |
| **T01** (`chi tiet!F5:H5`, `B6`; `Tong hop!C5`) | Quyên, anh Cầu, chú Mẫn chỉ có `1 suất` nhưng bị kéo nhầm công thức tiền cầu thành **2 suất** (`253.333đ` thay vì `126.667đ`). Tổng thực thu `3.990.000đ` nhưng sổ Quỹ chỉ ghi `3.610.000đ` | Thừa **`+380.000đ`** ngoài sổ quỹ | Kiểm tra thực tế 3 người đó đã đóng theo số `253k` hay `126k` |
| **T02** (`chi tiet!C32, G31:G32`; `Tong hop!C13`) | Tiệc cá nướng: anh Nam chuyển `550.000đ` cho **anh Chung**. Ô `C32` chỉ cộng phần ăn `310.476đ`, còn phần thừa `239.524đ` ghi vào Quỹ (`Tong hop!C13`) | **`239.524đ`** | Xác nhận khoản `239.524đ` này anh Chung đã chuyển vào Quỹ nhóm chưa |
| **T03** (`chi tiet!R48:R57`) | Buổi nhậu `22/03`: tổng tiền chia `B55 = 2.798.000đ`, nhưng tổng cột `Đã chi` (`C56:K56`) là `3.075.000đ` → tổng cấn trừ ra `-277.000đ` (không về `0đ`) | Lệch **`+277.000đ`** tiền đã chi | Đối soát lại hóa đơn đã chi của Chung+Châu, Tuấn Thảo, Quyên buổi `22/03` |
| **T03–T04** (`Tong hop!C17, B17, D14`) | Tổng thu T04 (`C17 = C19+C20+C18`) **bỏ sót `C21 = 50.000đ`** (*vãng lai Duy bạn Thảo*), làm thiếu `50k` khi trừ tiền sân T05. Ngoài ra `B17` tham chiếu nhầm `D18`, còn `D14` cộng tràn xuống T04–T05 | Thiếu **`50.000đ`** vào Quỹ T04 | Nếu muốn sổ cũ khớp tuyệt đối thì sửa `C17 = SUM(C18:C21)` |
| **T06** (`Tong hop!C28, E30, B26`) | Khoản anh Cầu `100.000đ` ghi chú `chưa` nhưng đã cộng vào Quỹ T06 trừ sân T07. Bạn Quyên `50k` mới ghi chú chữ ở `E30`. `B26 = C26-D27` lệch dòng | **`100.000đ`** ứng trước (+ `50k` ghi chú) | Kiểm tra anh Cầu & bạn Quyên đã đóng bù khoản này sau đó chưa |
| **T07** (`Tong hop!C34, E34`) | Diễn giải ghi *"2 nam (60k), 1 nam yếu + 2 nữ yếu (50k)"* (`2×60 + 3×50 = 270.000đ`), nhưng cột tiền `C34` lại gõ `220.000đ` | Chênh **`50.000đ`** | Kiểm tra lại thu thực tế là `220k` (4 người) hay `270k` (5 người) |
| **T10** (`chi tiet!B133:B134`) | Gõ tay cứng `-410.000đ` và cộng `+100.000đ` thêm giờ (dù T09 đã trừ `-100k` ở `Tong hop!D63`). Tổng ròng vẫn đúng `-310.000đ` | Không lệch ròng, nhưng dễ lỗi | Nên link thẳng từ số dư cuối T09 thay vì gõ tay |

---

## Phần 4 — 2 Lỗi tính tiền trên Webapp đã được rà soát & sửa xong ✅

### 1. Buổi đánh lẻ (`AD_HOC`) dùng `Cầu Quỹ nhóm` (`CLUB_FUND`) — Đã sửa ✅
- Trước đây bị gán phần cầu Kho về cho người ứng sân và miễn phí khi sân `= 0đ`.
- **Hiện tại (đã sửa trong `domainEngine.ts` & `SheetService.gs`):** Khi chọn `Trong Kho cầu CLB`, người ứng sân chỉ nhận lại phần `Tiền sân + Chi phí khác`, tiền cầu Kho chảy thẳng vào Quỹ CLB và tự trừ tồn kho FIFO; nếu tiền sân `= 0đ`, app khóa `Người thu = Thủ quỹ` và **không cho người tạo buổi được miễn phí**.

### 2. Buổi Ăn nhậu có người trả tiền hộ nhưng KHÔNG tham gia ăn — Đã sửa ✅
- Trước đây người góp tiền bị ép đưa vào danh sách ăn.
- **Hiện tại:** Cho phép tách riêng **Người góp/trả tiền (`Session_Items`)** và **Danh sách người ăn** — người không có tên trong danh sách ăn có phần ăn `= 0đ` và được hoàn đủ 100% số tiền đã ứng.

---

## Phần 5 — Ghi chú quy ước & đối chiếu với Excel

| Tình huống thực tế | Cách xử lý chuẩn trên Webapp hiện tại | Lưu ý khi đối chiếu Excel |
| :--- | :--- | :--- |
| **Dư nợ đầu kỳ / Điều chỉnh khớp Excel** | Mở **Công nợ -> `Chỉnh nợ`** (hoặc `+ Nợ lẻ / Điều chỉnh`) nhập vào mục **`[4]` Quỹ khác / Nợ lẻ** (`Manual_Debts`) hoặc sửa thẳng `[1]–[3]` | Khoản `[4]` chưa thu chưa cộng vào tiền mặt thực có, tránh đếm trùng với sổ quỹ |
| **Góp cầu trừ tháng sau vs Hoàn ngay** | Trong **Tháng cầu -> Bổ sung Kho cầu**: chọn `Thành viên góp cầu` (trừ đầu tháng sau) hoặc `Thành viên mua hộ` (Quỹ hoàn ngay) | Không chọn nhầm làm vừa trừ hóa đơn tháng sau vừa trừ Quỹ lần nữa |
| **1 người đi 2 suất** *(VD: Thiện `×2`, anh Nam `×2`)* | Tạo thành viên phụ hoặc gán **`Gộp qua: ...`** trong **Cài đặt -> Thành viên** | Tự cộng 2 suất thành 1 dòng trên bảng `Đối soát gộp 1+2+3+4` |
| **Chênh vài nghìn đồng buổi đánh lẻ** | Excel để số lẻ (`43.125đ`, `38.182đ`), Web làm tròn lên bội `1.000đ` (`44.000đ`, `39.000đ`) | Phần dư làm tròn nằm ở người đứng ra thanh toán hộ |

---

## Phần 6 — Checklist tổng kết sau rà soát

- [ ] **Chốt 3 câu trong Excel:** (1) Thêm chi `-1.860k` 6 hộp cầu T12 chưa; (2) Quỹ dư `283k` T11 có trừ vào T12 không; (3) Phần lệch tay của `Tuấn Thảo / anh Bình / Thiện` (`~112.6k`) là khoản gì.
- [ ] **Kiểm tra nhanh 2 món cũ nổi bật trong Excel:** T01 lệch `+380k` tiền cầu và T02 `239.5k` cá nướng anh Chung giữ.
- [x] **Sửa 2 lỗi tính tiền trên Webapp** ở Phần 4 (*Cầu Quỹ nhóm buổi đánh lẻ* + *Người ứng nhậu không ăn*) và đồng bộ thêm tính năng chỉnh nợ khớp Excel (`Manual_Debts`) + Xuất Excel 8 sheet / 3 sheet.
- [x] **Nâng cấp các màn hình đối soát trên Webapp** (**5 Quỹ + Kho FIFO**, **Đối soát gộp `1+2+3+4`**, **Quản lý nợ từng người**, **Lịch sử đóng tiền & Hoàn tác trong chi tiết buổi**).
- [ ] *(Khi chuyển số liệu thật lên bản online)* Thủ quỹ dùng nút **Xuất Excel** hoặc nhập các khoản đầu kỳ vào mục **`[4]`** rồi dùng **Đối soát gộp `1+2+3+4`** để khớp từng đồng với sổ tay/Excel.
