# Giai đoạn 3: Tài khoản và giữ ghế Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Khách đăng ký, xác minh email, chọn ghế trên sơ đồ và giữ ghế 10 phút mà không bao giờ hai người giữ được cùng một ghế.

**Architecture:** Better Auth lo tài khoản và phiên, bọc trong `modules/identity`. `modules/booking` giữ ghế trong một giao dịch PostgreSQL: khoá người dùng, khoá đơn, khoá ghế theo thứ tự mã, rồi mới ghi. Giao diện chỉ đọc trạng thái và gọi Server Action.

**Tech Stack:** Như giai đoạn 1, thêm better-auth 1.7.32, nodemailer 11.4.1, Mailpit trong compose.

**Spec:** `docs/superpowers/specs/2026-12-28-royal-racing-rebuild-design.md` (mục 4.1 đến 4.3, 4.7, 6, 7.4, 7.6, 8, 9). Quy ước chung: `docs/superpowers/plans/2026-12-28-royal-racing-roadmap.md`.

## Đã thử trước khi viết plan (2026-12-28)

- Better Auth 1.7.32 với Drizzle 0.45.4: đăng ký, xác minh, phiên, giới hạn số lần thử lưu trong database, quên mật khẩu, xoá tài khoản đều chạy. Gửi kèm `role: "admin"` lúc đăng ký bị bỏ qua nhờ `input: false`. Đăng ký email đã có trả 200 giống email mới và không gửi thư.
- Khoá ghế trên PostgreSQL 18, 50 kết nối, 300 yêu cầu đổi ghế chéo nhau: chỉ chèn theo thứ tự thì 63 yêu cầu bị khoá chéo (`40P01`) và mất 35,6 giây; khoá hàng `seats` theo thứ tự mã trước khi ghi thì 0 lỗi, 0,6 giây.

## Global Constraints

- Mọi ràng buộc của giai đoạn 0 và 1 vẫn áp dụng.
- Giữ ghế **10 phút**, gia hạn được **2 lần**, mỗi lần 10 phút; tối đa **6 vé** mỗi tài khoản mỗi ngày đua; ngừng bán **60 phút** trước cuộc đua đầu. Các số này đọc từ bảng `settings`.
- Giữ được tất cả ghế đã chọn, hoặc không giữ ghế nào. Giữ hỏng thì đơn cũ còn nguyên.
- Mỗi tài khoản có tối đa một đơn `pending`.
- Phải đăng nhập và đã xác minh email mới giữ được ghế. Quyền kiểm tra trong `modules`.
- Thứ tự khoá, dùng cho **mọi** giai đoạn sau: `race_days` theo `id` → `users` → `orders` → `seats` theo `id` tăng dần → `seat_claims`. Giao dịch nào không cần bậc nào thì bỏ qua bậc đó, không đảo thứ tự.
- Giờ so sánh là `clock_timestamp()` đọc **một lần sau khi đã khoá xong**, không phải giờ của Node và không phải `now()` (giờ mở giao dịch, sai khi phải chờ khoá).
- Ghế: đã bán, đang giữ, đang chọn khác nhau cả hình lẫn màu. Ô bấm tối thiểu 24px. Dùng được từ 360px và chỉ bằng bàn phím.
- Chuyển động theo mục 6 bản thiết kế: ghế nhún khi chọn, góc nhìn lướt giữa hai ghế, vòng rào đếm ngược, tổng tiền chạy số. Trình đọc màn hình nghe số cuối, không nghe từng bước.
- Không lộ một email đã có tài khoản hay chưa.

## Review Focus

