# Royal Racing: lộ trình

**Bản thiết kế:** [2026-12-28-royal-racing-rebuild-design.md](../specs/2026-12-28-royal-racing-rebuild-design.md)

Bản thiết kế gồm nhiều phần độc lập, nên mỗi giai đoạn có một plan riêng. Plan của một giai đoạn được viết **ngay trước khi làm**, dựa trên code thật của giai đoạn trước. File này giữ những quyết định chung để các giai đoạn khớp nhau.

## Các giai đoạn

| # | Giai đoạn | Plan | Cần trước | Xong khi |
|---|---|---|---|---|
| 0 | Nền móng | [phase-0-foundation](2026-12-28-phase-0-foundation.md) | | Trang vỏ ba ngôn ngữ chạy bằng Docker, CI xanh |
| 1 | Nội dung và dữ liệu Nhật | [phase-1-content](2026-12-28-phase-1-content.md) | 0 | 25 trường đua, 249 giải Nhật, cuộc đua chạy trên trang chủ |
| 2 | Dữ liệu Mỹ | viết sau giai đoạn 1 | 1 | 616 giải Mỹ, danh sách trường đua đã lọc, test đếm xanh |
| 3 | Tài khoản và giữ ghế | [phase-3-accounts-and-seats](2026-12-28-phase-3-accounts-and-seats.md) | 1 | 50 yêu cầu cùng một ghế, đúng một thành công |
| 4 | Thanh toán, vé, hoá đơn | [phase-4-payments-tickets-invoices](2026-12-28-phase-4-payments-tickets-invoices.md) | 3 | Mua, nhận QR, hoá đơn PDF, huỷ và hoàn tiền |
| 5 | Quản trị và soát vé | viết sau giai đoạn 4 | 4 | Đổi giá không sửa code; quét vé lần hai báo đã dùng |
| 6 | Ra mắt | viết sau giai đoạn 5 | 5 | Link chạy thật, chế độ demo, README mới |
| 7 | Bán vé nâng cao | viết sau giai đoạn 6 | 6 | Chuyển vé, chợ vé, danh sách chờ, rút thăm, gói nhiều ngày |
| 8 | Dữ liệu đợt 2 | viết sau giai đoạn 2 | 2 | Giải địa phương Nhật, ngựa kéo, xe ngựa Mỹ |

Giai đoạn 2 không chạm vào code nghiệp vụ, nên làm song song được với 3 và 4.

## Phiên bản đã thử chạy cùng nhau

Thử ngày 2026-12-28 trong dự án nháp: build, lint, tạo migration, chạy migration và test đều qua.

| Gói | Bản | Lưu ý |
|---|---|---|
| Node | 26 | `engines: ">=24"` |
| next, eslint-config-next | 16.5.3 | `middleware.ts` nay là `proxy.ts`; `next lint` đã bị bỏ |
| react, react-dom | 19.3.1 | |
| typescript | **6.0.3** | Không dùng 7.x: `eslint-config-next` và `typescript-eslint` yêu cầu dưới 6.1 |
| eslint | **9.39.5** | Bản đã thử; chưa thử 10 |
| tailwindcss, @tailwindcss/postcss | 4.3.5 | Token khai báo bằng `@theme` |
| next-intl | 4.17.5 | Đọc ngôn ngữ bằng `next/root-params` |
| drizzle-orm / drizzle-kit | 0.45.4 / 0.31.11 | Trang tài liệu hiện viết cho bản 1.0 rc, cú pháp có thể khác |
| pg | 8.23.1 | |
| zod | 4.6.7 | |
| vitest / vite | 5.1.2 / 8.4.6 | |
| @electric-sql/pglite | 0.6.4 | PostgreSQL trong bộ nhớ cho test nhanh |
| @playwright/test | 1.66.1 | |
| csv-parse | 7.0.3 | |

npm 12 chặn script cài đặt mặc định. Build đã chạy được mà không cần cho phép script nào.

## Quy ước cho mọi giai đoạn

