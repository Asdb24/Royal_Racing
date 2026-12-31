# Royal Racing

Horse racing ticketing web application covering major US and Japanese race days. This is a portfolio demo: no real tickets are sold, payments run in test mode only, and the project is not affiliated with any race organiser.

The archived coursework version is tagged `v1-coursework`.

- [Design specification](docs/superpowers/specs/2026-12-28-royal-racing-rebuild-design.md)
- [Implementation roadmap](docs/superpowers/plans/2026-12-28-royal-racing-roadmap.md)
- [Deployment guide (Docker)](docs/DEPLOY.md)

## What it does

- **Race catalogue and history:** Browse US and Japanese race days, racecourses, timelines with required source URLs, horses, and jockeys in three languages (`en` at `/`, `ja` at `/ja`, `vi` at `/vi`). No auto-redirect by browser language.
- **Home race simulation:** Deterministic, seeded oval race simulation rendered with canvas and synced stand links, with pause and reduced-motion support.
- **Seating and holds:** Stand filtering, side-by-side seat views, reserved seats and general admission backed by one `seats` table, best-seats finder, and timed seat holds with extensions and per-day ticket limits.
- **Payments, tickets, and invoices:** Payment gateway interface with a built-in simulator and optional Stripe test mode, webhook-driven settlement, signed QR tickets, `.ics` calendar downloads, tax-inclusive PDF invoices and adjustments in the viewer's language, and self-service cancellations.
- **Bundles, ballots, waiting lists, transfers, resale, and alerts:** Multi-day bundles, fair seeded ballots with published SHA-256 commitments verifiable with `node scripts/verify-ballot.mjs <proof.json>`, FIFO waiting lists with non-extendable offers, ticket transfers with recall and return, a face-value-capped ticket resale marketplace, and race email reminders with RFC 8058 one-click unsubscribe.
- **Admin and gate scanning:** Race-day status transitions, stand pricing, booking rules, role assignment, append-only audit log, failed-refund and dead-job recovery queues, race-day cancellation, and a mobile gate scanner.
- **Optional demo mode (`DEMO_MODE=true`):** Off by default. When enabled, `/demo` offers passwordless sign-in for Customer (isolated 24-hour `.invalid` accounts), Gate staff, and Admin. A demo admin can manage demo ballots, demo bundles (slugs automatically prefixed with `demo-`), and demo resale listings alongside demo orders, race-day status, gate check-in toggle, and stand prices, or cancel race days with no active real customer orders. Global booking and refund settings, race-day schedule edits (`updateRaceDayScheduleAction`), racecourses, historical events, horses, jockeys, CSV imports, and account roles are view-only (write attempts return `DEMO_READ_ONLY`). Real customer emails are masked in admin queries and search, real orders remain viewable without refunds, invoice PDF downloads, or resale listing price/status details, and real recovery items are hidden. A nightly reset job runs through `/api/internal/jobs/demo-reset`.
- **Operations and SEO:** Structured single-line JSON logs with request IDs and field redaction, `/api/health` (liveness) and `/api/ready` (database, migration count, dead outbox jobs), `sitemap.xml`, `robots.txt`, and a dynamic Open Graph image. Private, account, checkout, orders, pay, tickets, invoice verification, race-day booking (`/race-days`), alert unsubscribe (`/alerts/unsubscribe`), ballots (`/ballot`, `/ballot/[id]/proof`), resale details (`/resale/[id]`), bundle details (`/packages/[slug]`), admin, gate, and demo routes emit `noindex`; `/resale` and `/packages` stay indexable while emitting `Cache-Control: private, no-store, must-revalidate`.

## Architecture

```mermaid
flowchart TD
  Browser["Browser (EN / JA / VI)"] --> Proxy["src/proxy.ts (locale, CSP nonce, x-request-id, noindex)"]
  Proxy --> App["Next.js 16 App Router & API Routes"]
  App --> Modules["Domain modules (src/modules/*)"]
  Modules --> DB["PostgreSQL 18 (Drizzle ORM + SQL migrations)"]
  Modules --> Mail["SMTP / Mailpit (.invalid guard)"]
  Modules --> Pay["Stripe test mode / Simulator"]
  Jobs["jobs container (scripts/jobs-scheduler.mjs)"] -->|"POST /api/internal/jobs"| App
  Jobs -->|"POST /api/internal/jobs/demo-reset (DEMO_MODE=true)"| App
```

ESLint enforces module boundaries: code under `src/modules/` cannot import React, Next.js, `next-intl`, `@/app/*`, or `@/ui/*`, and files outside `src/modules/` import modules only through their barrel file (`@/modules/<name>`).

## Hard problems solved and tests

