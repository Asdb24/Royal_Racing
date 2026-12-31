# Deploying Royal Racing on a Docker host

Royal Racing runs as a Next.js standalone container paired with PostgreSQL 18, an SMTP server, and a lightweight scheduler container (`jobs`) that calls the internal jobs API. No vendor-specific services are required.

## 1. Prerequisites

- Docker Engine with Docker Compose v2.
- A reverse proxy terminating TLS in front of port `3000` (for example Caddy or Nginx), forwarding `x-forwarded-for` and `x-request-id`.
- An SMTP server (Mailpit is included in `compose.yaml` for local or demo mail capture; set `DOCKER_SMTP_URL` and `MAIL_FROM` in `.env` for real mail delivery).

## 2. Environment variables

Generate a fresh `.env` with distinct random secrets (never reuse secrets across variables or commit `.env` to git):

```bash
npm run setup:env
```

Review and set these values before starting. `docker compose` runs its own database and mail catcher, so it ignores `DATABASE_URL` and `SMTP_URL`: those two are for `npm run dev` on the host. To use another PostgreSQL or a real mail server with Docker, set `DOCKER_DATABASE_URL` or `DOCKER_SMTP_URL`.

`compose.yaml` keeps `depends_on` for the bundled `db` and `mailpit` services so plain `docker compose up` works with no extra flags. When using an external database or SMTP server, skip starting the local dependencies:

```bash
docker compose run --rm --no-deps setup
docker compose up -d --no-deps app jobs
```

