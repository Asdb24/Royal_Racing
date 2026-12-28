# Giai đoạn 0: Nền móng Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Thay code cũ bằng một ứng dụng Next.js trống nhưng hoàn chỉnh: ba ngôn ngữ, khung giao diện, kết nối PostgreSQL, Docker và CI.

**Architecture:** Một ứng dụng Next.js App Router. Mọi trang nằm dưới `src/app/[locale]`. Cấu hình môi trường được kiểm tra lúc khởi động. Token màu và chữ khai báo một nơi trong `globals.css`.

**Tech Stack:** Next.js 16.5.3, React 19.3.1, TypeScript 6.0.3, Tailwind CSS 4.3.5, next-intl 4.17.5, Drizzle 0.45.4, pg 8.23.1, Zod 4.6.7, Vitest 5.1.2, Playwright 1.66.1.

**Spec:** `docs/superpowers/specs/2026-12-28-royal-racing-rebuild-design.md` (mục 5.4, 6, 7). Quy ước chung: `docs/superpowers/plans/2026-12-28-royal-racing-roadmap.md`.

## Global Constraints

- Phiên bản đúng như bảng trong lộ trình. TypeScript **dưới 6.1**. Cài bằng `npm i --save-exact`.
- Ngôn ngữ: `en` mặc định (không tiền tố), `ja` ở `/ja`, `vi` ở `/vi`, không tự đổi theo máy. Đổi ngôn ngữ giữ nguyên trang đang xem. **Đổi ngày 2026-12-28, sau khi Task 2 đến 5 đã bắt đầu:** các ví dụ bên dưới còn viết theo `vi` mặc định và `/en`; khi khác nhau thì dòng này đúng.
- Màu: theo bảng "Màu" trong lộ trình (đổi ngày 2026-12-28; class `bg-page`, `border-line`, `bg-pick` trong ví dụ bên dưới không còn dùng). Chữ: Familjen Grotesk, có dấu tiếng Việt.
- Chân mọi trang (vi): "Bản demo portfolio. Không bán vé thật, không liên kết với ban tổ chức." (en): "Portfolio demo. No real tickets are sold. Not affiliated with any race organiser." (ja): "ポートフォリオ用のデモです。実際のチケットは販売していません。主催者とは関係ありません。"
- Không viết chuỗi hiển thị trong component; mọi chuỗi nằm ở `messages/{en,ja,vi}.json`.
- `next build` phải chạy được **khi không có database và không có biến môi trường**.
- Vừa màn hình từ 360px, không kéo ngang cả trang.
- Không ghi lại email hay mật khẩu trong README cũ vào bất kỳ đâu, kể cả commit message.
- Commit trên nhánh `rebuild`. Không push.

## Review Focus

1. Thiếu `DATABASE_URL`: ứng dụng phải tắt kèm tên biến bị thiếu, không đứng im trả lỗi 500. (Task 3)
2. Database tắt khi ứng dụng đang chạy: `/api/health` trả 503 trong 3 giây, không treo. (Task 3)
3. Khách mở `/en/abc` không tồn tại: trang 404 bằng tiếng Anh, vẫn có menu. (Task 4)
4. Đổi ngôn ngữ ở trang có tham số lọc: giữ cả đường dẫn lẫn tham số. (Task 4)
5. Menu tiếng Việt ở màn 1200px, lỗi có thật của bản cũ: không mục nào đè nhau. (Task 4)

## Cần có trước khi bắt đầu

- Docker Desktop phải đang chạy (`docker info` in ra phiên bản). Lúc viết plan nó đang tắt.
- Cổng 5432 trên máy này đã có PostgreSQL khác dùng, nên database của dự án mở ở cổng **5433**.

## File Structure

