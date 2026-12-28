# Royal Racing: thiết kế bản làm lại

Ngày: 2026-12-28. Trạng thái: đã duyệt.
Bản mẫu giao diện đang dùng: [2026-12-28-one-ink-mockup.html](2026-12-28-one-ink-mockup.html) (mở bằng trình duyệt; có trang chủ và trang chọn ghế, đủ ba ngôn ngữ, điện thoại và máy tính). Bản đầu [2026-12-28-royal-racing-mockup.html](2026-12-28-royal-racing-mockup.html) dùng màu cũ, chỉ còn để tham khảo trang quản trị và soát vé. Mẫu hoá đơn: [2026-12-28-invoice-sample.pdf](2026-12-28-invoice-sample.pdf).

Mục đánh dấu **[đề xuất]** là lựa chọn của người viết, chưa được hỏi riêng. Các mục còn lại đã thống nhất trong lúc thảo luận.

## 1. Mục đích

Royal Racing là bài môn lập trình web: bán vé xem đua ngựa. Bản cũ chạy được nhưng dữ liệu viết cứng trong code, tài khoản nằm trong file JSON, vé chỉ lưu trong trình duyệt. Bản mới là **sản phẩm portfolio** có **nghiệp vụ như bán vé thật**.

Người xem chính là nhà tuyển dụng và lập trình viên. Họ mở link, thử mua một vé trong vài phút, rồi xem code.

**Thành công khi:**
- Người lạ mua được vé, nhận QR, soát vé và hoàn tiền trên link chạy thật mà không cần hướng dẫn.
- Hai người bấm cùng một ghế thì đúng một người có ghế, và có test chứng minh.
- Đổi giá, thêm ngày đua, sửa nội dung không phải sửa code.
- Phủ đủ trường đua và giải đấu của Mỹ, Nhật theo phạm vi mục 5.1, có phép đếm đối chiếu với danh sách nguồn.

**Không làm trong bản đầu:** bán vé thật, cá cược, mã giảm giá, đăng nhập Google, ứng dụng di động, thẻ Apple/Google Wallet, trả góp, đơn đoàn trên 6 người, kết quả đua trực tiếp.

**Coi là thất bại nếu:** người xem tưởng đây là trang bán vé chính thức của các giải; giao diện đẹp nhưng luồng mua sai; hoặc dự án dừng ở mức dựng dở.

## 2. Hiện trạng cần khắc phục

Đã chạy thử bản cũ ngày 2026-12-28:

| Vấn đề | Cách bản mới xử lý |
|---|---|
| Tải được file tài khoản qua đường dẫn ảnh đại diện, mật khẩu không mã hoá | Không còn file dữ liệu, mật khẩu băm trong database |
| Sửa được hồ sơ người khác nếu biết mã tài khoản | Quyền kiểm tra theo phiên đăng nhập ở máy chủ |
| Mua được vé không cần đăng nhập, cho giải không tồn tại, ghế số 999, giải đã qua | Máy chủ kiểm tra mọi điều kiện trong một giao dịch database |
| Vé nằm trong trình duyệt, ghế đã bán mất khi khởi động lại | Lưu trong PostgreSQL |
| Giá ngoài thẻ khác giá thanh toán | Giá có một nguồn duy nhất: ngày đua + khán đài |
| Số thẻ và CVV gửi về máy chủ | Trang thanh toán của Stripe xử lý thẻ, máy chủ không bao giờ thấy số thẻ |
| Menu đè chữ, sơ đồ ghế phải kéo ngang, ảnh lấy nhờ và lỗi | Giao diện mới, hình vẽ bằng code |

Tài khoản cũ **không** được chuyển sang. README cũ có email và mật khẩu thật: gỡ khỏi file ngay ở giai đoạn 0. Xoá khỏi lịch sử git là việc ghi đè lịch sử, chỉ làm khi chủ repo đồng ý riêng, và phải xong trước khi repo thành public.

## 3. Cách xây đã cân nhắc

| Cách | Được | Mất |
|---|---|---|
| **Một ứng dụng Next.js + PostgreSQL (đã chọn)** | Một codebase, dễ deploy, dồn sức cho nghiệp vụ và giao diện | Phần backend ít nổi bật hơn |
| Next.js + NestJS + Redis | Thể hiện rõ backend | Nhiều dịch vụ, dễ dang dở |
| Giữ HTML/JS thuần, thêm Express | Ít thứ mới | Khó bảo trì, kém thuyết phục |

Chọn cách đầu vì với portfolio, sản phẩm hoàn chỉnh có giá trị hơn kiến trúc lớn làm dở. Nghiệp vụ nằm tách khỏi giao diện nên sau này vẫn tách API được.

## 4. Nghiệp vụ

### 4.1 Vai trò

| Vai trò | Được làm |
|---|---|
| Khách chưa đăng nhập | Xem mọi trang nội dung, xem sơ đồ ghế |
| Khách | Giữ ghế, mua, xem vé QR, huỷ vé, tải hoá đơn PDF, xoá tài khoản |
| Nhân viên soát vé | Chọn ngày đua đang mở cổng, quét vé |
| Quản trị | Ngày đua, giá, dịch vụ kèm, rút thăm, đơn hàng, hoàn tiền, ngựa, nài, trường đua, sự kiện lịch sử, nhập dữ liệu mùa giải, nhật ký |

### 4.2 Ngày đua và giá

- Vé bán theo **ngày đua**, không theo từng cuộc. Một ngày đua có một hoặc nhiều cuộc đua.
- Mỗi ngày đua thuộc một trường đua, có giá theo từng khán đài. Khán đài là loại **ghế đánh số** hoặc **vé đứng** (có sức chứa, không chọn chỗ). Tiền tệ theo quốc gia: USD hoặc JPY.
- Trạng thái ngày đua: `draft` → `on_sale` → `closed` → `finished`, hoặc `cancelled` từ mọi trạng thái trước `finished`.
- Tự ngừng bán 60 phút trước cuộc đua đầu tiên, tính bằng giờ của máy chủ database, không phụ thuộc tác vụ nền.
- Giờ lưu kèm múi giờ trường đua. Giao diện luôn hiện giờ địa phương, kèm giờ quen thuộc theo ngôn ngữ: Anh là giờ New York, Nhật là giờ Tokyo, Việt là giờ Việt Nam. Trùng giờ địa phương thì chỉ hiện một.
- Mỗi giải ghi ngày là `confirmed` hoặc `tentative`. Ngày dự kiến luôn hiện chữ "dự kiến".

