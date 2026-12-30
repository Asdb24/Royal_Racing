import crypto from 'node:crypto';
import path from 'node:path';
import pg from 'pg';
import { signTicket } from '../src/modules/tickets/qr';
import { disposableDatabaseUrl, serverSecret, SHOTS_DIR, SITE_URL } from './support/environment';

export { grantAdminCli, randomAccount, signUpVerifyAndSignIn } from './admin-helpers';

export const OPS_DB_URL = disposableDatabaseUrl();
export const OPS_BASE_URL = SITE_URL;
export const OPS_SCREENSHOT_DIR = path.join(SHOTS_DIR, 'ops');

export function readOpsTicketSecret(): string {
  return serverSecret('TICKET_SECRET');
}

export async function withOpsDb<T>(fn: (client: pg.Client) => Promise<T>): Promise<T> {
  const client = new pg.Client({ connectionString: OPS_DB_URL, connectionTimeoutMillis: 10_000 });
  await client.connect();
  try {
    return await fn(client);
  } finally {
    await client.end();
  }
}

export interface SeededOpsFixture {
  raceDayId: number;
  raceDaySlug: string;
  onDate: string;
  venueNameEn: string;
  otherDayId: number;
  otherDaySlug: string;
  orderId: number;
  orderCode: string;
  currency: 'USD' | 'JPY';
  totalMinor: number;
  validTicketCode: string;
  validQr: string;
  staleQr: string;
  cancelledTicketCode: string;
  wrongDayTicketCode: string;
  wrongDayQr: string;
  failedRefundId: number;
  deadJobId: number;
}

function makeOrderCode(): string {
  const chars = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
  const bytes = crypto.randomBytes(8);
  return `RR${Array.from(bytes, (b) => chars[b % chars.length]).join('')}`;
}

function makeTicketCode(): string {
  const chars = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
  const bytes = crypto.randomBytes(11);
  return `T${Array.from(bytes, (b) => chars[b % chars.length]).join('')}`;
}

const seeded: SeededOpsFixture[] = [];

/** Far enough ahead that the real race days, which other specs buy from, always come first. */
const DAYS_AHEAD = 180;

async function ensureVenueDay(client: pg.Client, country: 'JP' | 'US', tag: string, gateOpen: boolean) {
  const slug = `ops-e2e-${tag}-${crypto.randomBytes(3).toString('hex')}`;
  const isJp = country === 'JP';
  const venueRes = await client.query<{ id: number; name_en: string }>(
    `INSERT INTO venues (slug, name_en, name_ja, country, region, timezone, lat, lng, surface, direction, disciplines, organiser, status, source_url)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'left', ARRAY['gallop']::discipline[], $10, 'active', 'https://example.com/ops')
     RETURNING id, name_en`,
    [
      `${slug}-v`,
      isJp ? `Ops Tokyo ${tag}` : `Ops Kentucky ${tag}`,
      isJp ? `テスト東京${tag}` : null,
      country,
      isJp ? 'Tokyo' : 'Kentucky',
      isJp ? 'Asia/Tokyo' : 'America/Kentucky/Louisville',
      isJp ? 35.66 : 38.2,
      isJp ? 139.48 : -85.77,
      isJp ? ['turf'] : ['dirt'],
      isJp ? 'JRA' : 'US',
    ],
  );
  const venueId = venueRes.rows[0]!.id;
  const standRes = await client.query<{ id: number }>(
    `INSERT INTO stands (venue_id, code, kind, capacity, covered, track_view) VALUES ($1, 'finish', 'reserved', 10, true, 'finish') RETURNING id`,
    [venueId],
  );
  const standId = standRes.rows[0]!.id;
  const seatRes = await client.query<{ id: number }>(
    `INSERT INTO seats (stand_id, block, row, number, type)
     SELECT $1, 1, 'A', g, 'standard' FROM generate_series(1, 4) g ORDER BY g RETURNING id`,
    [standId],
  );
  const dayRes = await client.query<{ id: number; slug: string; on_date: string }>(
    `INSERT INTO race_days (slug, venue_id, on_date, first_race_at, status, date_status, gate_open)
     SELECT $1, id, current_date + $3::int, (current_date + $3::int + time '13:00') AT TIME ZONE timezone, 'on_sale', 'confirmed', $4
     FROM venues WHERE id = $2
     RETURNING id, slug, on_date::text`,
    [slug, venueId, DAYS_AHEAD, gateOpen],
  );
  const raceDayId = dayRes.rows[0]!.id;
  const currency = isJp ? 'JPY' : 'USD';
  const priceMinor = isJp ? 5000 : 8500;
  await client.query(
    `INSERT INTO race_day_stands (race_day_id, stand_id, venue_id, price_minor, currency) VALUES ($1, $2, $3, $4, $5)`,
    [raceDayId, standId, venueId, priceMinor, currency],
  );
  return {
    venueNameEn: venueRes.rows[0]!.name_en,
    raceDayId,
    raceDaySlug: dayRes.rows[0]!.slug,
    onDate: dayRes.rows[0]!.on_date,
    standId,
    seatIds: seatRes.rows.map((r) => r.id),
    currency: currency as 'USD' | 'JPY',
    priceMinor,
  };
}