```
.env.example  .gitignore  .dockerignore  Dockerfile  compose.yaml
next.config.ts  tsconfig.json  postcss.config.mjs  eslint.config.mjs
vitest.config.ts  playwright.config.ts  .github/workflows/ci.yml
messages/{vi,en}.json
src/env.ts                    đọc và kiểm tra biến môi trường
src/instrumentation.ts        gọi env lúc khởi động
src/proxy.ts                  định tuyến ngôn ngữ
src/i18n/{routing,navigation,request}.ts
src/db/client.ts              kết nối, kiểu Db
src/app/globals.css           token
src/app/[locale]/{layout,page,not-found}.tsx
src/app/[locale]/[...rest]/page.tsx   đường dẫn lạ → 404 có menu
src/app/api/health/route.ts
src/ui/{logo,site-header,site-footer,locale-switch,button}.tsx
e2e/shell.spec.ts
```

---

### Task 1: Cất bản cũ, mở nhánh mới

**Files:**
- Create: `.gitignore`
- Modify: `README.md`
- Delete: `server.js`, `users.json`, `publics/`, `package.json`

**Interfaces:**
- Produces: nhánh `rebuild`, thẻ `v1-coursework`.

- [ ] **Step 1: Gắn thẻ và tạo nhánh**

```bash
git tag v1-coursework main
git switch -c rebuild
```

- [ ] **Step 2: Kiểm tra trước khi xoá**

Run: `git status --short && git ls-files | grep -vE '^docs/'`
Expected: chỉ `docs/superpowers/` chưa theo dõi; danh sách file gồm đúng README.md, package.json, server.js, users.json và `publics/*`. Có file lạ thì dừng lại hỏi.

- [ ] **Step 3: Xoá code cũ**

```bash
git rm -r server.js users.json package.json publics
```

- [ ] **Step 4: Viết lại README**

Thay toàn bộ nội dung bằng: tên dự án, một câu mô tả, dòng "Đang được làm lại; bản môn học ở thẻ `v1-coursework`", link tới bản thiết kế và lộ trình. Bảng tài khoản mẫu cũ biến mất hoàn toàn.

- [ ] **Step 5: `.gitignore`**

Gồm: `node_modules`, `.next`, `.env*`, `!.env.example`, `next-env.d.ts`, `*.tsbuildinfo`, `test-results`, `playwright-report`, `.superpowers`.

- [ ] **Step 6: Kiểm tra**

Run: `git grep -nIE 'password|mật khẩu' -- . ':!docs' ; echo done`
Expected: chỉ in `done`.

- [ ] **Step 7: Commit**

```bash
git add -A && git commit -m "chore: archive coursework version and start rebuild"
```

---

### Task 2: Khung Next.js hai ngôn ngữ

**Files:**
- Create: `package.json`, `next.config.ts`, `tsconfig.json`, `postcss.config.mjs`, `eslint.config.mjs`, `vitest.config.ts`, `messages/{vi,en}.json`, `src/i18n/{routing,navigation,request}.ts`, `src/proxy.ts`, `src/app/globals.css`, `src/app/[locale]/{layout,page}.tsx`
- Test: `src/i18n/messages.test.ts`

**Interfaces:**
- Produces: `routing` (`locales: ['vi','en']`, `defaultLocale: 'vi'`, `localePrefix: 'as-needed'`); `Link`, `redirect`, `usePathname`, `useRouter`, `getPathname` từ `@/i18n/navigation`; `type Locale = 'vi' | 'en'` từ `@/i18n/routing`; class Tailwind `bg-turf text-ink bg-page border-line bg-pick bg-dirt bg-finish`.
- Scripts: `dev`, `build`, `start`, `typecheck` (`tsc --noEmit`), `lint` (`eslint .`), `test` (`vitest run`), `e2e` (`playwright test`).

- [ ] **Step 1: Cài gói** theo bảng phiên bản trong lộ trình. `package.json` có `"private": true`, `"type": "module"`, `"engines": { "node": ">=24" }`.

- [ ] **Step 2: Viết test thất bại**

