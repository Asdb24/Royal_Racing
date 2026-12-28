# Giai đoạn 1: Nội dung và dữ liệu Nhật Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Web có đủ 25 trường đua và 249 giải Nhật năm 2027 trong PostgreSQL, trang chủ có cuộc đua chuyển động, cùng các trang mùa giải, ngày đua, trường đua, ngựa và nài.

**Architecture:** Dữ liệu gốc là CSV trong `data/`, vào database qua một lệnh nhập chạy lại được. `modules/catalog` và `modules/race-days` chỉ đọc. Mô phỏng cuộc đua gồm phần tính thuần (`engine`) và phần vẽ canvas (`draw`), nối nhau bằng một component.

**Tech Stack:** Như giai đoạn 0, thêm csv-parse 7.0.3, @electric-sql/pglite 0.6.4, d3-geo 3.1.2, topojson-client 3.1.0, world-atlas 2.0.2.

**Spec:** `docs/superpowers/specs/2026-12-28-royal-racing-rebuild-design.md` (mục 4.2, 5, 6, 7.3). Quy ước chung: `docs/superpowers/plans/2026-12-28-royal-racing-roadmap.md`.

## Global Constraints

- Mọi ràng buộc của giai đoạn 0 vẫn áp dụng.
- Số lượng phải khớp: **25** trường đua Nhật; **141** giải JRA phân hạng, **62** giải JRA Listed (Capital Stakes nằm bảng riêng, đã tính ở nhóm phân hạng), **46** giải đường cát địa phương. Tổng **249**.
- Chỉ lấy dữ kiện: tên, ngày, nơi, cự ly, mặt sân, hạng. Không chép bài viết, ảnh, logo. Đoạn kể lịch sử tự viết.
- Sự kiện lịch sử không có nguồn thì database từ chối.
- Ba ngôn ngữ `en` (mặc định), `ja`, `vi`. Tên riêng theo mục 6 bản thiết kế.
- Ngày chưa công bố hiện chữ "provisional" (en), "予定" (ja), "dự kiến" (vi).
- Hiện giờ địa phương trường đua, kèm giờ New York (en), Tokyo (ja) hoặc Việt Nam (vi); trùng thì hiện một.
- Chuyển động theo mục 6 bản thiết kế: cảnh mở đầu ở Task 9, bộ lọc ở Task 10, dòng thời gian và bay từ thẻ vào chi tiết ở Task 10 và 11. Mỗi phần có test cho giảm chuyển động và cho bấm trong lúc đang chuyển.
- Cuộc đua ghi rõ: "Simulation between champions of different eras" / "時代を超えた名馬たちによるシミュレーション" / "Mô phỏng giữa các nhà vô địch nhiều thời".
- Giá là số demo: US $45, $120, $280; JP ¥4,000, ¥12,000, ¥30,000 cho Khán đài Khúc cua, Khán đài chính, Khán đài Đích; vé đứng $25 và ¥2,000.
- Trang đọc database gọi `await connection()` từ `next/server` để không bị dựng lúc build.

## Review Focus

1. CSV sửa bằng Excel (có BOM, xuống dòng CRLF, dấu phẩy trong ngoặc kép) vẫn nhập đúng. (Task 3)
2. Xoá nhầm một dòng CSV rồi nhập lại: báo "thiếu" và thoát lỗi, không âm thầm xoá giải trong database. (Task 3)
3. Người ở Mỹ hoặc Việt Nam xem giải Nhật: ngày đua luôn là ngày tại trường đua, không lệch một ngày. (Task 2)
4. Địa chỉ lọc sai như `?month=13&page=-1&country=XX`: hiện danh sách không lọc, không lỗi 500. (Task 7)
5. Chuyển tab vài phút rồi quay lại: cuộc đua chạy tiếp từ chỗ cũ, không nhảy tới đích. (Task 9)

## File Structure

```
data/venues.csv  data/venue-events.csv  data/horses.csv  data/jockeys.csv
data/horse-titles.csv  data/horse-jockeys.csv
data/seasons/2027/{jra-graded,jra-listed,nar-dirt,us-featured}.csv
scripts/data/parse-jra-graded.ts      trang JRA → CSV, chạy một lần
src/db/{schema,migrate,testing}.ts    drizzle/*.sql
src/importer/{csv,rows,plan,apply,cli}.ts
src/lib/dates.ts                      ngày, giờ, tuần ISO
src/lib/money.ts                      hiển thị USD, JPY
src/modules/race-days/{index,queries,filters,project-season}.ts
src/modules/catalog/{index,queries}.ts
src/race-sim/{engine,track,draw,palette}.ts
src/ui/race/{race-stage,rank-board,course}.tsx
src/ui/{silk,tag,filter-bar,pagination,season-map,timeline}.tsx
src/app/[locale]/{page,season,race-days/[slug],venues,venues/[slug],horses,horses/[slug],jockeys,jockeys/[slug]}
```

---

### Task 1: Bảng dữ liệu và migration

**Files:**
- Modify: `src/db/schema.ts`
- Create: `src/db/migrate.ts`, `src/db/testing.ts`, `drizzle/`
- Test: `src/db/schema.test.ts`

**Interfaces:**
- Produces: `createTestDb(): Promise<Db>` (PGlite mới, đã chạy migration); script `db:generate`, `db:migrate`; dịch vụ compose `setup` (dùng bước `build` của Dockerfile, có đủ công cụ) chạy migration rồi thoát; `app` chờ nó xong.
- Bảng, khoá chính `id integer` tự tăng, mọi `slug` là duy nhất:

| Bảng | Cột |
|---|---|
| `venues` | slug, nameEn, nameJa?, country (`US`/`JP`), region, timezone, lat, lng, surface (`dirt`/`turf`/`both`), direction (`left`/`right`/`straight`), discipline (`gallop`/`harness`/`banei`), organiser (`JRA`/`NAR`/`US`), status (`active`/`seasonal`/`suspended`/`closed`), circumferenceM?, sourceUrl |
| `venue_events` | venueId, year, onDate?, kind (`founding`/`record`/`victory`/`shock`/`building`), titleEn, titleJa, titleVi, bodyEn, bodyJa, bodyVi, featured, sourceUrl; duy nhất (venueId, year, titleEn) |
| `venue_event_horses` | eventId, horseId |
| `race_series` | slug, nameEn, nameJa? |
| `race_days` | slug, venueId, onDate (`date`), firstRaceAt (`timestamptz`), timeEstimated, status (`draft`/`on_sale`/`closed`/`finished`/`cancelled`), dateStatus (`confirmed`/`tentative`); duy nhất (venueId, onDate) |
| `races` | seriesId, raceDayId, season, startsAt? (`timestamptz`), grade (`G1`/`G2`/`G3`/`L`), obstacle, distanceM, surface (`dirt`/`turf`/`jump`), pendingGrade?, sourceGroup (`jra-graded`/`jra-listed`/`nar-dirt`/`us-graded`/`us-listed`), sourceUrl; duy nhất (seriesId, season) |
| `stands` | venueId, code (`bend`/`main`/`finish`/`standing`), kind (`reserved`/`general`), capacity, covered, trackView; duy nhất (venueId, code) |
| `race_day_stands` | raceDayId, standId, priceMinor, currency (`USD`/`JPY`); duy nhất (raceDayId, standId) |
| `horses` | slug, name, nameJa?, country, foaledYear, sex (`horse`/`mare`/`gelding`), starts, wins, active, legend, silkPattern, silkColorA, silkColorB, sourceUrl |
| `horse_titles` | horseId, titleEn, year; duy nhất cả ba |
| `jockeys` | slug, name, nameJa?, country, noteEn, noteJa, noteVi, sourceUrl |
| `horse_jockeys` | horseId, jockeyId |
| `imports` | startedAt, file, added, changed, missing, ok |

  Ràng buộc: mọi `sourceUrl` khớp `^https?://`; `wins <= starts`; `priceMinor > 0`; `capacity > 0`.

- [ ] **Step 1: Test thất bại**

```ts
it('từ chối sự kiện không có nguồn', async () => { /* insert sourceUrl '' */ await expect(insertEvent({ sourceUrl: '' })).rejects.toThrow(); });
it('từ chối ngựa thắng nhiều hơn số trận', async () => { await expect(insertHorse({ starts: 3, wins: 4 })).rejects.toThrow(); });
it('một trường đua một ngày chỉ có một ngày đua', async () => { await insertDay('2027-05-30'); await expect(insertDay('2027-05-30')).rejects.toThrow(); });
```
`insertEvent`, `insertHorse`, `insertDay` là hàm phụ trong chính file test, điền sẵn giá trị hợp lệ cho cột còn lại.

- [ ] **Step 2: Chạy** `npm test`. Expected: FAIL.
- [ ] **Step 3: Viết schema**, chạy `npm run db:generate`, đọc lại file SQL sinh ra. `testing.ts` dùng `drizzle-orm/pglite` và `drizzle-orm/pglite/migrator` với `migrationsFolder: './drizzle'`; `migrate.ts` dùng `drizzle-orm/node-postgres/migrator`.
- [ ] **Step 4: Chạy** `npm test && npm run db:migrate`. Expected: PASS; chạy `db:migrate` lần hai không đổi gì.
- [ ] **Step 5: Commit** `feat: add content schema`

---

### Task 2: Ngày, giờ và tiền

**Files:**
- Create: `src/lib/dates.ts`, `src/lib/money.ts`
- Test: `src/lib/dates.test.ts`, `src/lib/money.test.ts`

**Interfaces:**
- Produces:
  - `formatRaceDate(onDate: string, locale: Locale): string`, đầu vào `YYYY-MM-DD`, không đổi theo múi giờ người xem
  - `formatStart(at: Date, timezone: string, locale: Locale): { local: string; viewer: string | null }`, `viewer` theo ngôn ngữ, `null` khi trùng giờ địa phương, dạng 24 giờ, kèm ngày nếu khác ngày địa phương
  - `sameIsoWeekday(onDate: string, toYear: number): string`
  - `formatMoney(minor: number, currency: 'USD' | 'JPY', locale: Locale): string`

- [ ] **Step 1: Test thất bại**

```ts
expect(formatRaceDate('2027-05-30', 'vi')).toBe('Chủ nhật, 30/05/2027');
expect(formatRaceDate('2027-05-30', 'en')).toBe('Sunday, May 30, 2027');
expect(formatRaceDate('2027-05-30', 'ja')).toBe('2027年5月30日(日)');
expect(formatStart(new Date('2027-05-30T06:40:00Z'), 'Asia/Tokyo', 'ja')).toEqual({ local: '15:40', viewer: null });
expect(formatStart(new Date('2027-05-30T06:40:00Z'), 'Asia/Tokyo', 'en')).toEqual({ local: '15:40', viewer: '02:40' });
// 18:57 ở Louisville là 05:57 hôm sau ở Việt Nam
expect(formatStart(new Date('2027-05-01T22:57:00Z'), 'America/Kentucky/Louisville', 'vi'))
  .toEqual({ local: '18:57', viewer: '05:57, 02/05' });
expect(formatStart(new Date('2027-05-30T06:40:00Z'), 'Asia/Tokyo', 'vi'))
  .toEqual({ local: '15:40', viewer: '13:40' });
expect(sameIsoWeekday('2027-05-01', 2028)).toBe('2028-04-29');
expect(sameIsoWeekday('2027-12-26', 2028)).toBe('2028-12-24');
expect(formatMoney(12000, 'USD', 'en')).toBe('$120');
expect(formatMoney(12050, 'USD', 'en')).toBe('$120.50');
expect(formatMoney(12000, 'JPY', 'vi')).toBe('¥12,000');
```