| Variable | Required | Purpose |
| --- | --- | --- |
| `DATABASE_URL` | Yes | PostgreSQL connection URL (`postgres://` or `postgresql://`). Docker sets it from `DOCKER_DATABASE_URL`, or to the bundled `db` service when that is unset. |
| `SITE_URL` | Yes | Public origin (`https://your-domain.example`), no trailing path, credentials, query, or hash. In `compose.yaml`, defaults to `http://localhost:3000` when unset. |
| `AUTH_SECRET` | Yes | Random session signing secret (>= 32 non-whitespace chars, no placeholder value). Do not rotate `AUTH_SECRET` while any ballot is `scheduled` or `open` unless `BALLOT_SEED_KEY` is set, otherwise seed decryption fails with `SEED_DECRYPT_FAILED`. |
| `TICKET_SECRET` | Yes | Random ticket QR and invoice verification signing secret (>= 32 non-whitespace chars, no placeholder value). |
| `PAYMENT_SIMULATOR_SECRET` | Yes | Random secret for simulator payment webhooks (>= 32 non-whitespace chars, no placeholder value). |
| `JOBS_SECRET` | Yes | Random bearer token for `/api/internal/jobs*` (>= 32 non-whitespace chars, no placeholder value). |
| `SMTP_URL` | Yes | SMTP server URL (`smtp://` or `smtps://`). Docker sets it from `DOCKER_SMTP_URL`, or to the bundled `mailpit` service when that is unset. Mail caught by Mailpit never reaches a real inbox. |
| `MAIL_FROM` | Yes | Sender header containing a valid email address (`@`), without newline or control characters (`\r`, `\n`, `\u2028`, `\u2029`, `\0`). In `compose.yaml`, defaults to `Royal Racing <noreply@royal-racing.example>` when unset. |
| `STRIPE_SECRET_KEY` | No | Test-mode only (`sk_test_` or `rk_test_`). Live keys are rejected at startup. Requires `STRIPE_WEBHOOK_SECRET`. |
| `STRIPE_WEBHOOK_SECRET` | No | Required when `STRIPE_SECRET_KEY` is set (`whsec_`), and requires `STRIPE_SECRET_KEY`. |
| `TRUSTED_PROXIES` | No | Comma-separated proxy IPs or CIDRs allowed to supply `x-forwarded-for`. IPv4-mapped IPv6 CIDRs with prefix `>= 96` (for example `::ffff:10.0.0.0/104`) are normalized to IPv4 (`10.0.0.0/8`); prefixes `< 96` are rejected at startup. Rate-limit keys group IPv6 addresses by `/64` (full IPs remain stored on demo session rows) and route unresolvable `x-forwarded-for` headers into the shared `unresolved-proxy` bucket. **Required behind a reverse proxy when `DEMO_MODE=true`**: when empty (`direct`), demo sign-in shares one `200` requests per 10 minutes rate-limit bucket (instead of `10` per IP) and skips the `20` active demo sessions per IP cap (the global `5000` active session cap still applies). |
| `REVALIDATE_SECRET` | No | Optional secret for `POST /api/internal/revalidate`, sent in the `x-revalidate-secret` header (not `Authorization: Bearer`). When set, must be >= 32 non-whitespace chars, must not use a placeholder value, and must be distinct from `AUTH_SECRET`, `TICKET_SECRET`, `PAYMENT_SIMULATOR_SECRET`, `JOBS_SECRET`, and `BALLOT_SEED_KEY`. |
| `BALLOT_SEED_KEY` | No | Optional dedicated secret for encrypting ballot draw seeds (>= 32 non-whitespace chars, no placeholder value, and distinct from `AUTH_SECRET`, `TICKET_SECRET`, `PAYMENT_SIMULATOR_SECRET`, `JOBS_SECRET`, and `REVALIDATE_SECRET`). Falls back to `AUTH_SECRET` when unset; setting it allows rotating `AUTH_SECRET` safely while a ballot is `scheduled` or `open`. |
| `POSTGRES_PASSWORD` | No | Password for the bundled PostgreSQL `db` service (default `royal`). Change it before the first run because it is stored in the `pgdata` volume. `compose.yaml` embeds it verbatim in the default `DATABASE_URL`: use URL-safe characters, or keep it raw here and set `DOCKER_DATABASE_URL` (and host `DATABASE_URL`) with a percent-encoded password. Whenever you change it, change the password in the host `DATABASE_URL` to match, and wrap a value that contains `$` in single quotes so Compose does not read it as a variable. |
| `DOCKER_DATABASE_URL` | No | Overrides `DATABASE_URL` inside the `setup` and `app` Docker containers (defaults to the bundled `db` service `postgres://royal:${POSTGRES_PASSWORD:-royal}@db:5432/royal`). Set this when using an external PostgreSQL server. |
| `DOCKER_SMTP_URL` | No | Overrides `SMTP_URL` inside the `app` Docker container (defaults to the bundled `mailpit` service `smtp://mailpit:1025`). Set this when using an external SMTP server. |
| `PG_PORT` | No | Host port mapped to the bundled `db` service on `127.0.0.1` (default `5433`). |
| `DEMO_MODE` | No | `false` by default (`true`, `false`, `1`, or `0`; invalid values cause `app` and `jobs` to exit with status `1`). Set `true` only on public portfolio demos (enables passwordless `/demo`, 24h visitor accounts, 30-day real customer account cleanup leaving real admin/gate accounts untouched, and nightly reset). |
| `JOBS_INTERVAL_SECONDS` | No | Interval between background job ticks in `jobs` container (integer `10` to `86400`, default `60`; non-integers or out-of-range values cause `jobs` to exit with status `1`). |
| `DEMO_RESET_HOUR_UTC` | No | UTC hour (`0` to `23`) for nightly demo reset when `DEMO_MODE=true` (default `3`; non-integers or out-of-range values cause `jobs` to exit with status `1`). |

All required variables are validated at server startup (`src/env.ts`). Missing, weak, duplicate, or live Stripe keys cause the container to exit immediately with status `1`.

## 3. First startup and health verification

```bash
docker compose up -d --build --wait
```

When using an external PostgreSQL or SMTP server, skip starting the bundled `db` and `mailpit` services:

```bash
docker compose build
docker compose run --rm --no-deps setup
docker compose up -d --wait --no-deps app jobs
```

Verify both health endpoints:

- **Liveness** (`GET /api/health`): confirms the Node.js process responds (`200 {"status":"ok"}`) without touching PostgreSQL.
- **Readiness** (`GET /api/ready`): confirms PostgreSQL connectivity, that all Drizzle migrations are applied, and reports dead outbox job count (`200` with `status: "ok"` or `"degraded"` if dead jobs exist; `503` if database or migrations are not ready). No internal SQL, stack traces, or secrets are returned.

Grant the first real admin account using the `setup` image (no default credentials exist). First register that email address at `/sign-up` and click the verification link in the email (`admin:grant` refuses unknown accounts with `NOT_FOUND` and unverified emails with `EMAIL_NOT_VERIFIED`):

