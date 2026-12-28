# Giai đoạn 4: Thanh toán, vé, hoá đơn Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Khách trả tiền cho đơn đang giữ, nhận vé QR và hoá đơn PDF theo ngôn ngữ đang xem, huỷ từng vé và được hoàn đúng số tiền, dù thông báo thanh toán đến trùng, đến muộn hay sai thứ tự.

**Architecture:** Mọi cổng thanh toán đổi thông báo của mình thành một `PaymentEvent` rồi gọi `settlePayment`, nơi duy nhất được đổi đơn sang `paid`. Email và lệnh hoàn tiền ghi vào `outbox` trong cùng giao dịch, gửi sau. Hoá đơn là bản chụp không sửa; PDF vẽ lại từ bản chụp mỗi lần tải.

**Tech Stack:** Như giai đoạn 3, thêm stripe 23.4.0, pdfkit 0.21.0, qrcode 1.5.4, `@expo-google-fonts/noto-sans-jp` 0.4.4, ics 3.14.0.

**Spec:** `docs/superpowers/specs/2026-12-28-royal-racing-rebuild-design.md` (mục 4.4, 4.5, 4.7 phần dịch vụ kèm và lịch, 4.8, 6, 7.5, 7.6, 8, 9). Quy ước chung: `docs/superpowers/plans/2026-12-28-royal-racing-roadmap.md`.

## Đã kiểm tra trước khi viết plan (2026-12-28)