- [ ] **Step 2: Chạy với hai múi giờ** `TZ=America/Los_Angeles npx vitest run src/lib` và `TZ=Asia/Tokyo npx vitest run src/lib`. Expected: FAIL.
- [ ] **Step 3: Cài đặt** bằng `Intl.DateTimeFormat`. Tuần 53 mà năm sau không có thì dùng tuần 52. Tiền dùng dấu `,` phần nghìn ở cả ba ngôn ngữ, bỏ phần lẻ khi bằng 0.
- [ ] **Step 4: Chạy lại hai lệnh.** Expected: PASS cả hai.
- [ ] **Step 5: Commit** `feat: format race dates across timezones`

---

### Task 3: Công cụ nhập CSV

**Files:**
- Create: `src/importer/{csv,rows,plan,apply,cli}.ts`
- Test: `src/importer/importer.test.ts`

**Interfaces:**
- Consumes: `createTestDb`, `Db`.
- Produces:
  - `readCsv<T>(text: string, row: z.ZodType<T>, file: string): T[]`; lỗi ném ra dạng `jra-graded.csv dòng 12: distanceM ...` và gom **mọi** dòng lỗi
  - `importAll(db: Db, dir: string, opts: { write: boolean; allowMissing?: boolean }): Promise<ImportReport>`
  - `type ImportReport = { files: { file: string; added: number; changed: number; missing: string[] }[]; ok: boolean }`
  - Lệnh `npm run data:check` (không ghi) và `npm run data:import` (ghi trong một giao dịch); thoát 1 khi `ok` là `false`
- Cột CSV giải đấu: `slug,name_en,name_ja,venue_slug,on_date,date_status,grade,pending_grade,surface,distance_m,obstacle,start_local,source_url`. `start_local` là giờ chạy của **chính giải đó**, trống khi chưa công bố. File CSV chưa có thì bỏ qua, vì các task thêm dữ liệu dần.

- [ ] **Step 1: Test thất bại.** Dùng thư mục tạm với CSV nhỏ do test tự ghi.

```ts
it('đọc được file từ Excel', () => {
  const text = '\uFEFFslug,name\r\na,"Queen, Cup"\r\n';
  expect(readCsv(text, z.object({ slug: z.string(), name: z.string() }), 'x.csv')).toEqual([{ slug: 'a', name: 'Queen, Cup' }]);
});
it('báo mọi dòng lỗi kèm số dòng', () => { /* dòng 2 và 4 sai */ expect(run).toThrow(/dòng 2[\s\S]*dòng 4/); });
it('nhập lần hai không đổi gì', async () => {
  await importAll(db, dir, { write: true });
  const second = await importAll(db, dir, { write: true });
  expect(second.files.every((f) => f.added === 0 && f.changed === 0)).toBe(true);
});
it('chỉ kiểm tra thì không ghi', async () => { await importAll(db, dir, { write: false }); expect(await countRaces(db)).toBe(0); });
it('mất dòng thì báo thiếu, không xoá', async () => {
  await importAll(db, dir, { write: true }); removeRow('arima-kinen');
  const r = await importAll(db, dir, { write: true });
  expect(r.ok).toBe(false);
  expect(r.files.flatMap((f) => f.missing)).toContain('arima-kinen');
  expect(await raceExists(db, 'arima-kinen')).toBe(true);
});
it('hai giải cùng nơi cùng ngày thành một ngày đua', async () => { /* 2 giải Nakayama 2027-01-04 */ expect(await countRaceDays(db)).toBe(1); });
it('ngày đua dự kiến nếu có một giải dự kiến', async () => { expect((await day(db)).dateStatus).toBe('tentative'); });
it('giờ mở màn không lấy nhầm giờ của giải chính', async () => {
  // Derby chạy 18:57, ngày đua mở màn 11:00 giờ Louisville = 15:00Z
  expect((await day(db, 'churchill-downs-2027-05-01')).firstRaceAt.toISOString()).toBe('2027-05-01T15:00:00.000Z');
});
it('trường đua không tồn tại thì không ghi gì', async () => { await expect(importAll(db, badDir, { write: true })).rejects.toThrow(/venue_slug/); expect(await countRaces(db)).toBe(0); });
```

- [ ] **Step 2: Chạy** `npm test -- importer`. Expected: FAIL.
- [ ] **Step 3: Cài đặt.**
  - csv-parse với `bom: true, columns: true`.
  - Ghi bằng `onConflictDoUpdate` có `setWhere ... is distinct from excluded...`; đếm thêm hay sửa bằng `xmax = 0`. Đã thử chạy được với Drizzle 0.45.4.
  - `races.startsAt` tính trong SQL: `(on_date + start_local) at time zone venues.timezone`.
  - `race_days.firstRaceAt` là giờ mở màn của cả ngày, dùng để đóng bán và tính hoàn tiền. Các nguồn không công bố giờ này, nên đặt 10:00 (JP) hoặc 11:00 (US) giờ địa phương với `timeEstimated = true`, và không bao giờ muộn hơn `startsAt` sớm nhất trong ngày.
  - Slug ngày đua: `<venue-slug>-<YYYY-MM-DD>`.
  - Ngày đua mới có trạng thái `on_sale`; nhập lại **không** ghi đè trạng thái và giá vì admin có thể đã sửa.
  - Mỗi trường đua `gallop` được tạo 4 khán đài: `bend`, `main`, `finish` (180 chỗ) và `standing` (200); giá theo Global Constraints.