1. Bấm "Giữ ghế" hai lần liền hoặc mở hai tab: vẫn một đơn, không báo "ghế đã mất" cho chính ghế mình vừa giữ. (Task 5)
2. Hết 10 phút khi trang vẫn mở, hoặc máy vừa ngủ dậy: đếm ngược theo giờ máy chủ, về 0 thì báo và cho chọn lại. (Task 7)
3. Địa chỉ quay lại sau đăng nhập như `?next=https://evil.example`, `//evil.example`, `/\evil.example`: bỏ qua, về trang chủ. (Task 3)
4. Gửi mã ghế của trường đua khác, ghế trùng, danh sách rỗng, số âm: bị từ chối, không ghi gì. (Task 5)
5. Khách xoá tài khoản khi đang giữ ghế: ghế được nhả ngay. (Task 5)

## File Structure

```
src/db/testing-pg.ts                      database PostgreSQL riêng cho mỗi file test
src/modules/identity/{index,auth,guards,safe-next}.ts
src/modules/mail/{index,transport,templates}.ts
src/modules/booking/{index,hold,availability,best-seats,layout,limits}.ts
src/app/api/auth/[...all]/route.ts
src/app/[locale]/(account)/{sign-in,sign-up,verify,forgot,reset,account}/page.tsx
src/app/[locale]/race-days/[slug]/{actions.ts,seats}
src/app/api/race-days/[slug]/availability/route.ts
src/ui/seats/{seat-map,seat-list,stand-finder,stand-compare,view-from-seat,hold-bar}.tsx
```

---

### Task 1: Test trên PostgreSQL thật

**Files:**
- Create: `src/db/testing-pg.ts`
- Modify: `vitest.config.ts`, `package.json`, `scripts/ci.mjs`
- Test: `src/db/testing-pg.pg.test.ts`

**Interfaces:**
- Produces: `createPgTestDb(): Promise<{ db: Db; pool: Pool; drop(): Promise<void> }>`: tạo database tên `rr_test_<ngẫu nhiên>` trên máy chủ `TEST_DATABASE_URL`, chạy migration, tối đa 60 kết nối. File `*.pg.test.ts` chạy bằng `npm run test:pg`; `npm test` không chạy chúng.

- [ ] **Step 1: Test thất bại**

```ts
it('hai database test không thấy dữ liệu của nhau', async () => { await a.db.insert(settings).values({ key: 'x', value: 1 }); expect(await b.db.select().from(settings)).not.toContainEqual(expect.objectContaining({ key: 'x' })); });
it('drop xoá đúng database của mình', async () => { const name = await dbName(a); await a.drop(); expect(await listDatabases()).not.toContain(name); expect(await listDatabases()).toContain(await dbName(b)); });
```
`dbName` và `listDatabases` là hàm phụ trong file test.

- [ ] **Step 2: Chạy** `npm run test:pg`. Expected: FAIL.
- [ ] **Step 3: Cài đặt.** Thiếu `TEST_DATABASE_URL` thì báo lỗi rõ và thoát khác 0, **không** bỏ qua test. `drop` chỉ xoá tên bắt đầu bằng `rr_test_`. `npm run ci` chạy thêm `test:pg`.
- [ ] **Step 4: Chạy.** Expected: PASS.
- [ ] **Step 5: Commit** `test: run concurrency tests on real PostgreSQL`

---

### Task 2: Tài khoản

**Files:**
- Modify: `src/db/schema.ts`, `src/env.ts`, `.env.example`, `compose.yaml`
- Create: `src/modules/identity/*`, `src/modules/mail/*`, `src/app/api/auth/[...all]/route.ts`, `drizzle/`
- Test: `src/modules/identity/auth.test.ts`, `src/modules/mail/templates.test.ts`

