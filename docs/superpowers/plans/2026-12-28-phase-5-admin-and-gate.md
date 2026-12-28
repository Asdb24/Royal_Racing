# Giai đoạn 5: Quản trị và soát vé Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Người vận hành đổi giá, mở bán, huỷ ngày đua, hoàn tiền và soát vé ngay trên web, không sửa code; mọi việc để lại dấu vết.

**Architecture:** Nghiệp vụ nằm trong `src/modules/admin` và `src/modules/gate`, nhận `actor: Viewer` và tự kiểm quyền. Mỗi thay đổi ghi `audit_logs` trong cùng giao dịch với thay đổi đó. Trang quản trị dùng Server Actions, chạy được khi tắt JavaScript.

**Tech Stack:** Như giai đoạn 4. Thư viện đọc QR chọn ở Task 5, sau khi thử trên Safari iPhone.

**Spec:** `docs/superpowers/specs/2026-12-28-royal-racing-rebuild-design.md` (4.1, 4.2, 4.5, 4.6, 6, 7.3, 7.6, 7.7, 8).

## Global Constraints

- Mọi ràng buộc của các giai đoạn trước và lộ trình. WCAG 2.2 AAA, ba ngôn ngữ.
- Quyền kiểm trong module, không dựa vào ẩn nút hay layout. Không đủ quyền: trang trả 404, không lộ trang có tồn tại.
- Không có tài khoản quản trị viết sẵn. Người đầu tiên: `npm run admin:grant -- <email>` chạy trên máy chủ, chỉ nhận tài khoản đã đăng ký và đã xác minh email.
- Thứ tự khoá như lộ trình. `audit_logs` chỉ thêm: trigger chặn UPDATE, DELETE, TRUNCATE.
- Nhật ký không chứa mật khẩu, token, email; lưu id và giá trị trước, sau của trường đã đổi.
- Việc không quay lại được (huỷ ngày đua, hoàn tiền) có bước xem trước: bao nhiêu đơn, bao nhiêu tiền theo từng loại tiền tệ, rồi mới xác nhận.
- Hai quản trị sửa cùng một mục: người lưu sau được báo dữ liệu đã đổi, không ghi đè âm thầm.

## Review Focus

1. Hạ quyền một quản trị đang mở trang: thao tác kế tiếp phải bị từ chối. (Task 1)
2. Đổi giá đúng lúc khách đang giữ ghế: đơn cũ giữ giá cũ, đơn mới theo giá mới. (Task 2)
3. Nhập giá USD `12.345`, `-1`, `1e9`, giá JPY có phần lẻ: báo lỗi rõ, không làm tròn âm thầm. (Task 2)
4. Hai máy quét một vé cùng lúc: đúng một máy "Mời vào". (Task 5)
5. Người quản trị cuối cùng tự hạ quyền hoặc tự xoá tài khoản: bị chặn. (Task 1)

### Task 1: Nền quản trị

**Files:** `src/modules/admin/{index,actor,audit,roles,settings}.ts`, `src/db/schema/audit.ts`, `scripts/admin-grant.mjs`, `src/app/[locale]/admin/{layout,page}.tsx`, `src/app/[locale]/admin/{settings,audit,users}/page.tsx`, `src/ui/admin/**`, `messages/*/admin.json`

**Interfaces:**
- `requireActor(viewer, ...roles)`: `Result<Viewer, 'UNAUTHENTICATED' | 'FORBIDDEN'>`; đọc lại `role` từ database trong giao dịch, không tin phiên cũ
- `recordAudit(tx, { actorId, action, entity, entityId, before, after })`
- `updateSettings(db, actor, { expectedVersion, values })`: lỗi `STALE`, `INVALID` kèm từng trường
- `changeRole(db, actor, { userId, role })`: lỗi `LAST_ADMIN`, `NOT_FOUND`
- `listAudit(db, actor, { entity?, page })`

**Kiểm:** hạ quyền giữa chừng; hai admin hạ quyền lẫn nhau cùng lúc còn ít nhất một; sửa nhật ký bằng SQL bị chặn; đổi số phút giữ ghế có hiệu lực với lần giữ sau, không đổi đơn đang giữ; đổi `settings` không đổi chính sách hoàn của ngày đã mở bán.

### Task 2: Ngày đua và giá

**Files:** `src/modules/admin/race-days/{index,status,prices,list}.ts`, `src/app/[locale]/admin/race-days/{page,[slug]/page}.tsx`

**Interfaces:**
- `changeRaceDayStatus(db, actor, { raceDayId, from, to })`: chỉ `draft → on_sale → closed → finished`; mở lại `closed → on_sale` khi chưa tới giờ đóng bán. Huỷ đi qua Task 4, không có trong hàm này
- `updateStandPrices(db, actor, { raceDayId, expectedVersion, prices: { standId, priceMinor }[] })`: lỗi `STALE`, `INVALID_PRICE`
- `parseMoney(input, currency)`: `Result<number, 'FORMAT' | 'TOO_PRECISE' | 'OUT_OF_RANGE'>`
- `listAdminRaceDays(db, actor, { q, country, status, month, page })`: kèm số ghế đã bán, đang giữ, còn trống

**Kiểm:** mở bán thì chụp chính sách hoàn vé; mở bán ngày không có giá bị chặn; mở bán ngày đã qua bị chặn; đổi giá trong lúc 50 người giữ ghế: mỗi đơn đúng một giá cho cùng khán đài; trang danh sách với 2.400 ngày đua dưới 300 ms ở database.

### Task 3: Nội dung

Ngựa, nài, trường đua, sự kiện lịch sử: sửa và thêm, `source_url` bắt buộc với sự kiện. Nhập dữ liệu mùa giải: tải CSV, xem trước số thêm, sửa, lỗi theo dòng, rồi mới ghi; dùng lại `src/importer`.

### Task 4: Đơn hàng, hoàn tiền, huỷ ngày đua (sau giai đoạn 4)

Tìm đơn, xem dòng thời gian của đơn, hoàn một đơn kèm lý do, huỷ ngày đua có xem trước, danh sách refund thất bại và việc nền chết với nút chạy lại. Dùng `refundOrder`, `cancelRaceDay`, `listFailedRefunds`, `retryFailedRefund`, `listDeadJobs`, `retryDeadJob` của giai đoạn 4, không viết lại.

### Task 5: Soát vé (sau giai đoạn 4)

`checkIn(db, { code, raceDayId, gate, staffId })`: `ADMITTED | ALREADY_USED | WRONG_DAY | INVALID` kèm lý do. Bảng `check_ins`, một lượt vào hợp lệ mỗi vé. Quản trị mở cổng cho một ngày đua; nhân viên chọn ngày và cổng khi vào ca. Một màn hình điện thoại: quét camera hoặc nhập mã, kết quả cả màn hình bằng chữ, âm báo và rung tắt được. Mất mạng: nói rõ chưa ghi nhận, không báo "Mời vào".

### Task 6: Kiểm tra cuối giai đoạn

Toàn bộ test trên PostgreSQL thật, e2e ba ngôn ngữ, axe AAA, thử leo quyền trên mọi action.