| Problem | Approach | Test proof |
| --- | --- | --- |
| Concurrent seat holds and deadlocks | Unique `seat_claims` constraint, canonical lock ordering (`race_days` -> `users` -> `orders` -> `payments` -> `seats`), advisory locks | [hold-concurrency.pg.test.ts](src/modules/booking/hold-concurrency.pg.test.ts), [hold.pg.test.ts](src/modules/booking/hold.pg.test.ts), [deadlock.pg.test.ts](src/modules/payments/deadlock.pg.test.ts) |
| Duplicate webhooks and late payments | Idempotent `payment_events` key, transaction settlement, automatic reclaim or refund when payment arrives after hold expiry | [settle.pg.test.ts](src/modules/payments/settle.pg.test.ts), [settle-late.pg.test.ts](src/modules/payments/settle-late.pg.test.ts), [chaos.pg.test.ts](src/modules/payments/chaos.pg.test.ts) |
| Idempotent race-day cancellations and refunds | Per-order refund keys and outbox retry queues so repeated runs do not double-refund | [cancel.pg.test.ts](src/modules/tickets/cancel.pg.test.ts), [cancel-race-day-state.pg.test.ts](src/modules/tickets/cancel-race-day-state.pg.test.ts), [cancel-race-day-used.pg.test.ts](src/modules/payments/cancel-race-day-used.pg.test.ts), [outbox.pg.test.ts](src/modules/outbox/outbox.pg.test.ts) |
| Concurrent gate check-ins | Partial unique index admitting each ticket once even under parallel scans | [concurrency.pg.test.ts](src/modules/gate/concurrency.pg.test.ts), [check-in.test.ts](src/modules/gate/check-in.test.ts) |
| Gapless immutable invoices in three languages | `invoice_counters` table, DB immutability trigger, tax-inclusive integer arithmetic, snapshot-based PDF rendering | [numbering.pg.test.ts](src/modules/invoicing/numbering.pg.test.ts), [tax.test.ts](src/modules/invoicing/tax.test.ts), [render.test.ts](src/modules/invoicing/pdf/render.test.ts), [schema-demo.test.ts](src/db/schema-demo.test.ts) |
| Fair seeded race simulation | Lane/overtaking kinematics with no gate-position bias | [fairness.test.ts](src/race-sim/fairness.test.ts) |
| Demo isolation and admin restrictions | Data-flagged `is_demo` users/orders, `.invalid` mail suppression, default-deny admin action policy, locked nightly reset that skips active checkouts | [sign-in.test.ts](src/modules/demo/sign-in.test.ts), [reset-disabled.test.ts](src/modules/demo/reset-disabled.test.ts), [reset.test.ts](src/modules/demo/reset.test.ts), [admin-actions-matrix.test.ts](src/app/[locale]/demo/admin-actions-matrix.test.ts), [demo.pg.test.ts](src/modules/demo/demo.pg.test.ts) |
| Log redaction and SEO safety | Recursive key/pattern scrubbing in JSON logs, private pages kept out of search engines | [logger.test.ts](src/lib/logger.test.ts), [guard.test.ts](src/modules/mail/guard.test.ts), [sitemap.test.ts](src/lib/seo/sitemap.test.ts), [robots.test.ts](src/lib/seo/robots.test.ts) |

## Quick start with Docker

Requires Docker Engine / Docker Compose and Node.js >= 24 (to generate `.env` with random secrets).

```bash
npm run setup:env
docker compose up -d --build --wait
```

Open `http://localhost:3000` (Japanese at `/ja`, Vietnamese at `/vi`). Health checks: `/api/health` and `/api/ready`. Captured emails: Mailpit at `http://127.0.0.1:8025`.

To try the passwordless demo locally, set `DEMO_MODE=true` in `.env`, run `docker compose up -d app jobs` so both read it, then open `http://localhost:3000/demo`.

Stop services:

```bash
docker compose stop
```

## Local development

Requires Node.js >= 24 and PostgreSQL (Docker maps it to port **5433** by default to avoid colliding with a host server on 5432; set `PG_PORT` to override it).

```bash
npm ci
npm run setup:env
docker compose up -d --wait db mailpit
npm run db:setup
npm run dev
```

When running the standalone bundle directly outside Docker, run `node scripts/start-standalone.mjs` (it loads `.env` if present without overriding existing variables, copies `.next/static`, `public/`, `drizzle/meta/_journal.json`, and `data/`, listens on every address unless `HOSTNAME` is an IP address or `localhost`, and defaults `PORT` to `3100` or the port from `SITE_URL` if present). `npm run db:setup` runs migrations, `npm run data:import -- --keep-existing` (preserving admin edits and extra DB rows), and `npm run data:project -- 2028`. On Windows PowerShell where `npm.ps1` is blocked, use `npm.cmd` and `npx.cmd`.

## Checks and CI

GitHub runs every check on each pull request, split over several machines (`.github/workflows/ci.yml`). On your own computer, run the small ones while you work:

- `npm run typecheck`: TypeScript strict check, after Next.js has written its own types.
- `npm run lint`: ESLint checks, module boundaries, and file/function length limits.
- `npm test`: Vitest unit and PGlite tests.
- `npm run test:pg`: Real PostgreSQL concurrency and migration upgrade tests (requires `TEST_DATABASE_URL`).
- `npm run build`: Production standalone build (succeeds without `.env` or a database).
- `npm run e2e`: Playwright browser tests (port 3100).
- `npm run ci`: Runs the same steps as GitHub, one after another, and prints a timed summary table. Name the steps to run only those: `npm run ci -- typecheck lint`. If the computer runs short of memory, set `E2E_WORKERS` to run fewer browsers at once (each needs about 1 GB).

## Credits

Built with assistance from **Claude** and **Gemini**.