**Interfaces:**
- Produces:
  - bảng `users` (kèm `role`: `customer`/`gate`/`admin`, và `locale`: `en`/`ja`/`vi`), `sessions`, `accounts`, `verifications`, `rate_limits`; khoá chính `text`; mọi mốc giờ `timestamptz`
  - `createAuth(deps: { db: Db; mailer: Mailer; background: (work: Promise<void>) => void })`; `app` truyền `after` của Next vào `background`
  - `getViewer(db, headers): Promise<Viewer | null>`, `Viewer = { id: string; name: string; email: string; emailVerified: boolean; role: Role; locale: Locale }`
  - `requireRole(viewer, ...roles): Result<Viewer, 'UNAUTHENTICATED' | 'FORBIDDEN'>`
  - `type Mailer = { send(mail: { to: string; subject: string; text: string; html: string }): Promise<void> }`; `verifyMail(locale, { name, url })`, `resetMail(locale, { name, url })`
- Biến môi trường mới, đều bắt buộc: `AUTH_SECRET` (từ 32 ký tự), `SITE_URL`, `SMTP_URL`, `MAIL_FROM`. Tuỳ chọn: `TRUSTED_PROXIES`.

- [ ] **Step 1: Test thất bại**

```ts
it('không cho tự gán quyền', async () => { await signUp({ email: 'a@example.com', role: 'admin' }); expect((await findUser('a@example.com')).role).toBe('customer'); });
it('chưa xác minh thì chưa đăng nhập được', async () => { expect(await signIn('a@example.com')).toMatchObject({ status: 403, code: 'EMAIL_NOT_VERIFIED' }); });
it('email có rồi: trả lời giống hệt email mới, không gửi thư xác minh', async () => { const fresh = await signUp({ email: 'moi@example.com' }); const again = await signUp({ email: 'A@example.com' }); expect(shape(again)).toEqual(shape(fresh)); expect(mailsTo('a@example.com')).toHaveLength(1); });
it('quên mật khẩu không lộ email', async () => { expect(await forgot('a@example.com')).toEqual(await forgot('khong-co@example.com')); });
it('đổi mật khẩu thì các phiên cũ hết hiệu lực', async () => { /* đăng nhập, đặt lại mật khẩu */ expect(await getViewer(db, oldCookie)).toBeNull(); });
it('sai mật khẩu quá 5 lần trong một phút bị chặn, kể cả khi đổi x-forwarded-for', async () => { /* 5 lần, mỗi lần một x-forwarded-for giả */ expect(sixth.status).toBe(429); });
it('tên có thẻ HTML được thoát trong thư', () => { expect(verifyMail('vi', { name: '<img src=x>', url }).html).not.toContain('<img'); });
```

- [ ] **Step 2: Chạy.** Expected: FAIL.
- [ ] **Step 3: Cài đặt** với `requireEmailVerification`, `sendOnSignUp`, `autoSignInAfterVerification`, `minPasswordLength: 10`, `revokeSessionsOnPasswordReset`, `telemetry: { enabled: false }`, `rateLimit.storage: 'database'`. Chỉ đọc `x-forwarded-for` khi có `TRUSTED_PROXIES`. Đăng nhập giới hạn thêm theo email. Compose thêm Mailpit, cổng web 8025, chỉ mở trên `127.0.0.1`.
- [ ] **Step 4: Chạy.** Expected: PASS. Mở Mailpit xem thư bằng cả ba ngôn ngữ.
- [ ] **Step 5: Commit** `feat: add accounts with email verification`

---

### Task 3: Trang tài khoản

**Files:**
- Create: `src/app/[locale]/(account)/**`, `src/modules/identity/safe-next.ts`, `src/ui/{field,form-error}.tsx`
- Modify: `src/ui/site-header.tsx`, `messages/{en,ja,vi}.json`
- Test: `src/modules/identity/safe-next.test.ts`, `e2e/account.spec.ts`

**Interfaces:**
- Produces: `safeNext(value: unknown): string` (đường dẫn nội bộ, hoặc `/`); `<Field label error hint>` dùng cho mọi biểu mẫu sau này.

- [ ] **Step 1: Test thất bại**