- [ ] **Step 4: Chạy lại.** Expected: PASS.
- [ ] **Step 5: Commit** `feat: import season data from CSV`

---

### Task 4: Dữ liệu trường đua và mùa giải Nhật

**Files:**
- Create: `data/venues.csv`, `data/seasons/2027/*.csv`, `scripts/data/parse-jra-graded.ts`
- Test: `src/importer/data.test.ts`

**Interfaces:**
- Produces: dữ liệu thật mà mọi trang dùng. Slug cố định: `churchill-downs`, `belmont-park`, `tokyo`, `nakayama`; giải `kentucky-derby`, `belmont-stakes`, `tokyo-yushun`, `arima-kinen`.

- [ ] **Step 1: Test thất bại**, nhập thư mục `data/` thật vào database test:

```ts
it('đủ 25 trường đua Nhật', async () => {
  expect(await countVenues(db, { organiser: 'JRA' })).toBe(10);
  expect(await countVenues(db, { organiser: 'NAR' })).toBe(15);
});
it.each([['jra-graded', 141], ['jra-listed', 62], ['nar-dirt', 46]])('%s có %i giải', async (g, n) => {
  expect(await countRaces(db, g)).toBe(n);
});
it('giải phẳng JRA đúng từng hạng', async () => {
  expect(await gradesOf(db, 'jra-graded', { obstacle: false })).toEqual({ G1: 24, G2: 38, G3: 68, L: 1 });
  expect(await gradesOf(db, 'jra-graded', { obstacle: true })).toEqual({ G1: 2, G2: 3, G3: 5 });
});
it('giải địa phương đúng từng hạng', async () => {
  expect(await gradesOf(db, 'nar-dirt')).toEqual({ G1: 13, G2: 12, G3: 21 });
});
it.each([
  ['kentucky-derby', 'churchill-downs', '2027-05-01'], ['tokyo-yushun', 'tokyo', '2027-05-30'],
  ['belmont-stakes', 'belmont-park', '2027-06-05'], ['arima-kinen', 'nakayama', '2027-12-26'],
])('%s đúng nơi và ngày đã xác nhận', async (race, venue, date) => {
  expect(await findRace(db, race)).toMatchObject({ venue, onDate: date, dateStatus: 'confirmed' });
});
it('không dùng trùng ngày trong tuần sai', async () => { expect(await weekday(db, 'capital-stakes')).toBe(1); }); // 29/11/2027 là thứ Hai
```

- [ ] **Step 2: Chạy.** Expected: FAIL.