function buildFixtureInvoiceSnapshot(
  orderCode: string,
  buyerEmail: string,
  dayA: Awaited<ReturnType<typeof ensureVenueDay>>,
  totalMinor: number,
) {
  const taxRateBps = 1000;
  const taxMinor = Math.round((totalMinor * taxRateBps) / (10_000 + taxRateBps));
  const netMinor = totalMinor - taxMinor;
  return {
    orderCode,
    seller: {
      name: { en: 'Royal Racing', ja: 'Royal Racing', vi: 'Royal Racing' },
      address: { en: 'Demo Address', ja: 'デモ住所', vi: 'Địa chỉ minh họa' },
      supportEmail: 'support@royal-racing.example',
    },
    buyer: { name: 'Ops Buyer', email: buyerEmail },
    lines: [{
      kind: 'ticket', raceName: { en: 'Ops Stakes', ja: 'テスト特別', vi: 'Ops Stakes' },
      venueName: { en: dayA.venueNameEn, ja: dayA.venueNameEn, vi: dayA.venueNameEn },
      standName: { en: 'Finish stand', ja: 'ゴール前スタンド', vi: 'Khán đài vạch đích' },
      raceDate: dayA.onDate, seatLabels: ['A1', 'A2'], unitMinor: dayA.priceMinor, quantity: 2, totalMinor,
    }],
    totals: { netMinor, taxMinor, taxRateBps, totalMinor, currency: dayA.currency },
    payment: {
      gateway: 'simulator', methodLabel: { en: 'Simulator', ja: 'シミュレーター', vi: 'Giả lập' },
      cardBrand: null, cardLast4: null, transactionRef: `sim-ops-${orderCode}`, paidAt: new Date().toISOString(), status: 'paid',
    },
    refundPolicy: { fullBeforeHours: 168, partialBeforeHours: 48, partialBps: 5000 },
  };
}

async function insertFixtureInvoice(
  client: pg.Client,
  orderId: number,
  invoiceSnapshot: ReturnType<typeof buildFixtureInvoiceSnapshot>,
  totalMinor: number,
  currency: 'USD' | 'JPY',
): Promise<void> {
  await client.query('BEGIN');
  try {
    await client.query('SELECT pg_advisory_xact_lock(728191527)');
    await client.query(
      `INSERT INTO invoices (number, year, seq, kind, order_id, snapshot, total_minor, currency, issued_at)
       SELECT 'RR-2027-' || lpad(next_seq::text, 6, '0'), 2027, next_seq, 'invoice', $1, $2::jsonb, $3, $4, now()
       FROM (SELECT GREATEST(COALESCE(MAX(seq), 100000), 100000) + 1 AS next_seq FROM invoices WHERE year = 2027) s`,
      [orderId, JSON.stringify(invoiceSnapshot), totalMinor, currency],
    );
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  }
}