```ts
it.each(['https://evil.example', '//evil.example', '/\\evil.example', '/\t/evil.example', 'javascript:alert(1)', '', undefined, ['/a', '/b']])('%j về trang chủ', (v) => expect(safeNext(v)).toBe('/'));
it('giữ đường dẫn nội bộ', () => expect(safeNext('/ja/race-days/x?stand=main#stand-main')).toBe('/ja/race-days/x?stand=main#stand-main'));
```
E2e: đăng ký → mở thư trong Mailpit qua API → bấm liên kết → đã đăng nhập và quay lại đúng trang ngày đua; mật khẩu 9 ký tự báo lỗi ngay ở ô đó và focus vào ô; đăng xuất; quên và đặt lại mật khẩu; xoá tài khoản phải nhập mật khẩu; axe sạch ở 390px và 1440px, cả ba ngôn ngữ.

- [ ] **Step 2: Chạy.** Expected: FAIL.
- [ ] **Step 3: Cài đặt.** Nhãn luôn hiện, đúng `autocomplete`, lỗi nối bằng `aria-describedby`, dữ liệu đã gõ không mất khi lỗi, có nút gửi lại thư xác minh. Trang đăng ký ghi rõ đây là bản demo.
- [ ] **Step 4: Chạy.** Expected: PASS.
- [ ] **Step 5: Commit** `feat: add account pages`

---

### Task 4: Ghế, đơn và con số nghiệp vụ

**Files:**
- Modify: `src/db/schema.ts`, `src/importer/apply.ts`
- Create: `src/modules/booking/layout.ts`, `src/modules/booking/limits.ts`, `drizzle/`
- Test: `src/modules/booking/layout.test.ts`, `src/modules/booking/schema.test.ts`

**Interfaces:**
- Produces:
  - `buildStandSeats(stand: { kind; capacity }): SeatSpec[]`, `SeatSpec = { block: 1|2|3|4; row: string; number: number; type: 'standard'|'wheelchair'|'companion' }`
  - `getLimits(db): Promise<{ holdMinutes: number; ticketsPerDay: number; salesCloseMinutes: number; holdExtensions: number }>`
- Bảng:

| Bảng | Cột |
|---|---|
| `seats` | standId, block, row, number, type; duy nhất (standId, row, number) |
| `orders` | code (`RR` + 8 ký tự, không có 0 O 1 I), userId? (xoá người dùng thì thành null), raceDayId, status (`pending`/`paid`/`expired`/`cancelled`/`partially_refunded`/`refunded`), currency, totalMinor, locale, expiresAt, extensions, createdAt |
| `order_items` | orderId, seatId, standId, priceMinor, currency; duy nhất (orderId, seatId) |
| `seat_claims` | khoá chính (raceDayId, seatId), userId, orderId, state (`held`/`sold`), expiresAt? |
| `settings` | key (khoá chính), value (`jsonb`), updatedAt |

  Ràng buộc: chỉ mục duy nhất `orders(userId) where status = 'pending'`; `pending` thì phải có `userId`; `state = 'held'` khi và chỉ khi có `expiresAt`; `totalMinor >= 0`. `settings` có sẵn 10, 6, 60, 2 từ migration.

- Khán đài 180 chỗ, theo bản mẫu đã duyệt: 9 hàng A đến I, mỗi hàng 20 ghế, bốn khối 5 ghế (1 đến 5, 6 đến 10, 11 đến 15, 16 đến 20). Hàng A có 2 chỗ xe lăn (ghế 1 và 20), mỗi chỗ kèm một ghế người đi cùng (2 và 19). Vé đứng: hàng `S`, số 1 đến 200.

- [ ] **Step 1: Test thất bại**