```ts
import { expect, it } from 'vitest';
import vi from '../../messages/vi.json';
import en from '../../messages/en.json';

const keys = (o: object, p = ''): string[] =>
  Object.entries(o).flatMap(([k, v]) => (typeof v === 'object' ? keys(v, `${p}${k}.`) : [`${p}${k}`]));

it('hai ngôn ngữ có cùng bộ khoá', () => {
  expect(keys(en).sort()).toEqual(keys(vi).sort());
});
it('không có chuỗi rỗng', () => {
  expect(JSON.stringify([vi, en])).not.toContain('""');
});
```

- [ ] **Step 3: Chạy, thấy lỗi thiếu file**

Run: `npm test`
Expected: FAIL, không tìm thấy `messages/vi.json`.

- [ ] **Step 4: Cấu hình**

- `next.config.ts`: `output: 'standalone'`, bọc bằng `createNextIntlPlugin()`.
- `tsconfig.json`: `strict`, `noUncheckedIndexedAccess`, `moduleResolution: "bundler"`, `jsx: "react-jsx"`, `paths: { "@/*": ["./src/*"] }`.
- `vitest.config.ts`: `resolve: { tsconfigPaths: true }`, `test.include: ['src/**/*.test.ts']`.
- `eslint.config.mjs`: `eslint-config-next/core-web-vitals`, `eslint-config-next/typescript`, thêm quy tắc cho `src/modules/**`:

```js
'no-restricted-imports': ['error', { patterns: [
  { group: ['react', 'react-dom', 'next', 'next/*', 'next-intl', 'next-intl/*', '@/app/*', '@/ui/*'], message: 'modules không phụ thuộc giao diện' },
] }]
```
  và cho mọi file ngoài `src/modules`: cấm `@/modules/*/*` (chỉ được import `@/modules/<tên>`).

- [ ] **Step 5: Ngôn ngữ**

`request.ts` đọc ngôn ngữ bằng `rootParams.locale()` từ `next/root-params`, không hợp lệ thì dùng `vi`. `proxy.ts` xuất `createMiddleware(routing)` với matcher `'/((?!api|_next|.*\\..*).*)'`. `layout.tsx`: `await params`, `hasLocale` sai thì `notFound()`; font `Familjen_Grotesk({ subsets: ['latin', 'vietnamese'] })`; **không** đặt `generateStaticParams` ở layout, vì trang có database không được dựng sẵn lúc build.

- [ ] **Step 6: Token** trong `globals.css` bằng `@theme`: `--color-turf`, `--color-ink`, `--color-page`, `--color-line`, `--color-pick`, `--color-dirt`, `--color-finish` theo Global Constraints.

- [ ] **Step 7: Kiểm tra**

Run: `npm test && npm run typecheck && npm run lint && npm run build`
Expected: test 2 passed; ba lệnh sau thoát 0; build xong khi không có `.env`.

- [ ] **Step 8: Kiểm tra quy tắc lint có tác dụng**

Tạm tạo `src/modules/x/index.ts` với `import 'react'`, chạy `npm run lint`.
Expected: FAIL "modules không phụ thuộc giao diện". Xoá file tạm.

- [ ] **Step 9: Commit** `feat: scaffold bilingual Next.js app`

---

### Task 3: Cấu hình, database và kiểm tra tình trạng

**Files:**
- Create: `src/env.ts`, `src/instrumentation.ts`, `src/db/client.ts`, `src/db/schema.ts` (tạm `export {}`), `src/app/api/health/route.ts`, `compose.yaml`, `.env.example`, `drizzle.config.ts`
- Test: `src/env.test.ts`, `src/db/health.test.ts`