async function seedPaidOrderWithInvoice(
  client: pg.Client,
  userId: string,
  buyerEmail: string,
  dayA: Awaited<ReturnType<typeof ensureVenueDay>>,
) {
  const orderCode = makeOrderCode();
  const totalMinor = dayA.priceMinor * 2;
  const ordRes = await client.query<{ id: number }>(
    `INSERT INTO orders (code, user_id, race_day_id, status, currency, total_minor, locale, expires_at)
     VALUES ($1, $2, $3, 'partially_refunded', $4, $5, 'en', now() + interval '10 minutes') RETURNING id`,
    [orderCode, userId, dayA.raceDayId, dayA.currency, totalMinor],
  );
  const orderId = ordRes.rows[0]!.id;
  const oi1 = await client.query<{ id: number }>(
    `INSERT INTO order_items (order_id, race_day_id, seat_id, stand_id, price_minor, currency) VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
    [orderId, dayA.raceDayId, dayA.seatIds[0]!, dayA.standId, dayA.priceMinor, dayA.currency],
  );
  const oi2 = await client.query<{ id: number }>(
    `INSERT INTO order_items (order_id, race_day_id, seat_id, stand_id, price_minor, currency) VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
    [orderId, dayA.raceDayId, dayA.seatIds[1]!, dayA.standId, dayA.priceMinor, dayA.currency],
  );
  await client.query(
    `INSERT INTO seat_claims (race_day_id, seat_id, user_id, order_id, state, expires_at) VALUES ($1, $2, $3, $4, 'sold', NULL)`,
    [dayA.raceDayId, dayA.seatIds[0]!, userId, orderId],
  );
  const payRes = await client.query<{ id: number }>(
    `INSERT INTO payments (order_id, gateway, gateway_ref, amount_minor, currency, status, paid_at)
     VALUES ($1, 'simulator', $2, $3, $4, 'succeeded', now()) RETURNING id`,
    [orderId, `sim-ops-${orderCode}`, totalMinor, dayA.currency],
  );
  const validTicketCode = makeTicketCode();
  const cancelledTicketCode = makeTicketCode();
  await client.query(
    `INSERT INTO tickets (code, order_id, order_item_id, race_day_id, seat_id, holder_id, status, qr_version)
     VALUES ($1, $2, $3, $4, $5, $6, 'valid', 2)`,
    [validTicketCode, orderId, oi1.rows[0]!.id, dayA.raceDayId, dayA.seatIds[0]!, userId],
  );
  await client.query(
    `INSERT INTO tickets (code, order_id, order_item_id, race_day_id, seat_id, holder_id, status, cancelled_at)
     VALUES ($1, $2, $3, $4, $5, $6, 'cancelled', now())`,
    [cancelledTicketCode, orderId, oi2.rows[0]!.id, dayA.raceDayId, dayA.seatIds[1]!, userId],
  );
  const invoiceSnapshot = buildFixtureInvoiceSnapshot(orderCode, buyerEmail, dayA, totalMinor);
  await insertFixtureInvoice(client, orderId, invoiceSnapshot, totalMinor, dayA.currency);
  return { orderId, orderCode, paymentId: payRes.rows[0]!.id, totalMinor, validTicketCode, cancelledTicketCode };
}