```bash
docker compose run --rm setup sh -c "npm run admin:grant -- admin@your-domain.example"
```

With an external PostgreSQL server, add `--no-deps` to avoid starting the bundled `db` service:

```bash
docker compose run --rm --no-deps setup sh -c "npm run admin:grant -- admin@your-domain.example"
```

## 4. Background jobs and demo reset

The `jobs` container runs `scripts/jobs-scheduler.mjs` as the non-root `node` user (`read_only: true`, `mem_limit: 128m`, `no-new-privileges:true`):

- Every `JOBS_INTERVAL_SECONDS`, it calls `POST http://app:3000/api/internal/jobs` with `Authorization: Bearer $JOBS_SECRET` to run scheduled work in order: opening scheduled ballots (`openScheduledLotteries`), drawing due ballots (`drawDueLotteries`, decrypting seeds with `BALLOT_SEED_KEY` or `AUTH_SECRET`), finalising expired ballot claim windows (`finalizeExpiredLotteries`), expiring overdue seat holds (`expirePendingOrders`), expiring resale listings (`expireResaleListings`), expiring pending ticket transfers (`expirePendingTransfers`), cleaning up import previews and rate-limit records, reconciling cancelled race days, advancing waiting lists (`advanceAllWaitlists`), and dispatching outbox jobs (emails, race reminders, refunds, and payment expirations).
- Only when `DEMO_MODE=true`, on startup it queries `GET http://app:3000/api/internal/jobs/demo-reset` to avoid repeating a completed reset for the current UTC day, and once per UTC day at `DEMO_RESET_HOUR_UTC` it calls `POST http://app:3000/api/internal/jobs/demo-reset` with `Authorization: Bearer $JOBS_SECRET` and header `x-rr-scheduler: 1`. Calling this endpoint when `DEMO_MODE=false` always returns `404` even with a valid `JOBS_SECRET`.

Logs are single-line JSON with `time`, `level`, `requestId`, and `event`, scrubbed to avoid emitting emails, names, tokens, cookies, signatures, or sensitive query parameters (`src/lib/logger.ts`).

## 5. Back up and restore PostgreSQL

Back up to a timestamped custom-format dump:

```bash
docker compose exec -T db pg_dump -U royal -d royal -Fc > backup-$(date -u +%Y%m%dT%H%M%SZ).dump
```

Verify the backup archive is readable before deleting old copies:

```bash
docker compose exec -T db pg_restore --list < backup-20270501T000000Z.dump
```

Restore into a clean database (stop `app` and `jobs` first so no writers hold connections):

```bash
docker compose stop app jobs
docker compose exec -T db psql -U royal -d postgres -c "DROP DATABASE IF EXISTS royal WITH (FORCE); CREATE DATABASE royal;"
docker compose exec -T db pg_restore -U royal -d royal --no-owner < backup-20270501T000000Z.dump
docker compose up -d --wait app jobs
```

## 6. Upgrading a release

1. Take a PostgreSQL backup (Section 5).
2. Check out the target release tag or commit.
3. Build the new images and run `setup` (idempotent migrations, `npm run data:import -- --keep-existing` to preserve admin edits and extra DB rows, and `npm run data:project -- 2028`). Note: renaming an imported venue event's `title_en` changes its `(venue, year, title_en)` key, so `--keep-existing` keeps the renamed row and may re-insert the old CSV title as a separate event.

   ```bash
   docker compose build
   docker compose run --rm setup
   ```

   When using an external PostgreSQL server, pass `--no-deps` (`docker compose run --rm --no-deps setup`).

4. Restart `app` and `jobs`:

   ```bash
   docker compose up -d --wait app jobs
   ```

   When using an external PostgreSQL or SMTP server, pass `--no-deps` (`docker compose up -d --wait --no-deps app jobs`).

5. Check `http://127.0.0.1:3000/api/ready` returns `200` and inspect `docker compose logs --tail=50 app jobs`.

## 7. Rolling back a release

If a release introduces a bug:

1. Check out the previous known-good release tag.
2. If the bad release included an incompatible migration, restore the pre-upgrade PostgreSQL backup (Section 5).
3. Rebuild and restart:

   ```bash
   docker compose up -d --build --wait app jobs
   ```

4. Confirm `/api/ready` returns `200` with `migrations: "ok"`.
