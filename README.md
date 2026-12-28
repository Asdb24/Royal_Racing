# Royal Racing

Horse racing ticketing web application covering major US and Japanese race days. This is a portfolio demo: no real tickets are sold, payments run in test mode only, and the project is not affiliated with any race organiser.

The application is being rebuilt from scratch. The archived coursework version is tagged `v1-coursework`.

- [Design specification](docs/superpowers/specs/2026-12-28-royal-racing-rebuild-design.md)
- [Implementation roadmap](docs/superpowers/plans/2026-12-28-royal-racing-roadmap.md)

## Quick start with Docker

Requires Docker Engine / Docker Compose.

```bash
docker compose up -d --build --wait
```

Open `http://localhost:3000` (Japanese at `/ja`, Vietnamese at `/vi`; the app never auto-redirects based on browser language). Health check: `http://localhost:3000/api/health`.

Stop services:

```bash
docker compose stop
```

## Local development

Requires Node.js >= 24 (Node 26 recommended) and PostgreSQL (provided via Docker on port **5433** to avoid colliding with a host server on 5432).

1. Install dependencies:

   ```bash
   npm ci
   ```

2. Create `.env.local` from `.env.example` and adjust values if needed:

   ```bash
   cp .env.example .env.local
   ```

3. Start PostgreSQL, create the tables and load the race data (safe to run again), then start the development server:

   ```bash
   docker compose up -d --wait db
   npm run db:setup
   npm run dev
   ```

When running the Next.js standalone bundle directly (`node .next/standalone/server.js`) outside Docker, set `HOSTNAME=0.0.0.0` (or run `node scripts/start-standalone.mjs`). Using `HOSTNAME=127.0.0.1` can trigger a redirect loop on `/` with `next-intl`.

On Windows PowerShell where `npm.ps1` is blocked, use `npm.cmd` and `npx.cmd`.

### Known Next.js HTTP normalization limitation

`skipTrailingSlashRedirect: true` lets `src/proxy.ts` handle trailing slashes, malformed percent-encoding (`400`), and single-hop `/en/` redirects (`308`) with full security headers. However, Next.js 16 still emits a pre-proxy `308` redirect (without custom headers from `proxy.ts` or `next.config.ts headers()`) for raw repeated-slash or backslash paths such as `//evil.com`, `/\evil.com`, `/en//evil.com`, and `/glossary//sub`. These redirects stay strictly same-origin; if custom security headers are also required on them, apply them at a reverse proxy or CDN in front of Next.js.

## Environment variables

Both variables are validated at runtime in `src/env.ts` on server startup. If either is missing or invalid, the server logs the variable name and exits with code `1`. `npm run build` succeeds without these variables set.

| Variable | Required | Description | Example |
| --- | --- | --- | --- |
| `DATABASE_URL` | Yes | PostgreSQL connection URL (`postgres://` or `postgresql://`). | `postgres://royal:royal@localhost:5433/royal` |
| `SITE_URL` | Yes | Public origin (`http://` or `https://`, no path, credentials, query, or hash) used at runtime for canonical and `hreflang` URLs. | `http://localhost:3000` |

## Checks and local CI

- `npm run typecheck` — TypeScript strict type checking (`tsc --noEmit`).
- `npm run lint` — ESLint checks, module boundaries, and file/function length limits.
- `npm test` — Unit tests with Vitest.
- `npm run build` — Production standalone build (runs cleanly without `.env` or a database).
- `npm run e2e` — Playwright end-to-end, motion, security-header, and WCAG 2.2 AAA checks (port 3100).
- `npm run ci` — Runs the full local pipeline (`typecheck`, `lint`, and `test` in parallel; `build` without `DATABASE_URL` or `SITE_URL`; PostgreSQL in Docker with the race data imported; `test:pg` in a separate database; then `e2e`, with the frame-timing tests alone at the end) and prints a summary table with timings.

The GitHub Actions workflow `.github/workflows/ci.yml` is manual-only (`workflow_dispatch`) and delegates to `npm run ci`.

## Directory structure

```text
.
├── docs/                  Design specifications and phase plans
├── e2e/                   Playwright suites split by topic (layout, i18n, motion, AAA, security, shell)
├── messages/              Locale catalogs (en.json, ja.json, vi.json)
├── scripts/               Local CI runner and standalone startup wrapper
└── src/
    ├── app/               Next.js App Router pages, root layout, fonts, API health route, split CSS
    ├── db/                Drizzle database client, schema, and health check
    ├── i18n/              next-intl routing, navigation, metadata, and kanji ruby parser
    ├── security/          CSP and HTTP security header builders
    ├── ui/                Shared layout, navigation, display preference, logo, and transition components
    ├── env.ts             Runtime environment validation
    ├── instrumentation.ts Server startup hook
    ├── proxy.ts           Locale routing, /en 308 redirect, per-request CSP nonce, internal headers
    └── startup.ts         Fail-fast startup validation helper
```

## Credits

Built with assistance from **Claude** and **Gemini**.