- Stripe: phiên Checkout sống từ 30 phút đến 24 giờ, huỷ sớm được khi còn `open` ([nguồn](https://docs.stripe.com/api/checkout/sessions/create)). Thông báo có thể đến hơn một lần và không theo thứ tự ([nguồn](https://docs.stripe.com/webhooks)). Mức thu nhỏ nhất: 0,50 USD và 50 JPY; JPY không có phần lẻ ([nguồn](https://docs.stripe.com/currencies)). Trang thanh toán có cả `en`, `ja`, `vi`.
- pdfkit với Noto Sans JP: đủ dấu tiếng Việt và chữ Nhật, chữ chọn và chép được, khoảng 16 KB, cùng đầu vào cho file giống hệt từng byte.

## Global Constraints

- Mọi ràng buộc của giai đoạn 0, 1, 3 vẫn áp dụng, gồm WCAG 2.2 AAA và bảng màu trong lộ trình.
- Chỉ `settlePayment` được đổi đơn sang `paid`. Trang cảm ơn chỉ đọc trạng thái.
- Thứ tự khoá: `users` → `orders` → `seats` theo `id` → `seat_claims` → `tickets` theo `id` → `invoice_counters`. Không gọi mạng khi đang mở giao dịch.
- Hoàn tiền: trên 7 ngày 100%, từ 7 ngày đến 48 giờ 50%, dưới 48 giờ không huỷ. Tính từ `race_days.firstRaceAt`, làm tròn xuống. Đúng 7 ngày là 50%; đúng 48 giờ là 50%.
- Mỗi ngày đua chụp chính sách hoàn vé lúc mở bán. Đổi `settings` không đổi vé đã bán.
- Tổng tiền hoàn của một đơn không bao giờ vượt tiền đã thu.
- Số hoá đơn `RR-<năm>-<6 chữ số>`, không trùng, không nhảy; năm tính theo UTC. Hoá đơn và phiếu điều chỉnh dùng chung một dãy số.
- Giá đã gồm thuế. Thuế suất demo trong `settings`: Nhật 10%, Mỹ 6%. File luôn ghi "DEMO, không có giá trị thuế" bằng đúng ngôn ngữ của file.
- Ngôn ngữ file PDF là ngôn ngữ web lúc bấm tải; bản kèm email là ngôn ngữ của đơn.
- Khoá Stripe chỉ nhận loại thử (`sk_test_`, `rk_test_`); khoá thật thì ứng dụng không khởi động. Không có khoá thì chỉ hiện cổng giả lập, web vẫn chạy đủ. Khoá do chủ dự án tự điền vào `.env`; không ghi vào repo, log hay báo cáo.
- Không lưu số thẻ. Chỉ lưu 4 số cuối và hãng thẻ do cổng trả về.

## Quyết định thêm của plan này

- Dịch vụ kèm được huỷ cùng vé **cuối cùng** còn hiệu lực của đơn, theo cùng tỉ lệ hoàn. Không huỷ lẻ dịch vụ.
- Đơn `cancelled` (khách đã chọn lại ghế) mà tiền về: luôn hoàn 100%, không giành lại ghế, vì khách đã chọn thứ khác.
- Tiền về muộn mà lấy lại ghế sẽ vượt 6 vé, ngày đua đã đóng bán, đã huỷ, hoặc tài khoản đã xoá: hoàn 100%.
- Số tiền cổng báo khác số tiền của đơn: không xuất vé, hoàn 100% số đã thu, ghi nhật ký lỗi.

## Review Focus

1. Hai thông báo cùng một thanh toán nhưng khác mã sự kiện, đến cùng lúc: đúng một bộ vé, một hoá đơn. (Task 3)
2. Tiền về sau khi khách đã chọn lại ghế khác: đơn cũ được hoàn 100%, đơn mới không bị đụng tới. (Task 3)
3. Bấm huỷ một vé hai lần, hoặc huỷ hai vé của cùng một đơn cùng lúc: không hoàn trùng, tổng hoàn không vượt tiền thu. (Task 5)
4. Tên công ty có emoji, chữ Ả Rập hay dài 200 ký tự: PDF vẫn xuất, chữ không tràn khung, ký tự lạ thay bằng `□`, không làm hỏng file. (Task 6)
5. Đoán mã đơn hoặc số hoá đơn của người khác: trả 404 giống hệt mã không tồn tại. (Task 4, 6)

## File Structure

```
src/modules/payments/{index,events,settle,simulator,stripe,refunds}.ts
src/modules/tickets/{index,issue,qr,cancel,refund-policy,calendar}.ts
src/modules/invoicing/{index,issue,numbering,tax,snapshot,verify}.ts
src/modules/invoicing/pdf/{render,layout,labels}.ts
src/modules/outbox/{index,enqueue,run}.ts
src/app/[locale]/checkout/[code]/{page,actions}.tsx
src/app/[locale]/orders/[code]/page.tsx
src/app/[locale]/tickets/page.tsx
src/app/[locale]/invoices/verify/[token]/page.tsx
src/app/[locale]/pay/simulator/[ref]/page.tsx
src/app/api/{webhooks/stripe,webhooks/simulator,invoices/[number],tickets/[code]/calendar,internal/jobs}/route.ts
```

---

### Task 1: Bảng dữ liệu và chính sách

**Files:**
- Modify: `src/db/schema.ts`, `src/env.ts`, `.env.example`, `src/importer/apply.ts`
- Create: `drizzle/`, `src/modules/tickets/refund-policy.ts`, `src/modules/invoicing/tax.ts`
- Test: `src/modules/tickets/refund-policy.test.ts`, `src/modules/invoicing/tax.test.ts`, `src/db/schema.test.ts`

**Interfaces:**
- Produces:
  - `type RefundPolicy = { fullBeforeHours: number; partialBeforeHours: number; partialBps: number }`, mặc định `{ 168, 48, 5000 }`
  - `quoteRefund(input: { paidMinor: number; firstRaceAt: Date; now: Date; policy: RefundPolicy }): { allowed: true; amountMinor: number; bps: number } | { allowed: false }`
  - `splitTax(totalMinor: number, rateBps: number): { netMinor: number; taxMinor: number }`, thuế làm tròn xuống, `net + tax === total`

| Bảng | Cột |
|---|---|
| `payments` | orderId, gateway (`stripe`/`simulator`), gatewayRef (duy nhất theo cổng), chargeRef?, amountMinor, currency, status (`open`/`succeeded`/`declined`/`expired`), cardBrand?, cardLast4?, paidAt?, createdAt |
| `payment_events` | khoá chính (gateway, eventId), type, receivedAt |
| `refunds` | paymentId, orderId, amountMinor, reason (`customer`/`admin`/`race_day_cancelled`/`late_payment`/`amount_mismatch`), note?, key (duy nhất), status (`queued`/`sent`/`succeeded`/`failed`), gatewayRef?, createdAt |
| `tickets` | code (`T` + 11 ký tự như mã đơn), orderId, orderItemId, raceDayId, seatId, holderId?, status (`valid`/`used`/`cancelled`), qrVersion, cancelledAt?; chỉ mục duy nhất (raceDayId, seatId) `where status <> 'cancelled'` |
| `add_ons`, `race_day_add_ons`, `order_add_ons` | loại (`parking`/`meal`/`shuttle`), tên ba ngôn ngữ; giá, số lượng; số đã đặt và giá chụp |
| `invoices` | number (duy nhất), year, seq, kind (`invoice`/`adjustment`), originalId?, orderId, refundId?, snapshot (`jsonb`), totalMinor, currency, issuedAt; duy nhất (orderId) `where kind = 'invoice'`, duy nhất (refundId) |
| `invoice_counters` | year (khoá chính), last |
| `outbox` | kind, payload, dedupeKey (duy nhất), attempts, nextAttemptAt, lockedUntil?, doneAt?, lastError? |

  Thêm: `race_days.refundPolicy` (`jsonb`), `orders.billing` (`jsonb`: tên công ty, địa chỉ, mã số thuế, đều tuỳ chọn), `orders.addOnsMinor`, `orders.taxRateBps`. `snapshot` không có quyền sửa: trigger chặn `UPDATE` trên `invoices`.
- Biến môi trường: bắt buộc `TICKET_SECRET`, `PAYMENT_SIMULATOR_SECRET`, `JOBS_SECRET` (từ 32 ký tự, khác nhau); tuỳ chọn, phải có cả hai hoặc không có cái nào: `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`.

- [ ] **Step 1: Test thất bại**

```ts
const at = (h: number) => new Date(first.getTime() - h * 3_600_000);
it.each([[168.001, 28000], [168, 14000], [48, 14000]])('%s giờ trước hoàn %s', (h, amount) => expect(quote(28000, at(h))).toMatchObject({ allowed: true, amountMinor: amount }));
it('dưới 48 giờ một mili giây thì không cho', () => expect(quote(28000, new Date(at(48).getTime() + 1))).toEqual({ allowed: false }));
it('làm tròn xuống', () => { expect(quote(12345, at(72)).amountMinor).toBe(6172); expect(quote(101, at(72)).amountMinor).toBe(50); });
it.each([[28000, 600], [3300, 1000], [1, 1000], [0, 600]])('thuế cộng tiền trước thuế bằng tổng', (t, r) => { const s = splitTax(t, r); expect(s.netMinor + s.taxMinor).toBe(t); });
expect(splitTax(3300, 1000)).toEqual({ netMinor: 3000, taxMinor: 300 });
await expect(updateInvoiceSnapshot()).rejects.toThrow();
expect(() => parseEnv({ ...env, STRIPE_SECRET_KEY: 'sk_live_x', STRIPE_WEBHOOK_SECRET: 'whsec_x' })).toThrow(/test/);
expect(() => parseEnv({ ...env, STRIPE_SECRET_KEY: 'sk_test_x' })).toThrow(/STRIPE_WEBHOOK_SECRET/);
```

- [ ] **Step 2: Chạy.** Expected: FAIL. **Step 3: Cài đặt.** Tiền tính bằng số nguyên, không qua số thực. **Step 4: Chạy.** Expected: PASS.
- [ ] **Step 5: Commit** `feat: add payment, ticket and invoice tables`

---

### Task 2: Outbox

**Files:**
- Create: `src/modules/outbox/*`, `src/app/api/internal/jobs/route.ts`
- Test: `src/modules/outbox/outbox.pg.test.ts`

**Interfaces:**
- Produces:
  - `enqueue(tx, { kind, payload, dedupeKey, notBefore? }): Promise<void>`; trùng `dedupeKey` thì bỏ qua
  - `runOutbox(db, handlers: Record<OutboxKind, (payload) => Promise<void>>, { limit }): Promise<{ done: number; failed: number }>`
  - `type OutboxKind = 'order_paid_mail' | 'late_refund_mail' | 'ticket_cancelled_mail' | 'send_refund' | 'expire_payment'`
  - `POST /api/internal/jobs` với `Authorization: Bearer <JOBS_SECRET>`: chạy outbox, đổi đơn quá hạn sang `expired`

- [ ] **Step 1: Test thất bại**

```ts
it('giao dịch bị huỷ thì không có gì để gửi', ...);
it('10 tiến trình chạy cùng lúc, mỗi việc chạy đúng một lần', ...);
it('việc lỗi được thử lại sau 1, 5, 30 phút rồi 2 giờ, tối đa 8 lần', ...);
it('tiến trình chết giữa chừng: sau 5 phút việc được làm lại', ...);
it('một việc lỗi không chặn việc khác', ...);
it.each([undefined, 'Bearer sai', 'Bearer '])('thiếu hoặc sai khoá: 401', ...);
```

- [ ] **Step 2: Chạy.** Expected: FAIL. **Step 3: Cài đặt.** Nhận việc bằng `for update skip locked` và `lockedUntil`, rồi chạy ngoài giao dịch. So khoá bằng `timingSafeEqual`. `app` gọi `runOutbox` trong `after` ngay sau khi trả lời. **Step 4: Chạy.** Expected: PASS.
- [ ] **Step 5: Commit** `feat: deliver mail and refunds through an outbox`

---

### Task 3: Chốt thanh toán

**Files:**
- Create: `src/modules/payments/{events,settle}.ts`, `src/modules/tickets/issue.ts`, `src/modules/invoicing/{issue,numbering,snapshot}.ts`
- Test: `src/modules/payments/settle.pg.test.ts`, `src/modules/invoicing/numbering.pg.test.ts`

**Interfaces:**
- Produces:
  - `type PaymentEvent = { gateway: Gateway; eventId: string; gatewayRef: string } & ({ type: 'succeeded'; amountMinor: number; currency: Currency; chargeRef: string; paidAt: Date; cardBrand?: string; cardLast4?: string } | { type: 'declined' | 'expired' })`
  - `settlePayment(db, event): Promise<'PAID' | 'PAID_LATE' | 'REFUNDED' | 'DECLINED' | 'EXPIRED' | 'DUPLICATE' | 'UNKNOWN_PAYMENT'>`
  - `issueInvoice(tx, orderId): Promise<Invoice>`, `issueAdjustment(tx, refundId): Promise<Invoice>`
  - `type InvoiceSnapshot`: bên bán, bên mua, dòng hàng (tên giải và trường đua `en` và `ja`, khán đài, ghế, đơn giá, số lượng, thành tiền), tiền trước thuế, thuế, thuế suất, tổng, tiền tệ, cách trả, 4 số cuối, mã giao dịch, lúc trả, chính sách hoàn

- [ ] **Step 1: Test thất bại**, trên PostgreSQL thật:

```ts
it('trả tiền đúng hạn: đơn paid, ghế sold, một vé mỗi ghế, một hoá đơn, một email', ...);
it('cùng một sự kiện gửi 20 lần cùng lúc: một bộ vé, một hoá đơn, một email', ...);
it('hai sự kiện khác mã cho cùng thanh toán, cùng lúc: một bộ vé', ...);
it('expired đến sau succeeded: đơn vẫn paid', ...);
it('declined đến sau succeeded: đơn vẫn paid', ...);
it('declined: đơn vẫn pending, trả lại được, hạn giữ không đổi', ...);
it('tiền về muộn, ghế còn trống: PAID_LATE, có vé', ...);
it('tiền về muộn, mất 1 trong 3 ghế: REFUNDED 100%, không vé nào, 2 ghế kia vẫn trống', ...);
it('tiền về muộn đúng lúc người khác giữ ghế, lặp 50 lần: hoặc có vé hoặc được hoàn, không bao giờ cả hai', ...);
it('tiền về cho đơn cancelled: REFUNDED, đơn pending mới của khách còn nguyên', ...);
it.each(['vượt 6 vé', 'ngày đua đã đóng', 'ngày đua đã huỷ', 'tài khoản đã xoá'])('tiền về muộn khi %s: REFUNDED', ...);
it('số tiền hoặc tiền tệ khác đơn: không xuất vé, hoàn đúng số đã thu', ...);
it('hai thanh toán thành công cho một đơn: thanh toán thứ hai được hoàn 100%', ...);
it('50 đơn trả tiền cùng lúc: số hoá đơn liên tục 1 đến 50', ...);
it('giao dịch hỏng sau khi lấy số: số đó được dùng lại', ...);
it('31/12 23:59:59 UTC và 1/1 00:00:00 UTC thuộc hai dãy số', ...);
it('đổi tên giải, giá, thuế suất sau khi mua: bản chụp không đổi', ...);
```

- [ ] **Step 2: Chạy.** Expected: FAIL.
- [ ] **Step 3: Cài đặt.** Một giao dịch: chèn `payment_events` (trùng thì `DUPLICATE`), đọc thanh toán và đơn không khoá để biết chủ đơn, rồi khoá theo đúng thứ tự và đọc lại trạng thái sau khi khoá. Xong khi thanh toán đã `succeeded` từ trước: `DUPLICATE`. Lấy số hoá đơn là bước cuối: `insert … on conflict (year) do update set last = last + 1 returning last`.
- [ ] **Step 4: Chạy** 5 lần. Expected: PASS cả 5.
- [ ] **Step 5: Commit** `feat: settle payments exactly once`

---

### Task 4: Trang thanh toán và hai cổng

**Files:**
- Create: `src/modules/payments/{index,simulator,stripe}.ts`, `src/app/[locale]/{checkout,orders,pay}/**`, `src/app/api/webhooks/**`
- Modify: `src/ui/seats/hold-bar.tsx`, `messages/{en,ja,vi}.json`
- Test: `src/modules/payments/{simulator,stripe}.test.ts`, `e2e/checkout.spec.ts`

**Interfaces:**
- Consumes: `getActiveOrder`, `extendHold`, `settlePayment`, `enqueue`.
- Produces:
  - `type PaymentGateway = { id: Gateway; start(input: { order; locale; returnUrl }): Promise<{ ref: string; url: string }>; parseWebhook(request: { body: string; headers: Headers }): PaymentEvent | null; expire(ref: string): Promise<void>; refund(input: { chargeRef; amountMinor; currency; key }): Promise<{ ref: string; status: 'sent' | 'succeeded' }> }`; chữ ký sai thì ném `InvalidSignature`
  - `startCheckout(db, gateways, { userId, orderCode, gateway, locale, billing, addOns }): Promise<Result<{ url: string }, 'NOT_FOUND' | 'EXPIRED' | 'ADD_ON_SOLD_OUT' | 'GATEWAY_UNAVAILABLE' | 'INVALID_BILLING'>>`
  - `getOrderView(db, { userId, code }): Promise<OrderView | null>`

- [ ] **Step 1: Test thất bại**

```ts
it.each(['thân bị đổi', 'chữ ký sai', 'thiếu chữ ký', 'chữ ký cũ hơn 5 phút'])('webhook %s: 400, không ghi gì', ...);
it('Stripe checkout.session.completed có payment_status unpaid: chưa xuất vé', ...);
it('sự kiện lạ: 200, bỏ qua', ...);
it('database hỏng khi nhận webhook: 500 để cổng gửi lại', ...);
it('bắt đầu thanh toán hai lần cho một đơn: huỷ phiên trước, chỉ một phiên open', ...);
it('suất đỗ xe cuối cùng, 20 người: đúng một người được', ...);
it('không có khoá Stripe: chỉ có cổng giả lập', ...);
```
E2e: xem lại đơn → trả bằng cổng giả lập → "Đang xác nhận" → vé hiện ra không cần tải lại; bị từ chối thì thấy lý do, thời gian còn lại và nút thử lại; đóng trang cổng rồi quay lại vẫn trả tiếp được; trang `/orders/<mã của người khác>` là 404; mua xong hết chỉ bằng bàn phím; axe sạch ba ngôn ngữ.

- [ ] **Step 2: Chạy.** Expected: FAIL.
- [ ] **Step 3: Cài đặt.** Trang thanh toán có ba phần theo thứ tự: chỗ ngồi và dịch vụ kèm; thông tin hoá đơn (tuỳ chọn, thu gọn); xem lại toàn bộ rồi trả. Ghi rõ "Đây là bản demo, không trừ tiền thật". Cổng giả lập ký webhook bằng HMAC và gọi **đúng đường webhook** như Stripe; nút "tiền về muộn" cho đơn hết hạn rồi mới gửi. Phiên Stripe: `mode: 'payment'`, hạn 30 phút, `locale` theo web, `client_reference_id` là mã đơn, khoá chống lặp theo mã thanh toán. Đơn hết giờ hoặc bị bỏ thì `enqueue('expire_payment')`. Giới hạn bắt đầu thanh toán: 10 lần mỗi phút mỗi tài khoản.
- [ ] **Step 4: Chạy.** Expected: PASS. Chữ ký Stripe trong test tạo bằng `stripe.webhooks.generateTestHeaderString`, không cần mạng.
- [ ] **Step 5: Commit** `feat: pay with Stripe test mode or the simulator`

---

### Task 5: Vé, huỷ và hoàn tiền

**Files:**
- Create: `src/modules/tickets/{index,qr,cancel,calendar}.ts`, `src/modules/payments/refunds.ts`, `src/app/[locale]/tickets/page.tsx`, `src/app/api/tickets/[code]/calendar/route.ts`, `src/ui/tickets/*`
- Test: `src/modules/tickets/{qr,calendar}.test.ts`, `src/modules/tickets/cancel.pg.test.ts`, `e2e/tickets.spec.ts`

**Interfaces:**
- Produces:
  - `signTicket(ticket: { code; qrVersion }, secret): string` dạng `RR1.<mã>.<phiên bản>.<chữ ký>`, chữ ký HMAC-SHA256 lấy 128 bit; `readTicket(text, secret): { code: string; qrVersion: number } | null`
  - `cancelTicket(db, { userId, ticketCode, expectedAmountMinor })`: `Result<{ refundMinor: number }, 'NOT_FOUND' | 'ALREADY_USED' | 'ALREADY_CANCELLED' | 'TOO_LATE' | 'AMOUNT_CHANGED'>`
  - `refundOrder(db, { orderId, actorId, note })`, `cancelRaceDay(db, { raceDayId, actorId, note })` cho giai đoạn 5; cả hai chạy lại không đổi kết quả
  - `listTickets(db, userId)`, `ticketCalendar(ticket, locale): string`

- [ ] **Step 1: Test thất bại**

```ts
it('đổi một ký tự bất kỳ của QR thì không đọc được', () => { for (const [i] of [...qr].entries()) expect(readTicket(flip(qr, i), secret)).toBeNull(); });
it('huỷ cùng một vé 20 lần cùng lúc: một lần hoàn, một phiếu điều chỉnh', ...);
it('huỷ hai vé của một đơn cùng lúc: hai lần hoàn, tổng bằng tổng từng vé', ...);
it('huỷ vé cuối cùng thì hoàn cả dịch vụ kèm theo cùng tỉ lệ, số suất mở lại', ...);
it('mốc giờ trôi qua giữa lúc xem và lúc bấm: AMOUNT_CHANGED, chưa huỷ gì', ...);
it('huỷ xong ghế trống ngay và người khác mua được', ...);
it('vé của người khác: NOT_FOUND', ...);
it('huỷ ngày đua có 200 đơn, dừng giữa chừng rồi chạy lại: mỗi đơn hoàn đúng một lần', ...);
it('khách đã tự huỷ 1 vé nhận 50%, sau đó ban tổ chức huỷ ngày đua: vé còn hiệu lực và dịch vụ kèm hoàn 100%, vé đã tự huỷ không hoàn thêm', ...);
it('refund.failed: trạng thái failed, admin thấy được, chạy lại dùng khoá mới', ...);
expect(ticketCalendar(derbyTicket, 'ja')).toContain('DTSTART:20270501T150000Z');
```
E2e: trang "Vé của tôi" có QR quét được bằng thư viện đọc QR; hộp xác nhận huỷ ghi rõ số tiền được hoàn trước khi bấm; sau khi huỷ QR biến mất; mất mạng vẫn xem được vé đang mở.

- [ ] **Step 2: Chạy.** Expected: FAIL. **Step 3: Cài đặt.** Hoàn tiền ghi `refunds` với `key` cố định theo lý do và vé, rồi `enqueue('send_refund')`; cổng nhận đúng `key` đó làm khoá chống lặp. `cancelRaceDay` khoá ngày đua, đóng bán, rồi xử lý từng đơn trong giao dịch riêng. **Step 4: Chạy.** Expected: PASS.
- [ ] **Step 5: Commit** `feat: issue QR tickets and refund cancellations`

---

### Task 6: Hoá đơn PDF

**Files:**
- Create: `src/modules/invoicing/pdf/*`, `src/modules/invoicing/verify.ts`, `src/app/api/invoices/[number]/route.ts`, `src/app/[locale]/invoices/verify/[token]/page.tsx`
- Test: `src/modules/invoicing/pdf/render.test.ts`, `e2e/invoice.spec.ts`

**Interfaces:**
- Consumes: `InvoiceSnapshot`, `formatMoney`, `formatStart`, logo ở `src/ui/logo.tsx` (dùng chung dữ liệu đường vẽ).
- Produces: `renderInvoicePdf(invoice: Invoice, locale: Locale): Promise<Uint8Array>`; `GET /api/invoices/<số>?locale=<ngôn ngữ>` cho chủ đơn và admin, `Cache-Control: private, no-store`, tên file `RoyalRacing-<số>.pdf`; trang kiểm tra hiện số, ngày, tổng tiền, trạng thái, không hiện tên hay email.

- [ ] **Step 1: Test thất bại**, đọc chữ lại từ file PDF:

```ts
it.each(['en', 'ja', 'vi'] as const)('%s có đủ mục', async (l) => { const t = await textOf(await render(invoice, l)); for (const s of ['Royal Racing', 'RR-2026-000124', order.code, buyer.name, buyer.email, 'E8', '4242', labels[l].demoNotice]) expect(t).toContain(s); });
it('ba ngôn ngữ cùng một bộ con số', async () => { const [a, b, c] = await Promise.all(locales.map(async (l) => amounts(await textOf(await render(invoice, l))))); expect(a).toEqual(b); expect(b).toEqual(c); });
it('không lẫn chữ của tiếng khác', ...);
it('JPY không có phần lẻ', async () => expect(await textOf(await render(jpy, 'ja'))).toContain('¥3,300'));
it('cùng đầu vào cho cùng từng byte', ...);
it('phiếu điều chỉnh ghi số hoá đơn gốc và số tiền âm', ...);
it.each(['株式会社🐎', 'شركة', 'x'.repeat(200), '<script>'])('tên công ty %s không làm hỏng file', ...);
it('6 vé, 3 dịch vụ và địa chỉ dài: sang trang đúng, tổng tiền không bị cắt', ...);
it('có thẻ, tiêu đề và ngôn ngữ của tài liệu để trình đọc màn hình dùng được', ...);
```
E2e: mua khi xem tiếng Anh, đổi sang `/ja` rồi tải: file tiếng Nhật; bản kèm email vẫn tiếng Anh; đổi tham số `locale` thành giá trị lạ: 400; tải hoá đơn người khác: 404.

- [ ] **Step 2: Chạy.** Expected: FAIL.
- [ ] **Step 3: Cài đặt** pdfkit khổ A4, `tagged: true`, `lang` theo ngôn ngữ, bố cục theo phong cách một màu mực, logo vẽ bằng nét, ngày tạo lấy từ `issuedAt`. Font nhúng dạng rút gọn, file đặt trong image Docker. QR trỏ tới trang kiểm tra bằng mã có chữ ký, không phải số đoán được.
- [ ] **Step 4: Chạy.** Expected: PASS. Xuất ba file ra ảnh và **xem bằng mắt**: canh cột, dấu tiếng Việt, chữ Nhật, khoảng trắng.
- [ ] **Step 5: Commit** `feat: issue invoices as PDF in three languages`

---

### Task 7: Email

**Files:**
- Modify: `src/modules/mail/templates.ts`, `src/app/api/internal/jobs/route.ts`
- Create: `src/modules/mail/handlers.ts`
- Test: `src/modules/mail/templates.test.ts`, `e2e/mail.spec.ts`

**Interfaces:**
- Produces: `orderPaidMail`, `lateRefundMail`, `ticketCancelledMail(locale, data)`; thư đã trả tiền kèm PDF và file `.ics`.

- [ ] **Step 1: Test thất bại:** đủ ba ngôn ngữ, có bản chữ thuần đọc được một mình; tên khách có `<` hoặc xuống dòng không chèn được mã hay tiêu đề thư; thư hoàn tiền muộn nói rõ vì sao mất ghế, hoàn bao nhiêu, bao giờ nhận; SMTP hỏng thì vé vẫn có trong "Vé của tôi" và thư được gửi khi SMTP chạy lại, đúng một lần.
- [ ] **Step 2: Chạy.** Expected: FAIL. **Step 3: Cài đặt.** **Step 4: Chạy.** Expected: PASS. Xem thư trong Mailpit.
- [ ] **Step 5: Commit** `feat: email tickets and invoices`

---

### Task 8: Kiểm tra cuối giai đoạn

- [ ] `npm run ci` xanh từ clone sạch; `npm run test:pg` xanh 5 lần liên tiếp.
- [ ] Docker chạy **không có** khoá Stripe: mua, nhận vé, tải hoá đơn ba ngôn ngữ, huỷ một vé, thấy hoàn tiền và phiếu điều chỉnh.
- [ ] Đối soát sau khi chạy ngẫu nhiên 500 lượt mua, từ chối, trả muộn, huỷ: tiền thu trừ tiền hoàn bằng tổng giá trị vé và dịch vụ còn hiệu lực cộng phần giữ lại theo chính sách; không ghế nào có hai vé hợp lệ; số hoá đơn liên tục.
- [ ] Ngắt ứng dụng (`docker kill`) ngay sau khi webhook được nhận: chạy lại thì không mất và không trùng vé, thư, hoàn tiền.
- [ ] axe với đủ nhóm luật AAA sạch trên mọi trang và trạng thái mới, ba ngôn ngữ.
- [ ] Đối chiếu từng dòng Global Constraints và Review Focus với code và test.
