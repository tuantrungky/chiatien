# Báo cáo Rà soát Excel Thủ quỹ & Webapp Cầu lông Ăn nhậu

> **Ngày lập:** 01/12/2026  
> **Phạm vi:** Rà soát file `docs/reference/Nhom_cau_long_thu_quy.xlsx` và đối chiếu với logic Webapp (sau Đợt 1 & Đợt 3).

---

## Tóm tắt 1 phút (Đọc trước khi đi sâu)

- **Trên Webapp:** Đã xong toàn bộ **Đợt 1** (tách Người cũ/mới, Sổ Thu/Chi quỹ khác, Cầu Quỹ nhóm, Tiền mặt thực có, hoàn cầu từ Quỹ) và **Đợt 3** (gán cặp đôi/người đóng hộ, bảng Đối soát gộp `1+2+3` qua Thủ quỹ).
- **Trong file Excel (`Nhom_cau_long_thu_quy.xlsx`):** Đã kiểm tra toàn bộ công thức từ Tháng 1 đến Tháng 12 — phát hiện một số ô bị gõ nhầm công thức, bỏ sót dòng thu, và **3 người lệch tổng tay ~`112.610đ` ở bảng `1+2+3` cuối tháng 11**.
- **Số liệu sống trên Website:** Máy local hiện chỉ chạy dữ liệu mẫu (`VITE_USE_MOCK=true`), chưa kết nối Firebase/Google Sheets thật nên chưa thể so khớp từng dòng dữ liệu đang lưu online. Khi bạn gửi link web hoặc file export DB thật, sẽ đối chiếu tiếp được ngay.

---

## Phần 1 — Bản đồ thao tác trên Webapp (Gộp Đợt 1 & Đợt 3)

| Bạn muốn làm gì | Vào Tab nào | Bấm nút / Xem chỗ nào |
| :--- | :--- | :--- |
| **1. Chia riêng Người cũ & Người mới** | **Tháng cầu & Vãng lai** *(mobile: Tháng cầu)* | Bấm **`Phát hành hóa đơn tháng`** *(hoặc `Sửa / Chia lại tháng`)* → bấm **`Gợi ý người mới`** hoặc gạt nút **`Cũ` / `Mới`** từng người |
| **2. Hoàn tiền góp cầu ngay từ Quỹ** | **Tháng cầu & Vãng lai** | Mục góp cầu → bấm **`Thêm người góp cầu`** *(hoặc `Sửa góp cầu`)* → chọn **`Đã hoàn tiền từ Quỹ`** (sẽ không trừ sang tháng sau) |
| **3. Ghi khoản Thu/Chi ngoài lịch sân** *(sinh nhật, giao lưu, trả sân thêm giờ...)* | **Tháng cầu & Vãng lai** | Kéo xuống card **`Sổ Thu / Chi quỹ khác`** → bấm **`Thêm thu/chi quỹ`** *(hoặc `Sửa sổ quỹ`)* |
| **4. Xem Tiền mặt thực có vs Dự kiến** | **Tháng cầu & Vãng lai** | Ô tổng kết Quỹ ở **đầu trang**, xem dòng **`Tiền mặt thực có`** (chỉ tính ai đã đóng) bên dưới số dư chuyển tháng sau |
| **5. Nhập buổi đánh lẻ dùng Cầu Quỹ nhóm** | Nút **`Tạo buổi nhanh`** → **Cầu lông** | Chọn **`Buổi cầu phát sinh (ngoài lịch cố định)`** → phần Tiền cầu chọn **`Cầu Quỹ nhóm (về Quỹ CLB)`** |
| **6. Xem nhãn buổi dùng Cầu Quỹ nhóm** | **Lịch tháng** hoặc **Công nợ & Buổi chơi** | Mở chi tiết buổi cầu phát sinh → thấy nhãn **`Cầu Quỹ nhóm`** |
| **7. Gán cặp đôi / Người đóng hộ** *(VD: Vũ đóng hộ Hà)* | **Quản trị & Cài đặt** *(mobile: Cài đặt)* → **Thành viên** | Bấm **Sửa** thành viên phụ (hoặc **Thêm mới**) → chọn mục **`Gộp thanh toán / Người đóng hộ (cặp đôi)`**; danh sách hiện nhãn `Gộp qua: ...` |
| **8. Đối soát gộp cuối tháng (`1+2+3`)** | **Công nợ & Buổi chơi** *(mobile: Công nợ)* | Chọn tab giữa **`Đối soát gộp (1+2+3)`** → xem VietQR gộp, **`Copy Zalo bảng 1+2+3`**, hoặc Editor bấm **`Xác nhận đã đối soát`** |
| **9. Mở nhanh đối soát của 1 tháng** | **Tháng cầu & Vãng lai** | Bấm nút **`Đối soát gộp 1+2+3`** ở góc trên khung **Quyết toán tháng** |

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