- **Chiều phụ thuộc:** `app` và `ui` gọi `modules`; `modules` gọi `db`. `modules` không import React, Next, `@/app`, `@/ui`. ESLint chặn.
- **File nhỏ:** mỗi file một việc. File nguồn tối đa 250 dòng, file test 400, component React 150, hàm 60; ESLint `max-lines` và `max-lines-per-function` chặn. Chia theo trách nhiệm, không có file `utils` hay `helpers`. Miễn trừ: file do công cụ sinh ra và file dữ liệu.
- **Cửa ra của module:** chỉ `src/modules/<tên>/index.ts` được import từ ngoài.
- **Database là tham số đầu tiên:** mọi hàm nghiệp vụ nhận `db: Db`. Nhờ vậy test truyền database riêng.
- **Lỗi nghiệp vụ là giá trị trả về:** `{ ok: true, value } | { ok: false, error: <mã> }`. Chỉ ném ngoại lệ khi hệ thống hỏng.
- **Thời gian:** cột `timestamptz`; hạn giữ ghế và giờ đóng bán so với `now()` của database.
- **Tiền:** số nguyên theo đơn vị nhỏ nhất, kèm `currency`.
- **Test database:** PGlite cho truy vấn và ràng buộc. Từ giai đoạn 3, mọi test có nhiều kết nối cùng lúc chạy trên **PostgreSQL thật**, vì PGlite chỉ có một kết nối.
- **Ngôn ngữ:** `en` mặc định, không tiền tố; `ja` ở `/ja`; `vi` ở `/vi`. `type Locale = 'en' | 'ja' | 'vi'`, `localeDetection: false`. Mọi nơi trong các plan ghi hai ngôn ngữ đều là ba. Dữ liệu có cột `…En`, `…Ja`, `…Vi`.
- **Màu:** `paper #FAFAF7`, `surface #FFFFFF`, `mist #EFF2EC`, `turf #14553A`, `ink #0D3323`, `muted #3F5249`, `field #6F8077`, `rule #D8DED8`, `finish #9E1B1E`. Thay cho mọi mã màu cũ ghi trong các plan.
- **Tiếp cận:** WCAG 2.2 AAA theo mục 6 bản thiết kế. Mọi chỗ trong plan ghi ô bấm 24px thì hiểu là 44px, trừ ô trên sơ đồ ghế có danh sách thay thế. axe chạy với thẻ `wcag2a, wcag2aa, wcag2aaa, wcag21a, wcag21aa, wcag22aa, best-practice`.
- **Chuyển động:** theo mục 6 bản thiết kế. Token `--motion-fast: 160ms`, `--motion-base: 320ms`, `--motion-page: 480ms`, `--ease-rail: cubic-bezier(.22, 1, .36, 1)` trong `globals.css`. Trang chi tiết và thẻ dùng chung tên `<ViewTransition>`: `course-<slug>`, `silk-<slug>`.
- **Tài khoản:** không viết sẵn tài khoản hay mật khẩu nào trong code, dữ liệu mẫu, README hay image. Khách tự đăng ký. Quản trị đầu tiên là một tài khoản đăng ký bình thường, được nâng quyền bằng lệnh chạy trên máy chủ (`npm run admin:grant -- <email>`, giai đoạn 5). Tài khoản dùng thử ở giai đoạn 6 không có mật khẩu. Test tự tạo tài khoản ngẫu nhiên.
- **Thứ tự khoá trong giao dịch:** `race_days` theo `id` → `users` → `orders` → `payments` theo `id` → `seats` theo `id` → `seat_claims` → `tickets` theo `id` → `invoice_counters`. Không đảo.
- **Nhánh:** mỗi giai đoạn một nhánh và một pull request vào `rebuild`. Chủ repo đã đồng ý push và mở pull request; gộp thì để chủ repo quyết.

## Giao diện hàm giữa các giai đoạn

Các tên dưới đây chốt sớm để plan sau không đặt lệch nhau.

| Giai đoạn | Hàm |
|---|---|
| 3 | `holdSeats(db, { userId, raceDayId, seatIds, locale })`, lỗi: `SEATS_TAKEN` (kèm danh sách ghế), `LIMIT_EXCEEDED`, `SALES_CLOSED`, `EMAIL_NOT_VERIFIED` |
| 3 | `findBestSeats(db, { raceDayId, count, maxPriceMinor })` |
| 4 | `settlePayment(db, event)`: một đường duy nhất cho Stripe và cổng giả lập, chạy lại không đổi kết quả |
| 4 | `quoteRefund(ticket, firstRaceAt, now, policy)`: hàm thuần, trả số tiền |
| 4 | `issueInvoice(db, orderId)`, `issueAdjustment(db, refundId)`, `renderInvoicePdf(invoice, locale)`, với `locale` là ngôn ngữ web đang dùng lúc tải |
| 5 | `checkIn(db, { code, raceDayId, gate, staffId })`, kết quả: `ADMITTED`, `ALREADY_USED`, `WRONG_DAY`, `INVALID` |

## Phải kiểm tra khi viết plan từng giai đoạn

- **2:** danh sách giải của TOBA chặn tải tự động (HTTP 403), cần người tải bằng trình duyệt. Lọc 74 mục trường đua Mỹ: loại trùng, đánh dấu nơi đã đóng.
- **3:** đã kiểm tra, xem đầu plan giai đoạn 3. Nhà cung cấp email thật chọn ở giai đoạn 6.
- **4:** đơn `cancelled` do khách chọn lại ghế vẫn có thể nhận tiền về muộn: phải hoàn 100%. Thời hạn ngắn nhất của phiên Stripe Checkout là 30 phút, dài hơn 10 phút giữ ghế, nên phải chủ động huỷ phiên và xử lý tiền về muộn. Hoá đơn dùng pdfkit 0.21.0, qrcode 1.5.4 và phông Noto Sans JP từ `@expo-google-fonts/noto-sans-jp` 0.4.4 (giấy phép OFL). Đã thử ngày 2026-12-28: một phông có đủ dấu tiếng Việt và chữ Nhật, chữ trong file đọc lại được, file khoảng 16 KB, dựng khoảng 0,1 giây, cùng dữ liệu cho file giống từng byte.
- **5:** thư viện quét QR trên Safari iPhone; camera cần HTTPS.
- **6:** gói miễn phí hiện hành của nơi đặt ứng dụng và database, nhất là việc chạy theo lịch và ngủ khi không ai dùng.