```ts
expect(buildStandSeats({ kind: 'reserved', capacity: 180 })).toHaveLength(180);
expect(seats.filter((s) => s.type === 'wheelchair').map((s) => s.row + s.number)).toEqual(['A1', 'A20']);
expect(new Set(seats.map((s) => s.row + '-' + s.number)).size).toBe(180);
expect(await countSeats(db)).toBe(await sumCapacity(db));                       // sau khi nhập dữ liệu thật
await importAll(db); await importAll(db); expect(await countSeats(db)).toBe(before); // nhập lại không đẻ thêm ghế
await expect(insertPending(user)).rejects.toThrow();                            // đơn pending thứ hai
await expect(insertClaim({ state: 'sold', expiresAt: soon })).rejects.toThrow();
```

- [ ] **Step 2: Chạy.** Expected: FAIL. **Step 3: Cài đặt.** Chèn ghế theo lô. **Step 4: Chạy.** Expected: PASS.
- [ ] **Step 5: Commit** `feat: add seats, orders and booking settings`

---

### Task 5: Giữ ghế

**Files:**
- Create: `src/modules/booking/{index,hold}.ts`
- Modify: `src/modules/identity/auth.ts` (nhả ghế trước khi xoá tài khoản)
- Test: `src/modules/booking/hold.pg.test.ts`

**Interfaces:**
- Produces:
  - `holdSeats(db, { userId, raceDayId, seatIds, locale })`, `holdGeneral(db, { userId, raceDayId, standId, count, locale })`, đều trả `Result<HeldOrder, HoldError>`
  - `HeldOrder = { orderId: number; code: string; expiresAt: Date; totalMinor: number; currency: Currency; items: { seatId: number; standCode: StandCode; row: string; number: number; priceMinor: number }[] }`
  - `HoldError = { code: 'SEATS_TAKEN'; seatIds: number[] } | { code: 'LIMIT_EXCEEDED'; limit: number; have: number } | { code: 'SALES_CLOSED' | 'EMAIL_NOT_VERIFIED' | 'INVALID_SELECTION' | 'SOLD_OUT' | 'TOO_MANY_REQUESTS' }`
  - `getActiveOrder(db, userId): Promise<HeldOrder | null>`, `releaseOrder(db, { userId, orderId }): Promise<Result<void, 'NOT_FOUND'>>`, `extendHold(db, { userId, orderId }): Promise<Result<HeldOrder, 'NOT_FOUND' | 'EXPIRED' | 'NO_EXTENSIONS_LEFT'>>`

- [ ] **Step 1: Test thất bại**, trên PostgreSQL thật, mỗi yêu cầu một kết nối:

```ts
it('50 người, một ghế: đúng một người được', async () => { expect(count(await race(50, (i) => hold(user(i), [seat]))).ok).toBe(1); });
it('ghế vừa hết hạn, 50 người: đúng một người được', ...);
it('một người bắn 50 yêu cầu khác ghế: còn đúng một đơn pending và ghế của đúng đơn đó', ...);
it('300 lượt đổi ghế chéo nhau: không lượt nào lỗi 40P01, không ghế nào thuộc đơn đã bỏ', ...);
it('giữ 3 ghế có 1 ghế đã mất: báo đúng ghế đó, 2 ghế kia vẫn trống, đơn cũ còn nguyên', ...);
it('giữ lại đúng ghế mình đang giữ thì thành công và tính lại 10 phút', ...);
it('5 vé đã mua: giữ 1 được, giữ 2 báo LIMIT_EXCEEDED have 5', ...);
it('đúng 60 phút trước cuộc đua đầu thì đóng, 60 phút 1 giây thì còn bán', ...);
it.each(['draft', 'closed', 'finished', 'cancelled'])('ngày đua %s không bán', ...);
it.each([[], [seat, seat], [seatOfOtherVenue], [-1], [2 ** 31], sevenSeats])('chọn sai bị từ chối và không ghi gì', ...);
it('vé đứng còn 10, 50 người mỗi người 1: đúng 10 người được', ...);
it('vé đứng còn 5, hai người mỗi người 3 cùng lúc: đúng một người được', ...);
it('đổi giá sau khi giữ không đổi tiền của đơn', ...);
it('hạn giữ lấy theo giờ database dù giờ Node sai', async () => { vi.setSystemTime('2001-01-01'); ... });
it('không nhả hay gia hạn được đơn của người khác', ...);
it('gia hạn cộng 10 phút vào hạn cũ cho đơn và mọi ghế, lần thứ ba bị từ chối, 20 yêu cầu cùng lúc chỉ tính 2 lần', ...);
it('đơn vừa hết hạn thì không gia hạn được, kể cả khi ghế chưa ai lấy', ...);
it('xoá tài khoản đang giữ ghế thì ghế trống ngay', ...);
it('tạo quá 20 đơn trong một phút bị TOO_MANY_REQUESTS', ...);
```
`race(n, f)` mở `n` kết nối trước rồi mới bắn cùng lúc. Chạy cả file 5 lần liên tiếp đều xanh.