### 4.3 Giữ ghế

- Phải đăng nhập và đã xác minh email mới giữ được ghế.
- Bấm "Giữ ghế" tạo một đơn hàng `pending`, giữ tất cả ghế đã chọn trong **10 phút** (gia hạn được 2 lần, mỗi lần 10 phút), hoặc không giữ ghế nào nếu có ghế đã bị lấy. Khi đó giao diện chỉ rõ ghế nào vừa mất.
- Tối đa **6 vé** mỗi tài khoản cho một ngày đua, tính cả vé hợp lệ và ghế đang giữ.
- Mỗi tài khoản có tối đa một đơn `pending`. Chọn lại ghế sẽ thay đơn cũ. **[đề xuất]**
- Giá được chụp vào đơn lúc giữ ghế. Admin đổi giá chỉ ảnh hưởng đơn mới.

### 4.4 Thanh toán

- **Stripe Checkout ở chế độ thử**, thêm nút **thanh toán giả lập** có ba kết quả: thành công, bị từ chối, tiền về muộn.
- Chỉ thông báo từ máy chủ cổng thanh toán (webhook có chữ ký) mới đổi đơn sang `paid`. Trang "cảm ơn" không tự xác nhận đơn.
- Mỗi thông báo xử lý đúng một lần dù được gửi lại nhiều lần.
- Bị từ chối: khách thử lại được đến khi hết giờ giữ.
- **Tiền về muộn** (đơn đã hết giờ): nếu mọi ghế còn trống thì lấy lại ghế và xuất vé; nếu không thì tự hoàn 100% và gửi email giải thích.
- Phiên Stripe có thể sống lâu hơn 10 phút giữ ghế, nên quy tắc trên bắt buộc phải có. Hệ thống cũng chủ động huỷ phiên khi đơn hết giờ.

Trạng thái đơn: `pending` → `paid` | `expired` | `cancelled`; `paid` → `partially_refunded` → `refunded`; `expired` → `paid` (tiền về muộn, còn ghế) | `refunded` (hết ghế).

### 4.5 Vé, huỷ và hoàn tiền

- Mỗi ghế một vé, mỗi vé một mã QR có chữ ký. Trạng thái: `valid`, `used`, `cancelled`.
- Khách huỷ **từng vé**. Mốc tính từ giờ cuộc đua đầu tiên:
  - Trên 7 ngày: hoàn 100%.
  - Từ 7 ngày đến 48 giờ: hoàn 50%.
  - Dưới 48 giờ: không cho huỷ.
- Số tiền hoàn làm tròn xuống đơn vị nhỏ nhất của tiền tệ (cent hoặc yên).
- Huỷ xong ghế mở bán lại ngay, trừ khi khán đài đang có danh sách chờ (mục 4.7). Vé đã dùng không huỷ được.
- Quản trị hoàn 100% một đơn được, bắt buộc ghi lý do.
- Ban tổ chức huỷ ngày đua: ngừng bán ngay, bỏ mọi ghế đang giữ, hoàn 100% tất cả vé. Chạy lại nhiều lần không hoàn trùng.
- Các con số 10 phút, 6 vé, 60 phút, 7 ngày, 48 giờ và 50% nằm trong database, admin sửa được. Mỗi ngày đua chụp chính sách hoàn vé lúc mở bán.

### 4.6 Soát vé

- Quản trị mở cổng cho một ngày đua; nhân viên chọn ngày đua đó khi vào ca. Nhờ vậy bản demo soát được vé của ngày đua tương lai.
- Quét bằng camera điện thoại, hoặc nhập mã vé bằng tay.
- Kết quả hiện cả màn hình, có chữ chứ không chỉ màu:
  - **Mời vào** (xanh): ghế, khán đài.
  - **Vé đã dùng** (đỏ): giờ và cổng đã vào.
  - **Sai ngày** (vàng): ngày đua đúng của vé.
  - **Không hợp lệ** (đỏ): chữ ký sai, vé đã huỷ, đang đăng bán, đang chuyển hoặc không tồn tại, kèm lý do.
- Hai máy quét cùng một vé cùng lúc: đúng một máy báo "Mời vào".
- Bản đầu cần có mạng, chưa soát offline.

### 4.7 Tính năng học từ các trang bán vé thật

Khảo sát ngày 2026-12-28. Quy tắc trong cột phải là **[đề xuất]**.

