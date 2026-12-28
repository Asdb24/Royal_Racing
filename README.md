# Royal Racing

Web bán vé xem đua ngựa Mỹ và Nhật Bản. Đây là bản demo portfolio: không bán vé thật, không liên kết với ban tổ chức.

Đang được làm lại từ đầu. Bản môn học cũ nằm ở thẻ `v1-coursework`.

- [Bản thiết kế](docs/superpowers/specs/2026-12-28-royal-racing-rebuild-design.md)
- [Lộ trình triển khai](docs/superpowers/plans/2026-12-28-royal-racing-roadmap.md)

## Chạy bằng Docker

Cần Docker Desktop đang chạy.

```bash
docker compose up -d --build --wait
```

Mở ứng dụng tại `http://localhost:3000`. Kiểm tra tình trạng tại `http://localhost:3000/api/health`.

Lưu ý: khi chạy trực tiếp bản standalone (`node .next/standalone/server.js`) ngoài Docker, cần đặt `HOSTNAME=0.0.0.0` (hoặc dùng `node scripts/start-standalone.mjs`). Nếu đặt `HOSTNAME=127.0.0.1`, Next.js 16 standalone + `next-intl` có thể tạo vòng lặp redirect trên đường dẫn mặc định `/`.

Dừng dịch vụ:

```bash
docker compose stop
```

## Chạy để phát triển

Yêu cầu Node.js >= 24 (khuyên dùng Node 26) và Docker Desktop.

1. Cài gói:

   ```bash
   npm ci
   ```

2. Sao chép `.env.example` thành `.env.local` (PostgreSQL của dự án mở ở cổng **5433** để tránh đụng cổng 5432 trên máy):

   ```bash
   cp .env.example .env.local
   ```

3. Khởi động database và chạy dev server:

   ```bash
   docker compose up -d --wait db
   npm run dev
   ```

   Trang tiếng Anh mặc định ở `http://localhost:3000`, tiếng Nhật ở `http://localhost:3000/ja`, tiếng Việt ở `http://localhost:3000/vi`. Ứng dụng không tự đổi ngôn ngữ theo trình duyệt.

## Kiểm tra

- `npm run typecheck` — kiểm tra kiểu TypeScript (`tsc --noEmit`)
- `npm run lint` — kiểm tra quy tắc ESLint và ranh giới module
- `npm test` — chạy unit test với Vitest
- `npm run build` — build production (chạy được khi không có `.env` và không có database)
- `npm run e2e` — chạy kiểm thử trình duyệt và tiếp cận với Playwright (cổng 3100, cần `DATABASE_URL`)
- `npm run ci` — chạy toàn bộ CI trên máy (`typecheck`, `lint`, `test` song song; sau đó `build` không biến môi trường; sau đó khởi động PostgreSQL trong Docker và chạy `e2e`)

Trên Windows PowerShell, nếu `npm.ps1` bị chặn thì dùng `npm.cmd` và `npx.cmd`.

Workflow `.github/workflows/ci.yml` chỉ kích hoạt thủ công (`workflow_dispatch`) và gọi cùng `npm run ci`.