- [ ] **Step 2: Chạy** `npm run test:pg`. Expected: FAIL.
- [ ] **Step 3: Cài đặt.** Một giao dịch, đúng thứ tự:
  1. `select … from race_days where id = $1 for share`; nhớ trạng thái và `first_race_at`.
  2. `select … from users where id = $1 for update`; kiểm tra email.
  3. Khoá đơn `pending` hiện có của người đó `for update`.
  4. Khoá `seats` gồm ghế mới và ghế của đơn cũ, `order by id for no key update`.
  5. Đọc `clock_timestamp()` một lần, dùng cho mọi so sánh bên dưới.
  6. Kiểm tra ngày đua đang bán, chưa tới giờ đóng, mọi ghế thuộc khán đài có giá của ngày đua đó.
  7. Xoá `seat_claims` đang giữ của đơn cũ; đơn cũ thành `expired` nếu đã quá hạn, ngược lại `cancelled`.
  8. Đếm vé của người đó trong ngày đua; vượt giới hạn thì huỷ giao dịch.
  9. Tạo đơn, dòng đơn (chụp giá) và chèn `seat_claims` bằng `insert … on conflict (race_day_id, seat_id) do update … where state = 'held' and expires_at <= <giờ ở bước 5> returning seat_id`.
  10. Số ghế trả về ít hơn yêu cầu: huỷ giao dịch, trả danh sách ghế thiếu.

  `holdGeneral` thay bước 4 bằng: chọn chỗ trống `order by id limit n for no key update skip locked`. Thiếu chỗ thì đếm lại không tính khoá: thật sự hết thì `SOLD_OUT`, còn chỗ thì làm lại cả giao dịch, tối đa 5 lần, nghỉ ngẫu nhiên 10 đến 50ms.
- [ ] **Step 4: Chạy** 5 lần. Expected: PASS cả 5.
- [ ] **Step 5: Commit** `feat: hold seats without double booking`

---

### Task 6: Tình trạng ghế và chọn giúp

**Files:**
- Create: `src/modules/booking/{availability,best-seats}.ts`, `src/app/api/race-days/[slug]/availability/route.ts`
- Test: `src/modules/booking/best-seats.test.ts`, `src/modules/booking/availability.test.ts`

**Interfaces:**
- Produces:
  - `getStandSeats(db, { raceDayId, standCode, viewerId? }): Promise<{ id; row; number; block; type; state: 'free' | 'held' | 'sold' | 'mine' }[]>`
  - `getAvailability(db, raceDayId): Promise<{ standCode; free: number; wheelchairFree: number; priceMinor; currency }[]>`
  - `findBestSeats(db, { raceDayId, count, maxPriceMinor?, standCode?, wheelchair? }): Promise<number[] | null>`
  - `GET /api/race-days/<slug>/availability?stand=<code>`: `{ serverTime, stands, seats }`, `Cache-Control: no-store`, không chứa mã người dùng hay mã đơn