async function seedOtherDayTicketAndRecovery(
  client: pg.Client,
  userId: string,
  dayA: Awaited<ReturnType<typeof ensureVenueDay>>,
  dayB: Awaited<ReturnType<typeof ensureVenueDay>>,
  orderId: number,
  orderCode: string,
  paymentId: number,
) {
  const ordBCode = makeOrderCode();
  const ordB = await client.query<{ id: number }>(
    `INSERT INTO orders (code, user_id, race_day_id, status, currency, total_minor, locale, expires_at)
     VALUES ($1, $2, $3, 'paid', $4, $5, 'en', now() + interval '10 minutes') RETURNING id`,
    [ordBCode, userId, dayB.raceDayId, dayB.currency, dayB.priceMinor],
  );
  const oiB = await client.query<{ id: number }>(
    `INSERT INTO order_items (order_id, race_day_id, seat_id, stand_id, price_minor, currency) VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
    [ordB.rows[0]!.id, dayB.raceDayId, dayB.seatIds[0]!, dayB.standId, dayB.priceMinor, dayB.currency],
  );
  const wrongDayTicketCode = makeTicketCode();
  await client.query(
    `INSERT INTO tickets (code, order_id, order_item_id, race_day_id, seat_id, holder_id, status)
     VALUES ($1, $2, $3, $4, $5, $6, 'valid')`,
    [wrongDayTicketCode, ordB.rows[0]!.id, oiB.rows[0]!.id, dayB.raceDayId, dayB.seatIds[0]!, userId],
  );
  const refRes = await client.query<{ id: number }>(
    `INSERT INTO refunds (payment_id, order_id, amount_minor, reason, key, status, attempt, failure_confirmed, last_failed_at)
     VALUES ($1, $2, $3, 'customer', $4, 'failed', 1, true, now()) RETURNING id`,
    [paymentId, orderId, dayA.priceMinor, `e2e-fail-${orderCode}`],
  );
  const jobRes = await client.query<{ id: number }>(
    `INSERT INTO outbox (kind, payload, dedupe_key, attempts, last_error)
     VALUES ('order_paid_mail', $1::jsonb, $2, 8, 'SMTP temporarily down') RETURNING id`,
    [JSON.stringify({ orderId }), `e2e-dead-${orderCode}`],
  );
  return { wrongDayTicketCode, failedRefundId: refRes.rows[0]!.id, deadJobId: jobRes.rows[0]!.id };
}

export async function seedOpsFixtureForEmail(buyerEmail: string, tag: string): Promise<SeededOpsFixture> {
  const secret = readOpsTicketSecret();
  return withOpsDb(async (client) => {
    const userRes = await client.query<{ id: string }>('SELECT id FROM users WHERE email = $1', [buyerEmail]);
    const userId = userRes.rows[0]?.id;
    if (!userId) throw new Error(`Buyer user not found: ${buyerEmail}`);
    const dayA = await ensureVenueDay(client, 'JP', `${tag}a`, true);
    const dayB = await ensureVenueDay(client, 'US', `${tag}b`, false);
    const ord = await seedPaidOrderWithInvoice(client, userId, buyerEmail, dayA);
    const extra = await seedOtherDayTicketAndRecovery(client, userId, dayA, dayB, ord.orderId, ord.orderCode, ord.paymentId);
    const fixture: SeededOpsFixture = {
      raceDayId: dayA.raceDayId,
      raceDaySlug: dayA.raceDaySlug,
      onDate: dayA.onDate,
      venueNameEn: dayA.venueNameEn,
      otherDayId: dayB.raceDayId,
      otherDaySlug: dayB.raceDaySlug,
      orderId: ord.orderId,
      orderCode: ord.orderCode,
      currency: dayA.currency,
      totalMinor: ord.totalMinor,
      validTicketCode: ord.validTicketCode,
      validQr: signTicket({ code: ord.validTicketCode, qrVersion: 2 }, secret),
      staleQr: signTicket({ code: ord.validTicketCode, qrVersion: 1 }, secret),
      cancelledTicketCode: ord.cancelledTicketCode,
      wrongDayTicketCode: extra.wrongDayTicketCode,
      wrongDayQr: signTicket({ code: extra.wrongDayTicketCode, qrVersion: 1 }, secret),
      failedRefundId: extra.failedRefundId,
      deadJobId: extra.deadJobId,
    };
    seeded.push(fixture);
    return fixture;
  });
}

/**
 * Takes the days a test seeded out of every list that other specs read. Invoices can never be
 * deleted, so the orders stay, and the days become finished ones.
 */
export async function retireSeededDays(): Promise<void> {
  const days = seeded.flatMap((fx) => [fx.raceDayId, fx.otherDayId]);
  const jobs = seeded.map((fx) => fx.deadJobId);
  seeded.length = 0;
  if (days.length === 0) return;
  await withOpsDb(async (client) => {
    await client.query(
      `UPDATE race_days SET status = 'finished', gate_open = false WHERE id = ANY($1) AND status <> 'cancelled'`,
      [days],
    );
    await client.query('DELETE FROM outbox WHERE id = ANY($1)', [jobs]);
  });
}