- [ ] **Step 3: `venues.csv`.** 25 trường đua Nhật cùng Churchill Downs và Belmont Park. Toạ độ từ Wikidata (P625). Chú ý:
  - Nagoya có hai toạ độ; dùng nơi mới ở Yatomi `35.05245, 136.78373`.
  - Obihiro: `direction = straight`, `discipline = banei`.
  - Chiều trái ở nhóm địa phương: Morioka, Urawa, Funabashi, Kawasaki ([nguồn](https://en.wikipedia.org/wiki/National_Association_of_Racing)). Nhóm JRA: Tokyo, Chukyo, Niigata; đối chiếu lại với trang từng trường đua của JRA.
  - Múi giờ: `Asia/Tokyo`, `America/Kentucky/Louisville`, `America/New_York`.

- [ ] **Step 4: `jra-graded.csv`.** Script đọc hai trang chính thức rồi ghép theo (ngày, trường đua, cự ly):
  - Tiếng Nhật, đủ 141 dòng: `https://jra.jp/datafile/seiseki/replay/2027/jyusyo.html`, mã hoá CP932, hạng nằm ở `&#8544;`, `&#8545;`, `&#8546;`. Dòng nhảy rào có dạng `J・G`.
  - Tiếng Anh: `https://japanracing.jp/en/racing/schedule/graded/list/2027.html`, tên và ngày ở một dòng, chi tiết ở dòng kế. Trang này không hiện hạng cho Capital Stakes và giải nhảy rào.

  Dòng không ghép được thì script in ra để điền tay, không đoán. Capital Stakes: `grade = L`, `pending_grade = G3`, tên không kèm nhà tài trợ. Commit cả CSV lẫn script.

- [ ] **Step 5: `jra-listed.csv`** từ `https://www.jra.go.jp/keiba/program/2027/pdf/listed.pdf` (`pdftotext -table -enc UTF-8`). Bỏ Capital Stakes. PDF ghi rằng giải mùa hè và thu đang dùng ngày của **2026**: với các dòng đó, đổi ngày bằng `sameIsoWeekday` và đặt `tentative`.

- [ ] **Step 6: `nar-dirt.csv`** từ `https://www.jra.go.jp/keiba/program/2027/pdf/bangumi/kouryu.pdf`. Hạng Ⅰ, Ⅱ, Ⅲ ghi thành G1, G2, G3. Bỏ dòng không hạng (Oguri Cap Kinen, Kasamatsu). Một giải bị ngắt thành hai dòng trong PDF: Japan Junior Grand Prix, 25/11, Sonoda, hạng II, 1.400m.

- [ ] **Step 7: `us-featured.csv`**: Kentucky Derby (G1, dirt, 2012m, 18:57, [nguồn](https://www.kentuckyderby.com/tickets/2027/)) và Belmont Stakes (G1, dirt, 2414m, [nguồn](https://www.nyra.com/belmont/news/nyra-announces-2027-racing-schedule/)). `sourceGroup = us-graded`.

- [ ] **Step 8: Chạy** `npm test -- data && npm run data:import`. Expected: PASS; báo cáo thêm 251 giải; chạy lại thì thêm 0, sửa 0.

- [ ] **Step 9: Đối chiếu tay** 10 giải lấy ngẫu nhiên với trang nguồn, ghi kết quả vào mô tả commit.

- [ ] **Step 10: Commit** `feat: add 2027 Japanese season data`

---

### Task 5: Ngựa, nài và lịch sử trường đua

**Files:**
- Create: `data/{horses,jockeys,horse-titles,horse-jockeys,venue-events}.csv`
- Modify: `src/importer/rows.ts`, `src/importer/apply.ts`
- Test: `src/importer/content.test.ts`

**Interfaces:**
- Produces: bảng `horses`, `jockeys`, `venue_events` có dữ liệu thật. Cột `horse_slugs` trong `venue-events.csv` ngăn cách bằng `;`.

- [ ] **Step 1: Test thất bại**

```ts
it('ít nhất 8 ngựa mỗi nước cho cuộc đua', async () => {
  expect(await countHorses(db, 'US')).toBeGreaterThanOrEqual(8);
  expect(await countHorses(db, 'JP')).toBeGreaterThanOrEqual(8);
});
it('trường đua chính có từ 8 sự kiện', async () => {
  for (const slug of [...JRA_SLUGS, 'churchill-downs', 'belmont-park']) expect(await countEvents(db, slug), slug).toBeGreaterThanOrEqual(8);
});
it('trường đua nào cũng có sự kiện thành lập', async () => { expect(await venuesWithoutFounding(db)).toEqual([]); });
it('đủ ba ngôn ngữ, mỗi đoạn 2 đến 4 câu', async () => { expect(await badBodies(db)).toEqual([]); });
it('ngày sự kiện nằm đúng năm', async () => { expect(await eventsWithWrongYear(db)).toEqual([]); });
```

- [ ] **Step 2: Chạy.** Expected: FAIL.
- [ ] **Step 3: Ngựa và nài.** 16 ngựa và 10 nài từ dòng 163 đến 166 của bản mẫu `docs/superpowers/specs/2026-12-28-royal-racing-mockup.html`. Những số này viết từ trí nhớ: mở nguồn cho **từng dòng** trước khi ghi, ưu tiên trang chính thức. Dữ liệu cũ thuộc Mỹ hoặc Nhật (`git show v1-coursework:server.js`) chỉ thêm khi có nguồn.
- [ ] **Step 4: Sự kiện lịch sử.** Bắt đầu từ bảng ở mục 5.3 bản thiết kế. Với mỗi sự kiện: mở trang nguồn, xác nhận năm và con số, tự viết đoạn kể ba ngôn ngữ, giọng trung tính. Không tìm được nguồn thì bỏ, không hạ con số của test; nếu một trường đua không đủ 8 thì báo lại chủ repo.
- [ ] **Step 5: Kiểm tra nguồn còn mở được**

Run: `npm run data:links` (script nhỏ trong `scripts/data/check-links.ts`, tối đa 4 yêu cầu cùng lúc)
Expected: không có 404. Mã 403 được liệt kê riêng để mở bằng trình duyệt.

- [ ] **Step 6: Chạy** `npm test -- content`. Expected: PASS.
- [ ] **Step 7: Commit** `feat: add horses, jockeys and racecourse history`

---

### Task 6: Mùa dự kiến

**Files:**
- Create: `src/modules/race-days/project-season.ts`
- Modify: `src/importer/cli.ts`
- Test: `src/modules/race-days/project-season.test.ts`

**Interfaces:**
- Consumes: `sameIsoWeekday`.
- Produces: `projectSeason(db: Db, from: number, to: number): Promise<{ created: number }>`; lệnh `npm run data:project -- 2028`.

- [ ] **Step 1: Test thất bại**

```ts
it('tạo mùa sau ở trạng thái dự kiến', async () => {
  await projectSeason(db, 2027, 2028);
  expect(await findRace(db, 'arima-kinen', 2028)).toMatchObject({ onDate: '2028-12-24', dateStatus: 'tentative' });
});
it('chạy lại không tạo trùng', async () => { await projectSeason(db, 2027, 2028); expect((await projectSeason(db, 2027, 2028)).created).toBe(0); });
it('không đè dữ liệu chính thức đã nhập', async () => { /* nhập arima-kinen 2028-12-31 confirmed trước */ expect(await findRace(db, 'arima-kinen', 2028)).toMatchObject({ onDate: '2028-12-31', dateStatus: 'confirmed' }); });
it('nhập chính thức sau thì chuyển ngày và dọn ngày đua dự kiến trống', async () => { expect(await emptyRaceDays(db)).toBe(0); });
```

- [ ] **Step 2: Chạy.** Expected: FAIL.
- [ ] **Step 3: Cài đặt.** Chép giá khán đài sang ngày đua mới. Khi importer chuyển một giải sang ngày khác, ngày đua cũ không còn giải nào **và** còn `tentative` thì xoá.
- [ ] **Step 4: Chạy.** Expected: PASS.
- [ ] **Step 5: Commit** `feat: project a provisional season`

---

### Task 7: Truy vấn cho các trang

**Files:**
- Create: `src/modules/race-days/{index,queries,filters}.ts`, `src/modules/catalog/{index,queries}.ts`
- Test: `src/modules/race-days/queries.test.ts`, `src/modules/race-days/filters.test.ts`, `src/modules/catalog/queries.test.ts`

**Interfaces:**
- Produces:
  - `parseSeasonFilters(params: Record<string, string | string[] | undefined>): SeasonFilters`, với `SeasonFilters = { country?: 'US'|'JP'; region?: string; month?: number; grade?: Grade; surface?: Surface; q?: string; page: number }`
  - `listRaces(db, filters): Promise<{ items: RaceListItem[]; total: number; page: number; pages: number }>`, 24 mục mỗi trang, theo ngày rồi hạng
  - `listFeaturedRaceDays(db): Promise<FeaturedRaceDay[]>`: kỳ sắp tới của bốn giải tiêu biểu, theo ngày
  - `getRaceDay(db, slug): Promise<RaceDayDetail | null>`
  - `listVenues(db, { country? })`, `getVenue(db, slug)` kèm `events` tăng dần theo năm
  - `listHorses(db, { country?, legend?, q?, sort: 'name'|'wins'|'year' })`, `getHorse(db, slug)`, `listJockeys(db, { country?, q? })`, `getJockey(db, slug)`

- [ ] **Step 1: Test thất bại**

```ts
expect(parseSeasonFilters({ month: '13', page: '-1', country: 'XX', grade: 'G9' })).toEqual({ page: 1 });
expect(parseSeasonFilters({ month: ['5', '6'], q: '  Yushun ' })).toEqual({ month: 5, q: 'Yushun', page: 1 });
expect((await listRaces(db, { q: 'yushun', page: 1 })).items.map((r) => r.slug)).toContain('tokyo-yushun');
expect((await listRaces(db, { q: '100%', page: 1 })).total).toBe(0);           // ký tự % không thành ký tự đại diện
expect((await listRaces(db, { page: 999 })).page).toBe((await listRaces(db, { page: 1 })).pages);
expect((await getVenue(db, 'nakayama'))!.events.map((e) => e.year)).toEqual([...years].sort((a, b) => a - b));
expect(await getHorse(db, 'khong-co')).toBeNull();
```
Thêm test đếm: `listRaces` chạy không quá 2 câu SQL, `getRaceDay` không quá 3.

- [ ] **Step 2: Chạy.** Expected: FAIL.
- [ ] **Step 3: Cài đặt.** Tìm theo tên Anh và tên Nhật bằng `ILIKE` đã thoát `%`, `_`, `\`. Chỉ hiện giải từ hôm nay trở đi theo ngày tại trường đua, trừ khi lọc theo tháng.
- [ ] **Step 4: Chạy.** Expected: PASS.
- [ ] **Step 5: Commit** `feat: query seasons and catalog`

---

### Task 8: Bộ tính cuộc đua

**Files:**
- Create: `src/race-sim/{track,engine,palette}.ts`
- Test: `src/race-sim/engine.test.ts`

**Interfaces:**
- Produces:
  - `trackPoint(s: number, offset: number): { x: number; y: number; angle: number; bend: boolean }`; hằng `LAP`, `FINISH`, `HALF_WIDTH = 42`, khung 1200 × 600
  - `createRace(seed: number, runners: number): RaceState`
  - `stepRace(state: RaceState, dt: number): void`, sửa tại chỗ vì chạy 60 lần mỗi giây; `dt` bị chặn ở 0.05
  - `standings(state): number[]`, chỉ số ngựa từ dẫn đầu tới cuối
  - `RaceState = { phase: 'gate'|'run'|'finished'; time: number; runners: Runner[]; order: number[]; rng: () => number }`
  - `Runner = { index: number; distance: number; offset: number; speed: number; gait: number; finished: boolean; ... }`

- [ ] **Step 1: Test thất bại**

```ts
const run = (seed: number) => { const r = createRace(seed, 8); let t = 0; while (r.order.length < 8 && t++ < 6000) stepRace(r, 1 / 60); return r; };

it('cùng hạt giống cho cùng kết quả', () => expect(run(7).order).toEqual(run(7).order));
it('ngựa nào cũng về đích trong 25 đến 45 giây', () => { for (let s = 0; s < 40; s++) { const r = run(s); expect(r.order).toHaveLength(8); expect(r.time).toBeGreaterThan(25); expect(r.time).toBeLessThan(45); } });
it('không số nào áp đảo', () => {
  const wins = Array(8).fill(0); for (let s = 0; s < 400; s++) wins[run(s).order[0]!]++;
  for (const w of wins) { expect(w).toBeGreaterThan(20); expect(w).toBeLessThan(85); }   // kỳ vọng 50
});
it('có đổi vị trí dẫn đầu', () => { /* đếm lần đổi trong 40 cuộc */ expect(average).toBeGreaterThan(2); });
it('ngựa không ra khỏi đường đua', () => { /* mọi bước */ expect(Math.abs(offset)).toBeLessThanOrEqual(HALF_WIDTH - 8); });
it('dt lớn không làm nhảy vọt', () => { const r = createRace(1, 8); stepRace(r, 300); expect(Math.max(...r.runners.map((h) => h.distance))).toBeLessThan(60); });
```

- [ ] **Step 2: Chạy.** Expected: FAIL.
- [ ] **Step 3: Chuyển công thức từ bản mẫu đã duyệt:** `docs/superpowers/specs/2026-12-28-royal-racing-mockup.html`, các hàm `at`, `reset`, `step` (dòng 208 đến 258). Giữ nguyên hệ số. Thay `Math.random` bằng `mulberry32(seed)`. Bỏ phần bụi và phần tự chạy lại khỏi engine; vẽ và component lo việc đó. `palette.ts` lấy màu ở dòng 162 và 168.
- [ ] **Step 4: Chạy.** Expected: PASS, dưới 10 giây.
- [ ] **Step 5: Commit** `feat: simulate a fair race`

---

### Task 9: Trang chủ có cuộc đua

**Files:**
- Create: `src/race-sim/draw.ts`, `src/ui/race/{race-stage,rank-board,course}.tsx`, `src/ui/silk.tsx`
- Modify: `src/app/[locale]/page.tsx`, `messages/*.json`
- Test: `e2e/home.spec.ts`

**Interfaces:**
- Consumes: `createRace`, `stepRace`, `standings`, `trackPoint`, `listFeaturedRaceDays`, `listHorses`.
- Produces:
  - `<RaceStage days={FeaturedRaceDay[]} runners={Record<'US'|'JP', RunnerInfo[]>} />` (client component)
  - `<Course surface direction stands={...} />`: SVG, khán đài là liên kết tới `/race-days/<slug>#stand-<code>`
  - `<Silk pattern colorA colorB title />`
  - `drawFrame(ctx, state, { surface, mirrored, coats, silks }): void`

- [ ] **Step 1: Test thất bại**

```ts
const top = (page) => page.getByTestId('race-stage').getAttribute('data-lead-distance').then(Number);
test('cuộc đua tự chạy và dừng được', async ({ page }) => {
  await page.goto('/');
  await expect.poll(() => top(page), { timeout: 10_000 }).toBeGreaterThan(200);
  await page.getByRole('button', { name: 'Tạm dừng' }).click();
  const a = await top(page); await page.waitForTimeout(500); expect(await top(page)).toBe(a);
});
test('tôn trọng cài đặt giảm chuyển động', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' }); await page.goto('/');
  const a = await top(page); expect(a).toBeGreaterThan(200); await page.waitForTimeout(500); expect(await top(page)).toBe(a);
  await page.getByRole('button', { name: 'Xem cuộc đua' }).click(); await expect.poll(() => top(page)).not.toBe(a);
});
test('dừng khi cuộn khỏi màn hình', async ({ page }) => { /* cuộn xuống cuối, đo hai lần */ expect(b).toBe(a); });
test('đổi sang Arima Kinen thì chạy thuận chiều trên cỏ', async ({ page }) => {
  await page.goto('/'); await page.getByRole('button', { name: /Arima Kinen/ }).click();
  await expect(page.getByTestId('race-stage')).toHaveAttribute('data-direction', 'right');
  await expect(page.getByTestId('race-stage')).toHaveAttribute('data-surface', 'turf');
});
test('bấm khán đài mở trang ngày đua', async ({ page }) => { await page.goto('/'); await page.getByRole('link', { name: /Khán đài chính/ }).click(); await expect(page).toHaveURL(/race-days\/.+#stand-main/); });
```
`data-lead-distance` cập nhật cùng nhịp bảng thứ hạng (200ms).

- [ ] **Step 2: Chạy.** Expected: FAIL.
- [ ] **Step 3: Vẽ.** Chuyển `horse`, `draw`, `drawCourse`, `board` từ bản mẫu (dòng 219 đến 289). Canvas `aria-hidden`; tên con dẫn đầu nằm trong đoạn chữ thường, **không** dùng `aria-live` vì đổi liên tục, chỉ thông báo con về nhất. Quay chậm 0.4 khi con dẫn đầu còn dưới 70 đơn vị. Hết đua chờ 4 giây rồi chạy cuộc mới với hạt giống mới. Tải component bằng `next/dynamic`, SVG đường đua vẫn dựng ở máy chủ.
- [ ] **Step 4: Dừng khi ẩn:** `IntersectionObserver` và `visibilitychange`; lúc chạy tiếp đặt lại mốc thời gian.
- [ ] **Step 5: Chạy** `npm run e2e -- home`. Expected: PASS.
- [ ] **Step 6: Nhìn bằng mắt** ở 1440px và 390px, so với bản mẫu; xem trọn một cuộc đua ở mỗi nước.
- [ ] **Step 7: Commit** `feat: run a live race on the home page`

---

### Task 10: Trang mùa giải và ngày đua

**Files:**
- Create: `src/app/[locale]/season/page.tsx`, `src/app/[locale]/race-days/[slug]/page.tsx`, `src/ui/{tag,filter-bar,pagination,season-map}.tsx`
- Test: `e2e/season.spec.ts`

**Interfaces:**
- Consumes: `parseSeasonFilters`, `listRaces`, `getRaceDay`, `formatRaceDate`, `formatStart`, `formatMoney`.
- Produces: `<SeasonMap venues={{ slug; name; lat; lng; raceCount }[]} country />`; mốc `#stand-<code>` trên trang ngày đua cho giai đoạn 3 gắn sơ đồ ghế.

- [ ] **Step 1: Test thất bại**

```ts
test('lọc bằng địa chỉ, chia sẻ được', async ({ page }) => {
  await page.goto('/season'); await page.getByLabel('Quốc gia').selectOption('JP'); await page.getByLabel('Tháng').selectOption('5');
  await page.getByRole('button', { name: 'Lọc' }).click();
  await expect(page).toHaveURL(/country=JP/); await expect(page.getByRole('link', { name: /Tokyo Yushun/ })).toBeVisible();
});
test('bộ lọc chạy khi tắt JavaScript', async ({ browser }) => {
  const page = await (await browser.newContext({ javaScriptEnabled: false })).newPage();
  await page.goto('/season'); await page.getByLabel('Tháng').selectOption('12'); await page.getByRole('button', { name: 'Lọc' }).click();
  await expect(page.getByRole('link', { name: /Arima Kinen/ })).toBeVisible();
});
test('tham số sai vẫn mở được', async ({ page }) => { expect((await page.goto('/season?month=13&page=-1&country=XX'))!.status()).toBe(200); });
test('không có kết quả thì chỉ cách làm tiếp', async ({ page }) => { await page.goto('/season?q=zzzz'); await expect(page.getByRole('link', { name: 'Xoá bộ lọc' })).toBeVisible(); });
test('ngày dự kiến có nhãn', async ({ page }) => { /* mở một giải Listed mùa thu */ await expect(page.getByText('dự kiến').first()).toBeVisible(); });
test('hiện hai múi giờ', async ({ page }) => { await page.goto('/race-days/churchill-downs-2027-05-01'); await expect(page.getByText('05:57, 02/05')).toBeVisible(); });
test('ngày đua lạ trả 404', async ({ page }) => { expect((await page.goto('/race-days/khong-co'))!.status()).toBe(404); });
```

- [ ] **Step 2: Chạy.** Expected: FAIL.
- [ ] **Step 3: Cài đặt.** Bộ lọc là form GET. Bản đồ là SVG dựng ở máy chủ từ `world-atlas` (`countries-50m.json`): `geoMercator` cho Nhật, `geoAlbersUsa` cho Mỹ; không gọi dịch vụ bản đồ ngoài. Điểm trên bản đồ là liên kết, kèm danh sách chữ có cùng nội dung. Trang ngày đua hiện giờ mở màn (kèm "dự kiến" khi `timeEstimated`), giờ chạy từng giải nếu có, khán đài, giá và câu "Mở bán khi có tài khoản" cho tới giai đoạn 3. Trang ngày đua đặt `robots: { index: false }`.
- [ ] **Step 4: Chạy.** Expected: PASS.
- [ ] **Step 5: Commit** `feat: browse the season and race days`

---

### Task 11: Trường đua với dòng thời gian, ngựa và nài

**Files:**
- Create: `src/app/[locale]/{venues,horses,jockeys}/page.tsx` và `[slug]/page.tsx` của từng mục, `src/ui/timeline.tsx`
- Test: `e2e/catalog.spec.ts`

**Interfaces:**
- Consumes: `listVenues`, `getVenue`, `listHorses`, `getHorse`, `listJockeys`, `getJockey`, `<Silk>`, `<Course>`.
- Produces: `<Timeline events={VenueEvent[]} kind?: EventKind />`, mốc `#year-<năm>`.

- [ ] **Step 1: Test thất bại**

```ts
test('dòng thời gian từ thành lập tới nay', async ({ page }) => {
  await page.goto('/venues/nakayama');
  const years = await page.getByTestId('event-year').allInnerTexts();
  expect(years.map(Number)).toEqual([...years.map(Number)].sort((a, b) => a - b));
  expect(years.length).toBeGreaterThanOrEqual(8);
});
test('sự kiện nào cũng dẫn nguồn', async ({ page }) => { await page.goto('/venues/belmont-park'); expect(await page.getByRole('link', { name: /^Nguồn/ }).count()).toBe(await page.getByTestId('event-year').count()); });
test('lọc sự kiện chấn động', async ({ page }) => { await page.goto('/venues/belmont-park?kind=shock'); await expect(page.getByText('Ruffian').first()).toBeVisible(); });
test('nhảy từ sự kiện sang trang ngựa', async ({ page }) => { /* 1973 → Secretariat */ await expect(page).toHaveURL(/horses\/secretariat/); });
test('lịch sử chưa đủ thì nói rõ', async ({ page }) => { await page.goto('/venues/himeji'); await expect(page.getByText('Lịch sử đang được bổ sung')).toBeVisible(); });
test('lọc và sắp xếp ngựa', async ({ page }) => { await page.goto('/horses?country=JP&sort=wins'); await expect(page.getByRole('link', { name: /Secretariat/ })).toHaveCount(0); });
```

- [ ] **Step 2: Chạy.** Expected: FAIL.
- [ ] **Step 3: Cài đặt.** Dòng "Lịch sử đang được bổ sung" hiện khi dưới 8 sự kiện. Sự kiện `featured` dùng cỡ chữ lớn hơn. Bảng ngựa ở 390px đổi thành danh sách, không kéo ngang. Áo nài ghi "Áo minh hoạ".
- [ ] **Step 4: Chạy.** Expected: PASS.
- [ ] **Step 5: Commit** `feat: add racecourse history, horses and jockeys`

---

### Task 12: Kiểm tra cuối giai đoạn

**Files:**
- Create: `e2e/quality.spec.ts`
- Modify: `.github/workflows/ci.yml`, `README.md`, `compose.yaml`

- [ ] **Step 1: Test chung** cho 9 trang, ba ngôn ngữ, ở 360, 768 và 1440px: không kéo ngang, axe không lỗi, không lỗi console, không chuỗi khoá dịch bị lộ. Danh sách: `/`, `/season`, `/race-days/tokyo-2027-05-30`, `/venues`, `/venues/tokyo`, `/horses`, `/horses/deep-impact`, `/jockeys`, `/jockeys/yutaka-take`.

- [ ] **Step 2: Tốc độ.** Trên bản build, giả lập 4G bằng CDP (1,6 Mbps, độ trễ 150ms), nội dung lớn nhất của trang chủ hiện trong **2500ms**, lấy trung vị 5 lần. Test này chạy riêng, không song song với test khác.

- [ ] **Step 3: CI và Docker** chạy `db:migrate` rồi `data:import` trước e2e; dịch vụ `setup` của compose chạy cả hai, nên `docker compose up` cho ra web có dữ liệu.

- [ ] **Step 4: Chạy trọn bộ**

Run: `npm run typecheck && npm run lint && npm test && npm run e2e`
Expected: tất cả thoát 0.
Run: `docker compose down && docker compose up -d --build --wait && curl -fsS localhost:3000/ja/venues/tokyo | grep -c 1933`
Expected: từ 1 trở lên.

- [ ] **Step 5: README**: cách nhập dữ liệu, cách thêm mùa mới, bảng nguồn.

- [ ] **Step 6: Commit** `test: cover content pages across sizes and languages`