- Ghế đẹp nhất: khán đài đắt nhất trong ngân sách trước (`finish`, `main`, `bend`); trong khán đài lấy cụm số ghế liên tiếp cùng hàng, gần giữa hàng và hàng E nhất; cùng khối thì hơn, chỉ bắc qua một lối đi khi nhóm trên 5 người hoặc không khối nào đủ chỗ; không để lẻ đúng một ghế trống cạnh cụm nếu còn cách khác. Không tự xếp vào chỗ xe lăn hay ghế đi cùng trừ khi `wheelchair`. Không đủ ghế liền nhau thì trả `null`, không tự tách nhóm.

- [ ] **Step 1: Test thất bại**

```ts
expect(label(await best({ count: 2 }))).toEqual(['finish E9', 'finish E10']);
expect(label(await best({ count: 2, maxPriceMinor: 12000 }))[0]).toMatch(/^main/);
expect(await best({ count: 2, maxPriceMinor: 100 })).toBeNull();
expect(await bestWhenOnlyFree(['E1', 'E3'], 2)).toBeNull();                         // không liền nhau
expect(await bestWhenOnlyFree(['E10', 'E11'], 2)).toEqual(['E10', 'E11']);          // bắc qua lối đi khi không còn cách khác
expect(label(await best({ count: 6 }))).toHaveLength(6);                             // nhóm 6 người vẫn ngồi liền nhau
expect(label(await best({ count: 2, wheelchair: true }))).toEqual(['finish A1', 'finish A2']);
expect((await seats({ viewerId: other })).find(bySeat('A3'))!.state).toBe('held');   // ghế quá hạn thì 'free'
expect(JSON.stringify(await getJson(url))).not.toMatch(/userId|orderId|email/);
```

- [ ] **Step 2: Chạy.** Expected: FAIL. **Step 3: Cài đặt.** Tìm cụm là hàm thuần trên mảng ghế. **Step 4: Chạy.** Expected: PASS.
- [ ] **Step 5: Commit** `feat: show availability and suggest best seats`

---

### Task 7: Chọn và giữ ghế trên trang ngày đua

**Files:**
- Create: `src/app/[locale]/race-days/[slug]/{actions.ts,seats/**}`, `src/ui/seats/{seat-map,seat-list,hold-bar}.tsx`
- Modify: `src/app/[locale]/race-days/[slug]/page.tsx`, `messages/{en,ja,vi}.json`
- Test: `src/ui/seats/hold-bar.test.tsx`, `e2e/seats.spec.ts`

**Interfaces:**
- Consumes: mọi hàm công khai của `booking`, `getViewer`, `safeNext`, mốc `#stand-<code>`.
- Produces: `<HoldBar order serverTime />` hiện trên mọi trang khi đang giữ ghế; nút "Thanh toán" trỏ tới `/checkout/<code>`, trang đó ở giai đoạn 4. Tới lúc ấy nút hiện "Thanh toán sẽ mở ở bước sau" và không bấm được.

- [ ] **Step 1: Test thất bại.** E2e:
  - Chọn 2 ghế, giữ, thấy đếm ngược; tải lại trang vẫn còn; người thứ hai thấy hai ghế đó là "đang giữ".
  - Người khác lấy mất 1 trong 2 ghế đang chọn: báo đúng tên ghế, ghế còn lại vẫn được chọn.
  - Chưa đăng nhập: bấm giữ thì sang đăng nhập rồi quay lại, ghế đã chọn vẫn còn.
  - Chọn ghế thứ 7: báo giới hạn, không cho chọn.
  - Đưa `expires_at` về quá khứ: trong 10 giây hiện "Hết giờ giữ ghế" và nút chọn lại.
  - Còn 2 phút: báo bằng chữ và trình đọc màn hình, có nút "Thêm 10 phút"; làm mới tự động có nút tạm dừng.
  - Chỉ dùng bàn phím: phím mũi tên đi giữa ghế, Space chọn, Enter giữ; trình đọc nghe được "Khán đài Đích, hàng E, ghế 8, 280 đô la, còn trống".
  - Chọn được bằng danh sách chữ mà không cần sơ đồ.
  - 360px: không tràn ngang trang, ô ghế từ 24px; phóng to từng khối.
  - Mất mạng lúc làm mới: giữ nguyên hình cũ và ghi "Chưa cập nhật được".