**Interfaces:**
- Produces:
  - `parseEnv(source: Record<string, string | undefined>): Env`, `env(): Env`, với `Env = { DATABASE_URL: string }`
  - `type Db = PgDatabase<PgQueryResultHKT, typeof schema>`; `db(): Db` (tạo khi gọi lần đầu, `casing: 'snake_case'`)
  - `checkDatabase(db: Db, timeoutMs?: number): Promise<boolean>` trong `src/db/health.ts`

- [ ] **Step 1: Test thất bại**

```ts
it('nêu tên biến bị thiếu', () => {
  expect(() => parseEnv({})).toThrow(/DATABASE_URL/);
});
it('từ chối địa chỉ sai dạng', () => {
  expect(() => parseEnv({ DATABASE_URL: 'abc' })).toThrow(/DATABASE_URL/);
});
```

```ts
it('trả true khi database trả lời', async () => {
  expect(await checkDatabase(drizzle(new PGlite()) as unknown as Db)).toBe(true);
});
it('trả false thay vì treo', async () => {
  const stuck = { execute: () => new Promise(() => {}) } as unknown as Db;
  const t = Date.now();
  expect(await checkDatabase(stuck, 200)).toBe(false);
  expect(Date.now() - t).toBeLessThan(1000);
});
```

- [ ] **Step 2: Chạy** `npm test`. Expected: FAIL, thiếu module.

- [ ] **Step 3: Cài đặt** `env.ts`, `client.ts`, `health.ts` (`select 1`, hết giờ mặc định 3000ms, lỗi kết nối trả `false`).

- [ ] **Step 4: `instrumentation.ts`**

`register()` chỉ chạy khi `NEXT_RUNTIME === 'nodejs'`, gọi `env()`. Bắt lỗi, in thông báo rồi **`process.exit(1)`**. Đã thử: nếu chỉ ném lỗi, Next vẫn sống và trả 500 cho mọi yêu cầu.

- [ ] **Step 5: `/api/health`**: `dynamic = 'force-dynamic'`; `200 {"status":"ok"}` hoặc `503 {"status":"database_unavailable"}`.

- [ ] **Step 6: `compose.yaml`** phần database: `postgres:18-alpine`, cổng `127.0.0.1:5433:5432`, volume đặt tên, healthcheck `pg_isready`. `.env.example`: `DATABASE_URL=postgres://royal:royal@localhost:5433/royal`.

- [ ] **Step 7: Kiểm tra trên bản chạy thật**

```bash
docker compose up -d --wait db
npm test && npm run build
cp -r .next/static .next/standalone/.next/
DATABASE_URL= node .next/standalone/server.js; echo "exit $?"
```
Expected: log có `DATABASE_URL`, `exit 1`.

Rồi chạy lại với `DATABASE_URL` đúng: `/api/health` trả 200. Chạy `docker compose stop db`: trả 503 trong 3 giây.

- [ ] **Step 8: Commit** `feat: validate environment and report database health`

---

### Task 4: Khung giao diện

**Files:**
- Create: `src/ui/{logo,site-header,site-footer,locale-switch,button}.tsx`, `src/app/[locale]/not-found.tsx`, `src/app/[locale]/[...rest]/page.tsx`, `playwright.config.ts`
- Modify: `src/app/[locale]/{layout,page}.tsx`, `messages/*.json`
- Test: `e2e/shell.spec.ts`

**Interfaces:**
- Produces: `<Logo size={number} />` (SVG có `<title>`), `<Button variant="primary" | "quiet">`, `<SiteHeader />`, `<SiteFooter />`, `<LocaleSwitch />`. Logo lấy hình từ hoá đơn mẫu: viền turf, đường trắng, lòng pick, vạch finish.
- Menu: Mùa giải `/season`, Ngựa `/horses`, Nài ngựa `/jockeys`, Trường đua `/venues`. "Vé của tôi" và "Đăng nhập" thêm ở giai đoạn 3.

- [ ] **Step 1: Test thất bại**