| Trang thật đang có | Royal Racing làm |
|---|---|
| Kentucky Derby: công cụ tìm chỗ lọc theo loại ghế, giá, tầm nhìn, mái che, đồ ăn, còn vé ([nguồn](https://www.kentuckyderby.com/seating-experiences)) | Bộ lọc tương tự, thêm **so sánh tối đa 3 khán đài** và góc nhìn vẽ từ đúng hàng ghế |
| Kentucky Derby: gói Oaks và Derby hai ngày, giữ nguyên ghế ([nguồn](https://www.kentuckyderby.com/tickets/2027/)) | **Gói nhiều ngày** cùng một ghế: có đủ ghế ở mọi ngày mới bán. Huỷ cả gói, tính theo ngày sớm nhất |
| Kentucky Derby: chợ bán lại chính thức, danh sách chờ | **Chợ vé** và **danh sách chờ**, quy tắc bên dưới |
| JRA: rút thăm, trúng thì chọn ghế và trả tiền, ghế thừa bán theo thứ tự đến ([nguồn](https://www.jra.go.jp/ticket/schedule/schedule.html)) | **Rút thăm** cho ngày đua đông khách |
| Breeders' Cup: vé đỗ xe bán riêng ([nguồn](https://seatgeek.com/breeders-cup-world-championships-tickets/parking)) | **Dịch vụ kèm**: đỗ xe, suất ăn, xe đưa đón, có số lượng giới hạn |
| Ascot, Kentucky Derby: quy định trang phục, chỗ cho người khuyết tật | Trang "Trước khi đến" theo trường đua; ghế xe lăn kèm ghế người đi cùng, có bộ lọc |

Tính năng thêm của Royal Racing:
- **Chọn giúp ghế đẹp nhất:** nhập số người và ngân sách, hệ thống giữ cụm ghế liền nhau tốt nhất.
- **Nhắc tôi:** email khi giải mở bán, khi có ngày chính thức hoặc khi ngày đua đổi giờ.
- **Chuyển vé cho người khác:** nhập email người nhận, họ nhận trong 48 giờ. Mã QR cũ hỏng ngay khi vé đổi chủ. Nếu sau đó vé được hoàn, tiền về người đã trả ban đầu; người nhận chỉ dùng hoặc trả lại vé, không huỷ lấy tiền và không đăng bán.
- **Thêm vào lịch** bằng file `.ics` có múi giờ đúng.
- **Bản đồ và lịch mùa giải** của cả hai nước.

**Rút thăm.** Admin đặt thời gian đăng ký. Mỗi tài khoản một phiếu: khán đài, số vé 1–6. Kết quả dùng hạt giống được lưu lại nên kiểm tra được. Người trúng có 48 giờ để chọn ghế và trả tiền; quá hạn thì vé chuyển sang bán thường.

**Danh sách chờ.** Khi khán đài hết vé, khách đăng ký số lượng. Có vé trống thì giữ cho người đầu hàng 30 phút và gửi email, sau đó tới người kế tiếp. Trong lúc còn người chờ, vé trống không ra bán thường.

**Chợ vé.** Chủ vé đăng bán không cao hơn giá đã mua, đến 60 phút trước cuộc đua đầu. Người mua trả qua luồng thanh toán thường và nhận vé mới; vé cũ bị huỷ; người bán được hoàn về cách thanh toán ban đầu. Web không giữ tiền của ai. Vé đang đăng bán hoặc đang chờ người nhận thì chưa vào cổng, chưa huỷ được; chủ vé phải rút lại trước. Vé trong gói không đăng bán lẻ.

**Dịch vụ kèm** theo mốc hoàn tiền của vé và chỉ mua cùng vé.

Giới hạn 6 vé tính cả vé nhận từ chuyển nhượng, chợ vé, rút thăm và danh sách chờ.

### 4.8 Hoá đơn PDF

Khách tải ở "Vé của tôi", nhận kèm email, và admin tải lại được. File có **logo và tên Royal Racing** cùng các mục:

- Số hoá đơn tăng dần theo năm (`RR-2026-000124`), ngày lập, mã đơn hàng.
- Bên bán: tên, địa chỉ, email hỗ trợ, lấy từ cấu hình.
- Bên mua: tên, email; tuỳ chọn tên công ty, địa chỉ, mã số thuế nhập lúc thanh toán.
- Từng dòng: giải, ngày đua, trường đua, khán đài, ghế, đơn giá, số lượng, thành tiền; dịch vụ kèm là dòng riêng.
- Tạm tính, thuế suất và tiền thuế, tổng cộng, tiền tệ.
- Cách thanh toán, 4 số cuối thẻ nếu có, mã giao dịch, thời điểm trả, trạng thái.
- Mã QR mở trang kiểm tra hoá đơn, chính sách hoàn vé và ghi chú demo.

Quy tắc:
- Lập một lần khi đơn đã trả tiền. Nội dung được chụp lại, sau này đổi giá hay tên giải thì hoá đơn cũ không đổi.
- Hoàn tiền không sửa hoá đơn mà lập **phiếu điều chỉnh** trỏ về hoá đơn gốc.
- Số hoá đơn không trùng, không nhảy số. Khi demo làm mới, hoá đơn cũ bị xoá và số chạy lại từ đầu.
- **Ngôn ngữ của file theo ngôn ngữ web đang dùng lúc tải:** đang xem tiếng Anh thì file tiếng Anh, tiếng Nhật thì file tiếng Nhật, tiếng Việt thì file tiếng Việt. Số hoá đơn và mọi con số giống hệt nhau. Bản gửi kèm email theo ngôn ngữ lúc mua. Bản chụp lưu tên giải và trường đua bằng tiếng Anh và tiếng Nhật, nên tải bằng ngôn ngữ nào về sau cũng không đổi nội dung.
- Giá bán **đã gồm thuế**: tổng các dòng bằng tổng tiền thu, phần thuế được tách ra để hiển thị. Thuế suất cấu hình theo quốc gia và chụp vào đơn. Đây là số demo; file luôn ghi **"DEMO, không có giá trị thuế"** và không in mã số đăng ký thuế giả.

## 5. Nội dung

### 5.1 Toàn bộ trường đua và giải đấu Mỹ, Nhật

**Trường đua**

| Nhóm | Số lượng | Ghi chú |
|---|---|---|
| Nhật, JRA | 10 | Sapporo, Hakodate, Fukushima, Niigata, Tokyo, Nakayama, Chukyo, Kyoto, Hanshin, Kokura |
| Nhật, địa phương (NAR) | 15 | Monbetsu, Morioka, Mizusawa, Urawa, Funabashi, Oi, Kawasaki, Kanazawa, Kasamatsu, Nagoya, Sonoda, Himeji, Kochi, Saga, và Obihiro (đua ngựa kéo) |
| Mỹ, đua ngựa phi | 74 mục | Gồm cả hội chợ mùa vụ và vài nơi đã ngừng, cần lọc lại |
| Mỹ, đua xe ngựa | 31 mục | Vài nơi trùng nhóm trên |

Nguồn khởi đầu: [danh sách trường đua](https://en.wikipedia.org/wiki/List_of_horse_racing_venues) và [danh sách NAR](https://en.wikipedia.org/wiki/National_Association_of_Racing). Mỗi nơi có trạng thái: đang hoạt động, theo mùa, tạm đóng, đã đóng. Nơi đã đóng vẫn có trang lịch sử nhưng không bán vé.

**Giải đấu.** Trường đua nào cũng có rất nhiều cuộc đua thường, không có tên riêng. "Toàn bộ giải" ở đây là **mọi giải có tên được xếp hạng chính thức mùa 2027**:

| Nhóm | Số giải | Nguồn |
|---|---|---|
| Mỹ, phân hạng (Grade 1–3) | 408 | [American Graded Stakes Committee](https://www.americasbestracing.net/node/73670) |
| Mỹ, Listed | 208 | Như trên |
| Nhật, JRA phân hạng | 141, gồm 10 giải nhảy rào và Capital Stakes đang chờ duyệt lên hạng 3 | [JRA](https://jra.jp/datafile/seiseki/replay/2027/jyusyo.html) |
| Nhật, JRA Listed | 62, Capital Stakes nằm bảng riêng và đã tính ở trên | [JRA](https://www.jra.go.jp/keiba/program/2027/pdf/listed.pdf) |
| Nhật, đường cát địa phương phân hạng | 46 | [JRA/NAR](https://www.jra.go.jp/keiba/program/2027/pdf/bangumi/kouryu.pdf) |
| **Tổng đợt 1** | **865** | |

**Đợt 2:** giải riêng của từng trường đua địa phương Nhật, giải đua ngựa kéo Obihiro và giải đua xe ngựa Mỹ. Chưa đếm được nên chưa hứa con số. Trong đợt 1, trường đua chưa có giải nào được nạp vẫn có trang và lịch sử, nhưng chưa bán vé.

**Cách nạp**
- Dữ liệu nằm trong file CSV theo mùa, có cột nguồn. Lệnh nhập kiểm tra, báo thay đổi rồi mới ghi, chạy lại không tạo trùng.
- Test so số lượng từng nhóm với bảng trên. Thiếu một giải thì test báo đỏ.
- Chỉ lấy dữ kiện: tên, ngày, nơi, cự ly, mặt sân, hạng. Không chép bài viết hay ảnh. Không vượt trang chặn truy cập tự động; danh sách của TOBA đang chặn nên phải tải bằng tay.
- Các giải cùng trường đua, cùng ngày gộp thành **một ngày đua** để bán vé.
- Ngày chưa công bố ghi "dự kiến". Lịch JRA Listed mùa hè, thu 2027 hiện vẫn dùng ngày của 2026 nên thuộc nhóm này.
- Khi chưa có dữ liệu mùa sau, hệ thống tạo mùa dự kiến từ cùng tuần, cùng thứ của mùa trước. Nhờ vậy web luôn có vé để mua thử.

Giải tiêu biểu trên trang chủ:

| Giải | Ngày 2027 | Trường đua | Mặt sân, chiều chạy |
|---|---|---|---|
| Kentucky Derby | 01/05 | Churchill Downs | Cát, ngược chiều kim đồng hồ |
| Tokyo Yushun | 30/05 | Tokyo | Cỏ, ngược chiều |
| Belmont Stakes | 05/06 | Belmont Park | Cát, ngược chiều |
| Arima Kinen | 26/12 | Nakayama | Cỏ, thuận chiều |

Cả bốn ngày đã xác nhận từ ban tổ chức.

Giá vé, số ghế và tên khán đài là dữ liệu demo, không phải giá thật. Khán đài sinh từ mẫu: 3 khán đài ghế số, mỗi nơi 180 ghế (9 hàng A–I, 20 ghế), và 1 khu vé đứng 200 suất. Giá mặc định theo hạng giải, admin sửa được.

### 5.2 Ngựa và nài ngựa

- Danh sách lọc theo quốc gia, tìm theo tên, sắp xếp; mỗi ngựa và nài có trang riêng.
- Ngựa: tên, quốc gia, năm sinh, giới tính, số trận, số thắng, danh hiệu, còn thi đấu hay đã giải nghệ.
- Nài: tên, nơi thi đấu, ngựa gắn liền, thành tích.
- **Không** cố phủ mọi ngựa và nài; số lượng quá lớn và đổi liên tục.
- Dữ liệu ban đầu: 16 ngựa và 10 nài trong bản mẫu, cộng những mục cũ thuộc Mỹ hoặc Nhật còn kiểm chứng được. Hall of Fame là bộ lọc "huyền thoại" trong danh sách ngựa, không còn là trang riêng. **[đề xuất]**
- Không dùng ảnh. Mỗi ngựa có áo nài vẽ bằng code, ghi rõ là minh hoạ.

### 5.3 Lịch sử trường đua

Mỗi trường đua có một dòng thời gian **từ lúc thành lập đến nay**.

- Mỗi sự kiện có: năm, ngày (nếu biết), tiêu đề, đoạn kể 2–4 câu, loại, ngựa hoặc nài liên quan, **đường dẫn nguồn**.
- Loại: thành lập, kỷ lục, chiến thắng, chấn động, xây dựng.
- Trên trang: thanh năm để nhảy nhanh, lọc theo loại, sự kiện nổi bật được phóng lớn. Tên ngựa trong sự kiện dẫn sang trang ngựa đó.
- Sự kiện buồn kể trung tính, không giật gân.
- **Không có nguồn thì không đăng được.** Database chặn điều này, không chỉ dựa vào người nhập.
- Mục tiêu khi ra mắt **[đề xuất]**:
  - 10 trường đua JRA và các trường đua Mỹ có giải Grade 1: ít nhất 8 sự kiện.
  - Mọi trường đua còn lại: ít nhất sự kiện thành lập. Trang ghi rõ lịch sử đang được bổ sung.

  Phần này phải tìm và đối chiếu từng nguồn, là việc tốn công nhất của phần nội dung.

Danh sách khởi đầu:

| Trường đua | Sự kiện đã có nguồn |
|---|---|
| Churchill Downs | 1875: khai trương ngày 17/05, Aristides thắng Kentucky Derby đầu tiên ([KET](https://ket.org/history-churchill-downs/)). 1895: khán đài mới với hai ngọn tháp đôi. 1902–1903: Matt Winn vực dậy, có lãi lần đầu. 2019: Maximum Security về đích đầu tiên rồi bị truất, Country House thắng ([CNBC](https://www.cnbc.com/2019/05/05/country-house-wins-kentucky-derby-after-favorite-disqualified.html)) |
| Belmont Park | 1905: mở cửa. 1968: khán đài mới khánh thành 20/05 ([Wikipedia](https://www.wikipedia.org/wiki/Belmont_Park)). 1973: Secretariat thắng cách 31 thân ngựa. 1975: Ruffian gặp nạn trong trận đấu tay đôi với Foolish Pleasure ([Wikipedia](https://en.wikipedia.org/wiki/Ruffian_(horse))). 09/2026: mở lại sau khi xây mới ([Thống đốc New York](https://governor.ny.gov/news/new-era-belmont-park-governor-hochul-cuts-ribbon-reopen-iconic-race-course-following-three)). 2027: đón Breeders' Cup ([CBS](https://www.cbsnews.com/newyork/news/belmont-park-breeders-cup-2027)) |
| Tokyo | 1933: khai trương tại Fuchu ngày 08/11, thay trường đua Meguro. 1990: kỷ lục 196.517 khán giả một ngày ([JRA, thống kê](https://japanracing.jp/_pdf/jpn-racing/jra_and_nar_statistics2023.pdf)). 2007: nâng cấp khán đài ([Wikipedia](https://en.wikipedia.org/wiki/Tokyo_Racecourse)) |
| Nakayama | 1907: tiền thân tại Matsudo. 1920: kỳ đua đầu sau khi chuyển về Nakayama. 1927: dời đến vị trí hiện nay. 1956: giải Nakayama Grand Prix đầu tiên, năm sau đổi tên Arima Kinen ([JRA](https://www.jra.go.jp/keiba/g1/arima/seven.html)). 1990: Oguri Cap thắng trận giải nghệ trước 177.779 khán giả ([Daily](https://www.daily.co.jp/horse/2018/12/20/0011918808.shtml)) |

Còn phải tìm nguồn trước khi đăng: kỷ lục Kentucky Derby của Secretariat 1973; Rich Strike 2022; các ca ngựa chết tại Churchill Downs 2023; American Pharoah 2015; Japan Cup đầu tiên 1981; Silence Suzuka 1998; Deep Impact 2005 và 2006. Người làm phải mở từng trang nguồn để đối chiếu, kể cả các mục trong bảng trên, vì bảng được lập từ kết quả tìm kiếm.

### 5.4 Dùng tên giải thật

Chân mọi trang và trang thanh toán ghi: "Bản demo portfolio. Không bán vé thật, không liên kết với ban tổ chức." Vé PDF và email có chữ **DEMO** lớn. Không dùng logo, ảnh, áo đấu đã đăng ký hay giao diện của ban tổ chức. Trang chặn công cụ tìm kiếm lập chỉ mục các trang bán vé. **[đề xuất]**

## 6. Giao diện

Hướng đã chọn: **Đường đua nhìn từ trên cao**, ghép góc nhìn từ ghế và áo nài vẽ bằng code.

- **Tinh thần:** tối giản, như một ấn phẩm in một màu mực trên giấy trắng ngà. **Màu sắc chỉ thuộc về ngựa và nài:** áo nài, khăn yên, mũ và mặt đường đua là thứ duy nhất có nhiều màu, nên chúng luôn nổi bật.
- **Màu:** giấy `#FAFAF7`, mặt thẻ `#FFFFFF`, giấy đậm `#EFF2EC`; mực xanh `#14553A`, mực đậm cho chữ `#0D3323`, chữ phụ `#3F5249`; viền ô nhập `#6F8077`, đường kẻ trang trí `#D8DED8`. Mực thứ hai là đỏ đích `#9E1B1E`, chỉ dùng cho vạch đích, lỗi và phút cuối đếm ngược. Mọi màu chữ đạt từ 7:1 trên cả ba nền giấy. Màu cỏ và cát của cảnh đua chỉ nằm trong cảnh đua. Khai báo một nơi.
- **Bố cục:** nhiều khoảng trống, một việc chính trên mỗi màn hình, đường kẻ mảnh thay cho hộp và bóng đổ, góc bo 4 đến 8px, không gradient, không kính mờ, không chữ in hoa giãn cách, không ảnh giữ chỗ.
- **Chữ:** Familjen Grotesk, có đủ dấu tiếng Việt, tải kèm ứng dụng.
- **Chữ tiếng Nhật:** Zen Kaku Gothic New, chỉ tải khi xem tiếng Nhật.
- **Ngôn ngữ:** **Anh là chính** (địa chỉ không có tiền tố), Nhật ở `/ja`, Việt ở `/vi`. Đổi ngôn ngữ giữ nguyên trang đang xem. Web không tự đổi ngôn ngữ theo máy; địa chỉ quyết định. Ba bản được viết riêng cho người đọc của từng tiếng, không dịch từng chữ. Tiếng Nhật dùng thể です・ます và thuật ngữ đua ngựa đúng của JRA.
- **Tên riêng:** bản Nhật hiện tên Nhật của giải, trường đua, ngựa, nài nếu có, không có thì dùng tên Anh. Bản Anh và Việt hiện tên Anh, kèm tên Nhật cỡ nhỏ.

### Ai cũng dùng được

Mục tiêu là **WCAG 2.2 mức AAA** cho mọi tiêu chí áp dụng được. Người lần đầu mua vé và người dùng trình đọc màn hình, chỉ dùng bàn phím, nhìn kém, tay run hay khó đọc đều phải tự mua được vé.

- **Nhìn:** chữ từ 7:1, thành phần và vòng focus từ 3:1; cỡ chữ gốc 18px, dòng cao từ 1.5, dòng dài tối đa 80 ký tự (40 chữ Nhật), không căn đều hai bên; phóng 400% không kéo ngang. Không dùng màu làm dấu hiệu duy nhất.
- **Bấm:** mọi ô bấm từ 44 × 44px. Ô ghế trên sơ đồ nhỏ hơn được khi danh sách ghế ngay cạnh có nút 44px cho cùng ghế đó. Thao tác kéo nào cũng có nút thay thế.
- **Bàn phím và trình đọc:** làm được mọi việc; vòng focus đặc 2px trở lên, không bị che; chuyển trang thì đưa focus và đọc tên trang mới; thứ tự tiêu đề đúng.
- **Dễ hiểu:** mỗi bước một câu hỏi, câu ngắn, từ thường ngày. Từ chuyên môn (furlong, G1, Listed, handicap) có giải thích ngay tại chỗ và trang thuật ngữ. Đoạn lịch sử có một câu tóm tắt dễ đọc. Tên riêng tiếng Nhật khó đọc có furigana ở bản Nhật. Trang "Cách mua vé" ba bước. Mục trợ giúp nằm cùng một chỗ ở mọi trang.
- **Không bị thúc ép:** còn 2 phút thì báo và cho bấm **thêm 10 phút, tối đa 2 lần** (con số nằm trong `settings`). Làm mới ghế tự động có nút tạm dừng. Đăng nhập lại không mất ghế hay chữ đã gõ. Không tự mở hộp, không tự chuyển trang.
- **Tránh sai:** luôn có bước xem lại trước khi trả tiền, huỷ vé, chuyển vé, xoá tài khoản. Lỗi nói rõ sai gì và sửa thế nào. Đăng nhập dán được mật khẩu, dùng được trình quản lý mật khẩu, không câu đố.
- **Tuỳ chọn hiển thị** ở chân mọi trang: cỡ chữ, tương phản mạnh, tắt chuyển động. Web nhớ lựa chọn; tôn trọng cài đặt của máy.
- **Nói thật:** trang "Hỗ trợ tiếp cận" ghi rõ đã kiểm tra gì, chỗ nào chưa đạt AAA và vì sao. Giữ ghế có hạn giờ là ngoại lệ đã biết của tiêu chí 2.2.3. Chỉ nhận "đạt AAA" khi đã được người khuyết tật dùng thử.

### Chuyển động

Cảm giác cần đạt: khán đài hạng nhất, không phải trò chơi. Chuyển động chậm rãi, ít, chính xác, và luôn nói lên điều gì đó: vật này là vật kia, đang đi tới hay quay lại, điều gì vừa đổi.

**Một nét chung:** đường rào trắng của trường đua. Nó tự vẽ ra khi mở trang chủ, chạy dọc dòng thời gian lịch sử, và thành vòng đếm ngược lúc giữ ghế.

| Lúc | Chuyển động |
|---|---|
| Mở trang chủ | Đường rào trắng vẽ một vòng quanh đường đua, ngựa vào chuồng, cuộc đua bắt đầu. Khoảng 1,6 giây, chỉ một lần mỗi lượt vào web. Chữ và nút đọc, bấm được ngay từ khung hình đầu |
| Từ danh sách vào chi tiết | Hình đường đua hoặc áo nài ở thẻ bay thành hình lớn ở đầu trang chi tiết. Quay lại thì ngược lại |
| Đổi bộ lọc mùa giải | Các dòng trượt về chỗ mới, dòng bị loại mờ đi; điểm trên bản đồ to nhỏ theo số giải |
| Dòng thời gian trường đua | Đường rào vẽ dần theo cuộn trang, mốc sáng lên khi tới |
| Chọn ghế | Ghế nhún nhẹ khi chọn; góc nhìn lướt từ ghế cũ sang ghế mới như đang đổi chỗ ngồi; tổng tiền chạy số |
| Giữ ghế | Vòng rào đếm ngược quanh thời gian còn lại, phút cuối đổi màu |
| Thanh toán xong | Tấm vé trượt ra khỏi khe, mã QR hiện sau cùng. Một lần duy nhất |
| Mở hộp, menu, báo lỗi | Từ đúng nút vừa bấm, dưới 200ms |

Quy tắc:
- Thời lượng 160ms (phản hồi), 320ms (đổi trạng thái), 480ms (chuyển trang); riêng cảnh mở đầu và tấm vé được dài hơn. Nhịp chung `cubic-bezier(.22, 1, .36, 1)`. Khai báo một nơi trong `globals.css`.
- Chỉ chuyển động `transform`, `opacity`, `clip-path` và nét vẽ SVG ngắn. Không làm xô lệch bố cục.
- Không bao giờ chặn thao tác: bấm được trong lúc đang chuyển, cuộn trang không bị chiếm quyền.
- Không dùng: mọi khối đều trượt lên khi cuộn, thẻ nào cũng nảy khi rê chuột, nền chuyển màu, hạt lấp lánh, con trỏ tự chế, tiếng động.
- Máy bật giảm chuyển động: bỏ mọi dịch chuyển, chỉ còn mờ dần dưới 160ms. Trình duyệt không hỗ trợ thì đổi ngay, chức năng y nguyên.
- Dùng `<ViewTransition>` của React 19.3 và CSS trước; không thêm thư viện chuyển động nếu hai thứ đó làm được.
- Đo được: trên máy bị làm chậm 4 lần, thao tác phản hồi dưới 200ms, dưới 5% khung hình vượt 33ms, độ xô lệch bố cục (CLS) dưới 0,02.

### Trang

| Trang | Nội dung chính |
|---|---|
| Trang chủ | Các ngày đua tiêu biểu, đường đua có cuộc đua đang chạy, bấm khán đài để mua |
| Mùa giải | Lịch và bản đồ hai nước; lọc theo nước, bang hoặc tỉnh, tháng, hạng giải, mặt sân; tìm theo tên. Khoảng 860 giải nên phân trang ở máy chủ |
| Chi tiết ngày đua | Giờ, chương trình, khán đài, sơ đồ ghế, góc nhìn từ ghế, đếm ngược giữ ghế |
| Thanh toán, kết quả | Tóm tắt đơn, chọn Stripe hoặc giả lập, trạng thái thật của đơn |
| Vé của tôi | Vé sắp tới, vé cũ, QR, huỷ, chuyển vé, đăng bán, hoá đơn |
| Chợ vé, rút thăm, danh sách chờ | Theo mục 4.7 |
| Kiểm tra hoá đơn | Mở từ QR, chỉ hiện số, ngày, tổng tiền và trạng thái |
| Ngựa, nài, trường đua | Danh sách và trang chi tiết; trường đua có dòng thời gian |
| Tài khoản | Đăng ký, xác minh, quên mật khẩu, hồ sơ, xoá tài khoản |
| Quản trị | Theo mục 4.1 |
| Soát vé | Một màn hình cho điện thoại |

### Cuộc đua trên trang chủ

- 8 ngựa chạy hơn một vòng, khoảng 30 giây: xuất phát từ chuồng, vượt nhau, bám rào trong, bung sức đoạn cuối, quay chậm lúc cán đích, bảng thứ hạng đổi theo.
- Kết quả ngẫu nhiên và công bằng: không số áo và **không ô xuất phát nào** có lợi thế. Bản mẫu chỉ công bằng theo số áo; ô số 1 của nó thắng 66% trong 2.000 cuộc thử, nên bộ tính thật đã sửa lại phần chạy cua và vượt.
- Mặt sân, chiều chạy và cự ly lấy từ dữ liệu trường đua, nên trường đua nào cũng có đường đua riêng. Bản đầu dùng hình bầu dục chung, chưa vẽ đúng từng khúc cua. Obihiro (đường thẳng) và đua xe ngựa dùng hình tĩnh.
- Mỹ dùng màu khăn yên theo số, Nhật dùng màu mũ theo ô xuất phát.
- Ghi rõ là mô phỏng giữa các nhà vô địch nhiều thời.
- Có nút tạm dừng. Tự dừng khi cuộn khỏi màn hình hoặc chuyển tab. Máy tắt hiệu ứng chuyển động thì hiện khung hình tĩnh và nút "Xem cuộc đua".
- Phần tính toán tách khỏi phần vẽ và nhận hạt giống ngẫu nhiên, để test được.

### Sơ đồ ghế

- Vừa màn hình từ 360px, không kéo ngang cả trang. Trên điện thoại phóng to từng khối để ô bấm đạt tối thiểu 24px, hướng tới 44px.
- Dùng được bằng bàn phím, và có danh sách ghế dạng chữ làm cách chọn thay thế.
- Ghế đã bán, đang giữ, đang chọn khác nhau cả hình lẫn màu.
- Trạng thái ghế làm mới mỗi 10 giây khi trang đang mở. Chưa dùng kết nối thời gian thực. **[đề xuất]**

## 7. Kỹ thuật

### 7.1 Công nghệ **[đề xuất]**

Next.js 16, React 19, TypeScript chế độ nghiêm ngặt, Tailwind CSS 4, PostgreSQL 18, Drizzle ORM với migration SQL, Better Auth, Stripe, next-intl, Zod, Vitest, Playwright. Người lập plan phải kiểm tra tài liệu của đúng phiên bản trước khi viết code.

Chọn Drizzle vì phần giữ ghế cần câu lệnh PostgreSQL cụ thể, và Drizzle cho viết gần với SQL.

### 7.2 Chia phần

```
src/
  app/            trang và API, chỉ nhận yêu cầu rồi gọi modules
  modules/
    catalog/      ngựa, nài, trường đua, sự kiện lịch sử
    race-days/    ngày đua, cuộc đua, giá, chính sách
    booking/      giữ ghế, đơn hàng, giới hạn vé
    payments/     cổng thanh toán, webhook, hoàn tiền
    tickets/      vé, QR, soát vé, chuyển vé
    invoicing/    hoá đơn, phiếu điều chỉnh, PDF
    demand/       rút thăm, danh sách chờ, chợ vé, nhắc mở bán
    identity/     tài khoản, phiên, quyền
    admin/        báo cáo, nhật ký
  race-sim/       mô phỏng và vẽ cuộc đua
  importer/       nhập trường đua và mùa giải từ CSV
  db/             schema, migration, seed
  ui/             thành phần giao diện dùng chung
```

- `modules` không import `app` hay React. Mỗi module chỉ lộ ra một file công khai. Công cụ lint chặn import sai chiều.
- Cổng thanh toán là một interface có hai bản cài đặt: Stripe và giả lập. Cả hai đi chung một đường xử lý sau webhook.
- Dữ liệu từ ngoài vào kiểm tra bằng Zod ở ranh giới. Bên trong tin vào kiểu dữ liệu.

### 7.3 Bảng chính

| Bảng | Ghi chú |
|---|---|
| `users`, `sessions`, ... | Do Better Auth quản lý, thêm `role` |
| `venues`, `stands`, `seats` | `venues` có quốc gia, múi giờ, mặt sân, chiều chạy, trạng thái. Vé đứng cũng là hàng trong `seats`, nên chỉ có một cơ chế giữ chỗ |
| `venue_events` | `source_url` bắt buộc; nội dung có cột tiếng Anh, Nhật và Việt |
| `race_series`, `race_days`, `races` | `race_series` là giải qua các năm; `races` có hạng, cự ly, trạng thái ngày, nguồn |
| `imports` | Mỗi lần nhập: file, số thêm, sửa, lỗi |
| `race_day_stands` | Giá và tiền tệ, **nguồn giá duy nhất** |
| `horses`, `jockeys`, `horse_titles`, `horse_jockeys` | Danh hiệu và quan hệ là hàng dữ liệu, không gộp thành chuỗi |
| `orders`, `order_items` | `order_items` chụp giá |
| `seat_claims` | Duy nhất theo (`race_day_id`, `seat_id`) |
| `packages`, `add_ons`, `race_day_add_ons` | Gói nhiều ngày, dịch vụ kèm và số lượng còn |
| `invoices`, `invoice_lines` | Bản chụp không sửa; phiếu điều chỉnh trỏ về hoá đơn gốc |
| `lottery_entries`, `waitlist_entries`, `resale_listings`, `ticket_transfers`, `alerts` | Mục 4.7 |
| `payments`, `refunds`, `payment_events` | `payment_events` duy nhất theo (cổng, mã sự kiện) |
| `tickets`, `check_ins` | Một lượt vào hợp lệ mỗi vé |
| `outbox` | Email và hoàn tiền chờ gửi |
| `settings`, `audit_logs` | Con số nghiệp vụ, nhật ký chỉ thêm |

Tiền lưu số nguyên theo đơn vị nhỏ nhất. JPY không có phần lẻ. Mọi thời điểm dùng `timestamptz`.

### 7.4 Chống bán trùng ghế

`seat_claims` có ràng buộc duy nhất trên (ngày đua, ghế), với trạng thái `held` hoặc `sold` và `expires_at`.

1. Mở giao dịch, khoá theo tài khoản để giới hạn 6 vé không bị lách.
2. Kiểm tra ngày đua đang bán và chưa đến giờ đóng.
3. Khoá các hàng trong `seats` theo thứ tự mã, gồm cả ghế của đơn cũ sắp bỏ, rồi mới chèn. Thử với 300 yêu cầu đổi ghế chéo nhau: không khoá trước thì 63 yêu cầu bị khoá chéo, khoá trước thì không còn. Nếu trùng, chỉ được thay hàng đang `held` và đã hết hạn.
4. Số ghế lấy được khác số ghế yêu cầu thì huỷ toàn bộ giao dịch.

Ghế hết hạn được coi là trống ngay lúc đọc, nên không phụ thuộc tác vụ dọn dẹp. Thanh toán thành công đổi `held` thành `sold`. Huỷ vé thì xoá hàng, hoặc giữ cho người đầu danh sách chờ nếu có.

Vé đứng: hệ thống tự lấy các suất trống, bỏ qua suất đang bị giao dịch khác khoá. Gói nhiều ngày chèn ghế của mọi ngày trong cùng giao dịch. Chuyển vé và chợ vé đổi chủ trong một giao dịch có khoá vé.

### 7.5 Tác vụ nền

Email, hoá đơn và hoàn tiền ghi vào `outbox` trong cùng giao dịch với thay đổi nghiệp vụ, rồi gửi ngay sau khi trả lời khách. Một API nội bộ có khoá bí mật chạy theo lịch để gửi lại phần lỗi, dọn đơn hết giờ, chuyển lượt danh sách chờ, quay thăm, tạo mùa dự kiến và làm mới demo. Không thêm Redis hay dịch vụ hàng đợi.

### 7.6 Bảo mật

- Quyền kiểm tra trong `modules` ở máy chủ, không dựa vào việc ẩn nút.
- Giới hạn số lần thử đăng nhập, đăng ký, quên mật khẩu và giữ ghế.
- Chữ ký QR và webhook dùng khoá bí mật trong biến môi trường. Ứng dụng từ chối khởi động nếu thiếu biến.
- Chỉ lưu tên và email; thông tin công ty chỉ lưu khi khách tự nhập để xuất hoá đơn. Bỏ ngày sinh và tải ảnh đại diện. **[đề xuất]**
- Nhật ký ghi ai, lúc nào, làm gì với ngày đua, giá, đơn và vai trò.

### 7.7 Chế độ demo

- Nút "Dùng thử" đăng nhập thẳng vào tài khoản mẫu theo vai trò, không công khai mật khẩu.
- Mỗi đêm: xoá đơn, vé và hoá đơn, đưa nội dung về dữ liệu gốc. Tài khoản tự đăng ký bị xoá sau 30 ngày. Web nói rõ điều này khi đăng ký.
- Quản trị demo không đổi được vai trò, không xem được email của người đăng ký thật, không gửi được email tới địa chỉ tuỳ ý.
- Ứng dụng từ chối khởi động nếu khoá Stripe là khoá thật.

### 7.8 Hạ tầng

- `docker compose up` chạy ứng dụng, PostgreSQL và hộp thư thử.
- GitHub Actions: kiểm tra kiểu, lint, test, build cho mỗi pull request.
- Có link chạy thật với database quản lý sẵn. Nơi đặt chọn lúc lập plan sau khi kiểm tra gói miễn phí hiện hành; ứng dụng phải chạy được bằng Docker để không bị trói vào một nhà cung cấp.
- Log có cấu trúc và một địa chỉ kiểm tra tình trạng.

## 8. Xử lý lỗi

| Tình huống | Khách thấy |
|---|---|
| Ghế vừa bị người khác giữ | Tên ghế đã mất, các ghế khác vẫn được chọn |
| Hết giờ giữ | Thông báo và nút chọn lại, không mất ngày đua đang xem |
| Thẻ bị từ chối | Lý do và nút thử lại, kèm thời gian giữ còn lại |
| Chưa nhận được thông báo thanh toán | "Đang xác nhận", tự cập nhật, không báo thất bại sớm |
| Gửi email lỗi | Vé vẫn có trong "Vé của tôi", email gửi lại sau |

## 9. Kiểm thử

- **Nghiệp vụ thuần:** mốc hoàn tiền (đúng 7 ngày, đúng 48 giờ), làm tròn USD và JPY, tạo mùa dự kiến, múi giờ.
- **Với PostgreSQL thật:** 50 yêu cầu đồng thời vào một ghế chỉ một thành công; giới hạn 6 vé khi gửi song song; webhook gửi trùng; tiền về muộn trong cả hai trường hợp; huỷ ngày đua chạy lại không hoàn trùng; hai máy quét cùng một vé.
- **Quy trình nâng cao:** hai người mua cùng vé trên chợ; quét vé đang đăng bán bị từ chối; danh sách chờ hết hạn chuyển đúng người; cùng hạt giống cho cùng kết quả thăm; gói thiếu ghế một ngày thì không giữ ngày nào.
- **Hoá đơn:** tổng các dòng bằng tiền đã thu, tiền trước thuế cộng thuế bằng tổng, với USD và JPY; số không trùng khi 50 đơn trả tiền cùng lúc; mở PDF kiểm tra logo, tên, dấu tiếng Việt và chữ Nhật.
- **Dữ liệu:** đủ số trường đua và giải theo mục 5.1; nhập hai lần không tạo trùng; mọi sự kiện lịch sử có nguồn.
- **Trên trình duyệt:** mua vé → QR → soát vé → quét lại; huỷ và hoàn tiền; admin đổi giá; chạy ở khổ máy tính và 390px, cả ba ngôn ngữ.
- **Mô phỏng đua:** cùng hạt giống cho cùng kết quả; qua nhiều lượt không ngựa nào áp đảo.
- **Ngôn ngữ:** ba file dịch cùng bộ khoá, không còn chữ của tiếng khác lẫn vào; tải một hoá đơn bằng ba ngôn ngữ cho cùng số hoá đơn và cùng con số.
- **Chuyển động:** đo theo mức ở mục 6; bật giảm chuyển động thì không còn dịch chuyển nào; bấm liên tiếp trong lúc chuyển trang không mất lượt bấm.
- **Tiếp cận:** axe với cả nhóm luật AAA trên mọi trang và mọi trạng thái (lỗi, đang tải, hộp mở); mua được vé chỉ bằng bàn phím; đi hết luồng mua bằng cây tiếp cận như trình đọc màn hình; phóng 400%; chế độ tương phản cao của Windows; đo mọi ô bấm từ 44px. Một phần là kiểm tra bằng tay, ghi kết quả vào báo cáo.
- **Tốc độ:** nội dung chính của trang chủ hiện trong 2,5 giây trên mạng 4G giả lập; phần mô phỏng tải sau.

## 10. Thứ tự làm

Mỗi giai đoạn chạy được và có một plan riêng.

| Giai đoạn | Kết quả |
|---|---|
| 0. Nền móng | Dự án mới, Docker, database, CI, bộ giao diện chung, logo; gỡ mật khẩu khỏi README |
| 1. Nội dung | Trang chủ có cuộc đua, trang mùa giải, ngựa, nài, trường đua, dòng thời gian; công cụ nhập với 25 trường đua và 249 giải của Nhật |
| 2. Dữ liệu Mỹ | Trường đua và 616 giải của Mỹ, bổ sung lịch sử. Chạy song song được với giai đoạn 3 và 4 |
| 3. Tài khoản và giữ ghế | Đăng ký, đăng nhập, bộ lọc và so sánh chỗ, sơ đồ ghế, góc nhìn, vé đứng, chọn giúp ghế, giữ ghế |
| 4. Thanh toán, vé, hoá đơn | Stripe, giả lập, vé QR, email, dịch vụ kèm, **hoá đơn PDF**, huỷ và hoàn tiền |
| 5. Quản trị và soát vé | Màn hình quản trị, nhật ký, quét QR |
| 6. Ra mắt lần đầu | Chế độ demo, deploy, kiểm tra tiếp cận và tốc độ, README mới |
| 7. Bán vé nâng cao | Chuyển vé, chợ vé, danh sách chờ, rút thăm, gói nhiều ngày, nhắc mở bán |
| 8. Dữ liệu đợt 2 | Giải địa phương Nhật, đua ngựa kéo, đua xe ngựa Mỹ |

Ra mắt ở giai đoạn 6 để có link portfolio sớm, rồi mới thêm phần nâng cao.

Bản mới làm trên nhánh riêng trong cùng repo và thay thế code cũ. Bản cũ được gắn thẻ `v1-coursework` để xem lại. Tài liệu môn học trong `docs/` giữ nguyên.

## 11. Để lại cho người lập plan

Thư viện quét QR, tạo PDF và bản đồ, nhà cung cấp email, nơi deploy, cách chia thành phần giao diện, và chi tiết cột phụ của các bảng.