## Phần 4 — 2 Lỗi tính tiền trên Webapp cần sửa ở bản tiếp theo

### Lỗi 1: Buổi đánh lẻ (`AD_HOC`) dùng `Cầu Quỹ nhóm` chia nhầm tiền cầu cho người ứng sân

Khi tạo buổi đánh lẻ có dùng trái cầu của Quỹ CLB, tiền cầu đáng lẽ phải chảy về **Quỹ CLB**, không phải trả cho người ứng tiền sân.

**Ví dụ 1 — Sân Hưng Phú 31/10** *(Anh Chung ứng sân `110.000đ` + dùng `3 cầu quỹ 75.000đ` = `185.000đ`, chia 5 người = `37.000đ`/người)*:

| Cách tính | Anh Chung nhận lại | Quỹ CLB nhận | Vấn đề |
| :--- | :---: | :---: | :--- |
| **Thực tế đúng (như Excel)** | **`+73.000đ`** *(110k sân − 37k phần Chung)* | **`+75.000đ`** *(3 trái cầu quỹ)* | Khớp 100%: 4 người kia đóng `148k = 73k + 75k` |
| **Web hiện tại** | **`+148.000đ`** *(gán cả 4 suất về Chung)* | **`+75.000đ`** *(vẫn cộng vào sổ quỹ)* | **Trả dư `75k` cho anh Chung & đếm trùng `75k`** |

**Ví dụ 2 — Buổi 29/11** *(Anh Bình cho mượn sân `0đ`, chỉ dùng `10 cầu quỹ = 250.000đ` cho 9 người)*:

| Cách tính | Người được chọn làm "Người ứng tiền" | 8 người còn lại chuyển cho ai | Vấn đề |
| :--- | :---: | :---: | :--- |
| **Thực tế đúng (như Excel)** | Vẫn đóng phần cầu quỹ của mình như mọi người | Chuyển thẳng về **Thủ quỹ** | Tiền cầu quỹ vào Quỹ CLB |
| **Web hiện tại** | **Bị miễn phí `0đ`** | Hiển thị chuyển cho **"Người ứng tiền"** | Sai người nhận & miễn phí nhầm |

> **Hướng sửa:** Khi chọn `Cầu Quỹ nhóm`: (a) nếu sân = `0đ` thì thu toàn bộ về Thủ quỹ và tính phí cho cả người tạo buổi; (b) nếu có tiền sân, trong bảng `1+2+3` chỉ hoàn cho người ứng sân tối đa phần `Tiền sân + Chi phí khác` (còn phần `Cầu Quỹ nhóm` đẩy thẳng vào `Khớp Quỹ CLB`); và `Tiền mặt thực có` chỉ cộng phần cầu quỹ theo những suất đã thực thu.

---

### Lỗi 2: Buổi Ăn nhậu có người trả tiền hộ nhưng KHÔNG tham gia ăn

**Ví dụ — Nhậu 23/11 Phương Câu** *(Thảo trả hộ hóa đơn `477.000đ` chỉ cho Thiện 2 suất `318k` & Huấn 1 suất `159k`, Thảo không ăn)*:

| Cách tính | Phần ăn của Thảo | Thảo nhận lại | Vấn đề |
| :--- | :---: | :---: | :--- |
| **Thực tế đúng (như Excel)** | `0đ` *(vì không ăn)* | **`+477.000đ`** *(Thiện `318k` + Huấn `159k`)* | Đúng thực tế trả hộ |
| **Web hiện tại** | Bị ép chia **`159.000đ`** | Chỉ nhận **`+318.000đ`** | Web tự động nhét người góp tiền vào danh sách người ăn |

> **Hướng sửa:** Cho phép tách riêng **Danh sách người ăn/uống** và **Người trả tiền** — người không có tên trong danh sách ăn sẽ có phần ăn `= 0đ` và được hoàn đủ 100% số tiền đã ứng.

---

## Phần 5 — Mẹo nhập liệu tạm cho vài ca đặc biệt trên Webapp

*(Do bạn bỏ qua Đợt 2 nên một số tình huống lẻ hiện chưa có nút riêng trên giao diện — dùng mẹo dưới đây để nhập đúng ngay không bị sai tiền)*

| Tình huống thực tế | Cách nhập đúng trên Web hiện tại | Tránh nhầm gì |
| :--- | :--- | :--- |
| **Góp cầu T11** *(Quyên 200k, Bình 320k, HA 280k = 800k)* | Chọn **1 trong 2**:<br>• Nếu muốn **trừ vào tiền sân T12** → chọn `Trừ hóa đơn tháng sau`<br>• Nếu Thủ quỹ **đã chuyển trả tiền mặt trong T11** → chọn `Đã hoàn tiền từ Quỹ` | Không chọn nhầm làm vừa trừ vào T12 vừa trừ Quỹ lần nữa |
| **1 người đi 2 suất** *(VD: Thiện `×2`, anh Bình Thùy `×2`, anh Nam `×2`)* | Tạo thêm 1 thành viên phụ kiểu Vãng lai (VD: `Bạn Thiện`, `Thùy`, `Bạn Nam`) rồi vào Cài đặt gán **`Gộp qua: Thiện / anh Bình / anh Nam`** | Web sẽ tự cộng 2 suất thành 1 dòng trong bảng `Đối soát gộp 1+2+3` |
| **Khách vãng lai khác giá trong cùng 1 buổi** *(40k / 50k / 60k / 0đ)* | Nhập giá vãng lai phổ biến nhất cho buổi đó; phần chênh `±10k–20k` ghi 1 dòng bù ở **Sổ Thu / Chi quỹ khác** *(khi khách đóng đủ)* | Giữ khớp tổng thu thực tế vào Quỹ |
| **Chênh vài nghìn đồng buổi đánh lẻ** | Excel để số lẻ (`43.125đ`, `38.182đ`), Web mặc định làm tròn lên bội `1.000đ` (`44.000đ`, `39.000đ`) | Không phải lỗi — tiền dư làm tròn nằm ở người nhận |

---

## Phần 6 — Checklist 5 việc gọn gàng cho ngày mai

- [ ] **Chốt 3 câu trong Excel:** (1) Thêm chi `-1.860k` 6 hộp cầu T12 chưa; (2) Quỹ dư `283k` T11 có trừ vào T12 không; (3) Phần lệch tay của `Tuấn Thảo / anh Bình / Thiện` (`~112.6k`) là khoản gì.
- [ ] **Kiểm tra nhanh 2 món cũ nổi bật trong Excel:** T01 lệch `+380k` tiền cầu và T02 `239.5k` cá nướng anh Chung giữ.
- [ ] **Sửa 2 lỗi tính tiền trên Webapp** ở Phần 4 (*Cầu Quỹ nhóm buổi đánh lẻ* + *Người ứng nhậu không ăn*).
- [ ] **Mở thử Webapp** xem 2 tab **Tháng cầu & Vãng lai** và **Công nợ → Đối soát gộp (1+2+3)** theo bảng hướng dẫn ở Phần 1.
- [ ] *(Nếu muốn đối chiếu tiếp số liệu thật)* Gửi link web đang chạy hoặc file export Google Sheets để so khớp từng dòng giữa Website và Excel.