```ts
for (const width of [360, 768, 1024, 1200, 1440]) {
  test(`menu không đè nhau ở ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await page.goto('/');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    const boxes = await page.getByRole('banner').getByRole('link').evaluateAll((els) =>
      els.filter((e) => e.checkVisibility()).map((e) => e.getBoundingClientRect().toJSON()));
    for (const [i, a] of boxes.entries()) for (const b of boxes.slice(i + 1))
      expect(a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top).toBe(true);
  });
}
test('đổi ngôn ngữ giữ trang và tham số', async ({ page }) => {
  await page.goto('/khong-co?country=JP');
  await page.getByRole('link', { name: 'English' }).click();
  await expect(page).toHaveURL('/en/khong-co?country=JP');
});
test('404 đúng ngôn ngữ và vẫn có menu', async ({ page }) => {
  const res = await page.goto('/en/abc');
  expect(res?.status()).toBe(404);
  await expect(page.getByRole('heading', { name: 'Page not found' })).toBeVisible();
  await expect(page.getByRole('banner')).toBeVisible();
});
test('mọi trang ghi rõ là demo', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('contentinfo')).toContainText('Không bán vé thật, không liên kết với ban tổ chức');
});
test('không lỗi tiếp cận', async ({ page }) => {
  await page.goto('/');
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
});
```

- [ ] **Step 2: Chạy**

Cài trình duyệt một lần: `npx playwright install chromium`. `playwright.config.ts` khởi động `npm run build && npm run start` ở cổng 3100, `DATABASE_URL` lấy từ môi trường.
Run: `npm run e2e`. Expected: FAIL.

- [ ] **Step 3: Cài đặt.** Dưới 768px menu gập vào `<details>`, không cần JavaScript. `[...rest]/page.tsx` chỉ gọi `notFound()`. Đầu trang có liên kết "Bỏ qua menu" tới `<main id="main">`.

- [ ] **Step 4: Chạy lại** `npm run e2e`. Expected: 9 passed.

- [ ] **Step 5: Nhìn bằng mắt** ở 1440px và 390px, so với bản mẫu `docs/superpowers/specs/2026-12-28-royal-racing-mockup.html`.

- [ ] **Step 6: Commit** `feat: add site shell with accessible navigation`

---

### Task 5: Docker và CI

**Files:**
- Create: `Dockerfile`, `.dockerignore`, `.github/workflows/ci.yml`
- Modify: `compose.yaml`, `README.md`

**Interfaces:**
- Produces: `docker compose up` mở ứng dụng ở `http://localhost:3000`. CI có hai job chạy song song: `check` (typecheck, lint, test) và `e2e` (PostgreSQL 18 service, build, Playwright).

- [ ] **Step 1: `Dockerfile`** ba bước (deps, build, run) trên `node:26-slim`; bước cuối chép `.next/standalone`, `.next/static`, `public` nếu có; chạy bằng người dùng `node`; `HOSTNAME=0.0.0.0`; healthcheck gọi `/api/health` bằng `node -e`.

- [ ] **Step 2: Thêm dịch vụ `app`** vào compose, chờ `db` khoẻ.

- [ ] **Step 3: Kiểm tra**

Run: `docker compose up -d --build --wait && curl -fsS localhost:3000/api/health`
Expected: `{"status":"ok"}`.
Run: `docker compose exec app id -un`
Expected: `node`.

- [ ] **Step 4: CI** cho `pull_request` và push vào `main`, `rebuild`: `npm ci`, Node 26, quyền `contents: read`, các action ghim theo mã commit.

- [ ] **Step 5: README**: cách chạy bằng Docker, cách chạy để phát triển, các lệnh kiểm tra.

- [ ] **Step 6: Chạy lại toàn bộ**

Run: `npm run typecheck && npm run lint && npm test && npm run e2e`
Expected: tất cả thoát 0. CI chỉ chạy thật sau khi push; ghi rõ điều đó khi báo cáo.

- [ ] **Step 7: Commit** `ci: add container image and checks`