- [ ] **Step 2: Chạy.** Expected: FAIL.
- [ ] **Step 3: Cài đặt.** Sơ đồ là một điểm dừng Tab (roving tabindex). Làm mới 10 giây một lần, dừng khi tab ẩn, gọi ngay khi quay lại. Đếm ngược tính từ `expiresAt - serverTime` và đồng hồ đơn điệu, không dùng giờ máy khách. Server Action tự đọc phiên, không nhận `userId` từ trình duyệt, kiểm tra đầu vào bằng Zod.
- [ ] **Step 4: Chạy.** Expected: PASS. Chụp 390px và 1440px, xem bằng mắt.
- [ ] **Step 5: Commit** `feat: choose and hold seats`

---

### Task 8: Tìm, so sánh khán đài và góc nhìn từ ghế

**Files:**
- Create: `src/ui/seats/{stand-finder,stand-compare,view-from-seat}.tsx`, `src/ui/seats/view-geometry.ts`
- Test: `src/ui/seats/view-geometry.test.ts`, `e2e/stand-finder.spec.ts`

**Interfaces:**
- Produces: `seatView(stand, row, number, direction): { finishX: number; trackY: number; scale: number }`, toạ độ 0 đến 1.

- [ ] **Step 1: Test thất bại**

```ts
expect(seatView(finish, 'J', 9, 'left').trackY).toBeGreaterThan(seatView(finish, 'A', 9, 'left').trackY); // ngồi cao thấy đường đua thấp hơn trong khung
expect(seatView(finish, 'E', 9, 'left').finishX).toBeCloseTo(1 - seatView(finish, 'E', 10, 'right').finishX, 5); // đổi chiều chạy thì lật hình
expect(seatView(bend, 'E', 9, 'left').scale).toBeLessThan(seatView(finish, 'E', 9, 'left').scale);
```
E2e: lọc giá, mái che, thấy đích, còn chỗ, chỗ xe lăn; bộ lọc nằm trong địa chỉ trang; so sánh tối đa 3 khán đài; "Chọn giúp" 2 người, ngân sách 100 đô: giữ được cụm liền nhau; không có cụm nào thì gợi ý giảm số người hoặc tăng ngân sách.

- [ ] **Step 2: Chạy.** Expected: FAIL. **Step 3: Cài đặt** góc nhìn bằng SVG, tĩnh, có mô tả chữ. "Chọn giúp" gọi `findBestSeats` rồi `holdSeats`; gặp `SEATS_TAKEN` thì tìm lại, tối đa 3 lần. **Step 4: Chạy.** Expected: PASS.
- [ ] **Step 5: Commit** `feat: find, compare and preview stands`

---

### Task 9: Kiểm tra cuối giai đoạn

- [ ] `npm run ci` xanh từ clone sạch; `npm run test:pg` xanh 5 lần liên tiếp.
- [ ] `docker compose up --build --wait` rồi đi hết luồng: đăng ký, xác minh trong Mailpit, chọn, giữ, hết giờ, chọn lại.
- [ ] Hai trình duyệt tranh cùng một ghế: một bên giữ được, bên kia thấy đúng tên ghế đã mất.
- [ ] Tắt database giữa chừng: trang báo lỗi tử tế, bật lại thì chạy tiếp, không cần khởi động lại ứng dụng.
- [ ] axe sạch trên mọi trang mới, ba ngôn ngữ, 390px và 1440px.
- [ ] Đối chiếu từng dòng Global Constraints và Review Focus với code và test.
