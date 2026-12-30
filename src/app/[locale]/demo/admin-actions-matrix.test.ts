import fs from 'node:fs';
import path from 'node:path';
import { eq, sql } from 'drizzle-orm';
import { createTranslator } from 'next-intl';
import { beforeEach, expect, it, vi } from 'vitest';
import { queryRows, type Db } from '@/db/client';
import { orders, outbox, payments, raceDays, raceDayStands, refunds, seats, stands, users, venues } from '@/db/schema';
import { createTestDb } from '@/db/testing';
import {
  adminCancelRaceDay, adminRefundOrder, adminRetryDeadJob, adminRetryFailedRefund,
  changeRaceDayStatus, changeRole, getAdminOrderDetail, getAdminOverview, getAdminRecoveryData, listAdminOrders, listAdminUsers,
  setRaceDayGateOpen, updateSettings, updateStandPrices,
  commitCsvImport, createAdminHorse, createAdminJockey, createAdminVenue, createAdminVenueEvent, previewCsvImport,
  updateAdminHorse, updateAdminJockey, updateAdminVenue, updateAdminVenueEvent,
} from '@/modules/admin';
import type { Viewer } from '@/modules/identity';
import { getInvoiceForViewer } from '@/modules/invoicing';
import { OUTBOX_MAX_ATTEMPTS } from '@/modules/outbox';
import { createSimulatorGateway, settlePayment } from '@/modules/payments';
import { ADMIN_DEMO_POLICY, REDACTED_EMAIL, checkDemoAdminAction } from '@/modules/demo';
import { INITIAL_ADMIN_ACTION_STATE, type AdminActionState } from '@/app/[locale]/admin/_actions/types';
import { INITIAL_IMPORT_ACTION_STATE } from '@/app/[locale]/admin/_actions/import-action-state';
import enAdmin from '../../../../messages/en/admin.json';
import jaAdmin from '../../../../messages/ja/admin.json';
import viAdmin from '../../../../messages/vi/admin.json';

let currentDb: Db;
let currentViewer: Viewer | null = null;
const MESSAGES = { en: enAdmin, ja: jaAdmin, vi: viAdmin } as const;

vi.mock('@/db/client', async () => ({ ...(await vi.importActual<typeof import('@/db/client')>('@/db/client')), db: () => currentDb }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }));
vi.mock('next/headers', () => ({ headers: async () => new Headers() }));
vi.mock('next-intl/server', () => ({
  getTranslations: async ({ locale, namespace }: { locale: 'en' | 'ja' | 'vi'; namespace: string }) => {
    const root = MESSAGES[locale] ?? MESSAGES.en;
    const node = namespace.split('.').reduce<unknown>((acc, key) => (acc as Record<string, unknown>)[key], root);
    return createTranslator({ locale, messages: node as Record<string, never>, onError: (e) => { throw e; } });
  },
}));
vi.mock('@/lib/page-data', () => ({ revalidateContentTags: vi.fn() }));
vi.mock('@/app/[locale]/admin/_actions/viewer', () => ({ readActionViewer: async () => currentViewer }));

const DEMO_ADMIN: Viewer = { id: 'demo-admin', name: 'Demo Admin', email: 'admin-x@demo.invalid', emailVerified: true, role: 'admin', locale: 'en', isDemo: true, demoKind: 'admin' };
const GATEWAYS = { simulator: createSimulatorGateway({ secret: 's'.repeat(32), siteUrl: 'http://127.0.0.1:3100' }) };
const makeForm = (entries: Record<string, string>) => {
  const fd = new FormData();
  for (const [k, v] of Object.entries(entries)) fd.set(k, v);
  return fd;
};
const errorMsg = (state: AdminActionState) => state.errors[0]?.message;

function discoverExportedAdminActions(): string[] {
  const dir = path.resolve(process.cwd(), 'src/app/[locale]/admin/_actions');
  return fs.readdirSync(dir).filter((f) => f.endsWith('.ts') && !f.includes('.test.')).flatMap((file) =>
    [...fs.readFileSync(path.join(dir, file), 'utf8').matchAll(/export\s+async\s+function\s+(\w+Action)\s*\(/g)].map((m) => m[1]!),
  ).sort();
}

async function seedVenueAndDays(db: Db) {
  const [venue] = await db.insert(venues).values({
    slug: 'tokyo', nameEn: 'Tokyo', country: 'JP', region: 'Tokyo', timezone: 'Asia/Tokyo',
    lat: 35.66, lng: 139.48, surface: ['turf'], direction: 'left', disciplines: ['gallop'],
    organiser: 'JRA', status: 'active', sourceUrl: 'https://japanracing.jp/tokyo',
  }).returning();
  const [stand] = await db.insert(stands).values({ venueId: venue!.id, code: 'finish', kind: 'reserved', capacity: 10, covered: true, trackView: 'finish' }).returning();
  const [s1, s2, s3] = await db.insert(seats).values([1, 2, 3].map((n) => ({ standId: stand!.id, block: 1, row: 'A', number: n, type: 'standard' as const }))).returning();
  const base = { venueId: venue!.id, status: 'on_sale' as const, dateStatus: 'confirmed' as const };
  const [dayDemo] = await db.insert(raceDays).values({ ...base, slug: 'tokyo-demo-day', onDate: '2027-05-30', firstRaceAt: new Date(Date.now() + 10 * 86_400_000) }).returning();
  const [dayDemoRetry] = await db.insert(raceDays).values({ ...base, slug: 'tokyo-demo-retry-day', onDate: '2027-06-13', firstRaceAt: new Date(Date.now() + 24 * 86_400_000) }).returning();
  const [dayReal] = await db.insert(raceDays).values({ ...base, slug: 'tokyo-real-day', onDate: '2027-06-06', firstRaceAt: new Date(Date.now() + 17 * 86_400_000) }).returning();
  await db.insert(raceDayStands).values([dayDemo!, dayDemoRetry!, dayReal!].map((d) => ({ raceDayId: d.id, standId: stand!.id, venueId: venue!.id, priceMinor: 10000, currency: 'JPY' as const })));
  return { venue: venue!, stand: stand!, seats: [s1!, s2!, s3!] as const, dayDemo: dayDemo!, dayDemoRetry: dayDemoRetry!, dayReal: dayReal! };
}

async function seedOrderAndPay(db: Db, input: { code: string; userId: string; dayId: number; seatId: number; standId: number; isDemo: boolean; ref: string; ev: string }) {
  const [ord] = await db.insert(orders).values({ code: input.code, userId: input.userId, raceDayId: input.dayId, status: 'pending', currency: 'JPY', totalMinor: 10000, locale: 'en', expiresAt: new Date(Date.now() + 600_000), isDemo: input.isDemo }).returning();
  await db.execute(sql`INSERT INTO order_items (order_id, seat_id, stand_id, price_minor, currency) VALUES (${ord!.id}, ${input.seatId}, ${input.standId}, 10000, 'JPY')`);
  await db.execute(sql`INSERT INTO seat_claims (race_day_id, seat_id, user_id, order_id, state, expires_at) VALUES (${input.dayId}, ${input.seatId}, ${input.userId}, ${ord!.id}, 'held', clock_timestamp() + interval '10 minutes')`);
  const [pay] = await db.insert(payments).values({ orderId: ord!.id, gateway: 'simulator', gatewayRef: input.ref, amountMinor: 10000, currency: 'JPY', status: 'open' }).returning();
  await settlePayment(db, { gateway: 'simulator', eventId: input.ev, gatewayRef: input.ref, type: 'succeeded', amountMinor: 10000, currency: 'JPY', chargeRef: `ch-${input.ref}`, paidAt: new Date() });
  return { ord: ord!, pay: pay! };
}

async function seedMatrixWorld(db: Db) {
  const base = await seedVenueAndDays(db);
  await db.insert(users).values([
    { id: 'demo-admin', name: 'Demo Admin', email: 'admin-x@demo.invalid', emailVerified: true, role: 'admin', isDemo: true, demoKind: 'admin', demoExpiresAt: new Date(Date.now() + 86_400_000) },
    { id: 'demo-cust', name: 'Demo Cust', email: 'v1@demo.invalid', emailVerified: true, role: 'customer', isDemo: true, demoKind: 'customer', demoExpiresAt: new Date(Date.now() + 86_400_000) },
    { id: 'demo-cust-2', name: 'Demo Cust 2', email: 'v2@demo.invalid', emailVerified: true, role: 'customer', isDemo: true, demoKind: 'customer', demoExpiresAt: new Date(Date.now() + 86_400_000) },
    { id: 'real-cust', name: 'Alice Real', email: 'alice.real@secret.example', emailVerified: true, role: 'customer', isDemo: false },
  ]);
  const d1 = await seedOrderAndPay(db, { code: 'RR23456789', userId: 'demo-cust', dayId: base.dayDemo.id, seatId: base.seats[0].id, standId: base.stand.id, isDemo: true, ref: 's-demo', ev: 'e-demo' });
  const d2 = await seedOrderAndPay(db, { code: 'RR3456789A', userId: 'demo-cust-2', dayId: base.dayDemoRetry.id, seatId: base.seats[2].id, standId: base.stand.id, isDemo: true, ref: 's-d2', ev: 'e-d2' });
  const r1 = await seedOrderAndPay(db, { code: 'RR98765432', userId: 'real-cust', dayId: base.dayReal.id, seatId: base.seats[1].id, standId: base.stand.id, isDemo: false, ref: 's-real', ev: 'e-real' });
  const [demoRef] = await db.insert(refunds).values({ paymentId: d2.pay.id, orderId: d2.ord.id, amountMinor: 1000, reason: 'admin', key: 'rf-demo', status: 'failed' }).returning();
  const [realRef] = await db.insert(refunds).values({ paymentId: r1.pay.id, orderId: r1.ord.id, amountMinor: 1000, reason: 'admin', key: 'rf-real', status: 'failed' }).returning();
  const [demoJob] = await db.insert(outbox).values({ kind: 'order_paid_mail', payload: { orderId: d1.ord.id }, dedupeKey: 'dead-demo', attempts: OUTBOX_MAX_ATTEMPTS }).returning();
  const [realJob] = await db.insert(outbox).values({ kind: 'order_paid_mail', payload: { orderId: r1.ord.id }, dedupeKey: 'dead-real', attempts: OUTBOX_MAX_ATTEMPTS }).returning();
  return { ...base, demoOrder: d1.ord, realOrder: r1.ord, demoRef: demoRef!, realRef: realRef!, demoJob: demoJob!, realJob: realJob! };
}

beforeEach(async () => {
  vi.stubEnv('DATABASE_URL', 'postgres://royal:royal@localhost:5433/royal');
  vi.stubEnv('SITE_URL', 'http://localhost:3220');
  vi.stubEnv('AUTH_SECRET', 'demo-route-auth-secret-0123456789abcd');
  vi.stubEnv('TICKET_SECRET', 'demo-route-ticket-secret-0123456789ab');
  vi.stubEnv('PAYMENT_SIMULATOR_SECRET', 'demo-route-sim-secret-0123456789abcde');
  vi.stubEnv('JOBS_SECRET', 'demo-route-jobs-secret-0123456789abcd');
  vi.stubEnv('SMTP_URL', 'smtp://127.0.0.1:1025');
  vi.stubEnv('MAIL_FROM', 'Royal Racing <noreply@royal-racing.example>');
  vi.stubEnv('DEMO_MODE', 'true');
  currentDb = await createTestDb();
  currentViewer = DEMO_ADMIN;
});

it('covers every exported admin server action and denies unlisted actions by default', () => {
  const exported = discoverExportedAdminActions();
  expect(exported).toHaveLength(19);
  for (const action of exported) {
    expect(Object.prototype.hasOwnProperty.call(ADMIN_DEMO_POLICY, action), `missing policy for ${action}`).toBe(true);
  }
  expect(checkDemoAdminAction(DEMO_ADMIN, 'someBrandNewUnlistedAction')).toBe('FORBIDDEN');
  expect(checkDemoAdminAction(DEMO_ADMIN, 'toString')).toBe('FORBIDDEN');
});

it('masks real user emails, sets demoProtected on order detail, and blocks real invoice PDF export', async () => {
  const world = await seedMatrixWorld(currentDb);
  const userList = await listAdminUsers(currentDb, DEMO_ADMIN);
  expect(userList.ok && userList.value.items.find((u) => u.id === 'real-cust')?.email).toBe(REDACTED_EMAIL);
  expect(await listAdminUsers(currentDb, DEMO_ADMIN, { q: 'alice.real@secret.example' })).toMatchObject({ ok: true, value: { total: 0 } });
  expect(await listAdminOrders(currentDb, DEMO_ADMIN, { q: 'alice.real@secret.example' })).toMatchObject({ ok: true, value: { total: 0 } });

  const realDetail = await getAdminOrderDetail(currentDb, DEMO_ADMIN, world.realOrder.code);
  const demoDetail = await getAdminOrderDetail(currentDb, DEMO_ADMIN, world.demoOrder.code);
  expect(realDetail.ok && realDetail.value?.buyer.email).toBe(REDACTED_EMAIL);
  expect(realDetail.ok && realDetail.value?.refundPreview.canRefund).toBe(false);
  expect(realDetail.ok && realDetail.value?.demoProtected).toBe(true);
  expect(demoDetail.ok && demoDetail.value?.demoProtected).toBe(false);

  const [realInv] = await queryRows<{ number: string }>(currentDb, sql`SELECT number FROM invoices WHERE order_id = ${world.realOrder.id} LIMIT 1`);
  const [demoInv] = await queryRows<{ number: string }>(currentDb, sql`SELECT number FROM invoices WHERE order_id = ${world.demoOrder.id} LIMIT 1`);
  expect(await getInvoiceForViewer(currentDb, { number: realInv!.number, viewer: { id: DEMO_ADMIN.id, role: 'admin', isDemo: true } })).toBeNull();
  expect(await getInvoiceForViewer(currentDb, { number: demoInv!.number, viewer: { id: DEMO_ADMIN.id, role: 'admin', isDemo: true } })).not.toBeNull();

  const rec = await getAdminRecoveryData(currentDb, DEMO_ADMIN);
  expect(rec.ok).toBe(true);
  if (!rec.ok) return;
  expect(rec.value.failedRefunds.map((r) => r.id)).toEqual([world.demoRef.id]);
  expect(rec.value.deadJobs.map((j) => j.id)).toEqual([world.demoJob.id]);

  // The overview must not count what the recovery page hides.
  const overview = await getAdminOverview(currentDb, DEMO_ADMIN);
  expect(overview.ok && [overview.value.failedRefundCount, overview.value.deadJobCount]).toEqual([1, 1]);
});

it('enforces demo admin rules on sensitive actions and blocks admin role confirm before warning (F16)', async () => {
  const world = await seedMatrixWorld(currentDb);
  const { changeUserRoleAction } = await import('@/app/[locale]/admin/_actions/users-actions');
  const { refundOrderAction } = await import('@/app/[locale]/admin/_actions/refund-order-action');
  const { cancelRaceDayAction } = await import('@/app/[locale]/admin/_actions/cancel-race-day-action');
  const { retryFailedRefundAction, retryDeadJobAction } = await import('@/app/[locale]/admin/_actions/recovery-actions');
  const init = INITIAL_ADMIN_ACTION_STATE;
  const demoMsg = (enAdmin.admin.shared as Record<string, string>).demoReadOnly;

  const roleUnconfirmed = await changeUserRoleAction(init, makeForm({ locale: 'en', userId: 'real-cust', role: 'admin', expectedRole: 'customer' }));
  expect(roleUnconfirmed.status).toBe('error');
  expect(errorMsg(roleUnconfirmed)).toBe(demoMsg);
  expect((await changeRole(currentDb, DEMO_ADMIN, { userId: 'demo-cust', role: 'admin' })).ok).toBe(false);

  const realRefund = await refundOrderAction(init, makeForm({ locale: 'en', orderId: String(world.realOrder.id), orderCode: world.realOrder.code, expectedAmountMinor: '10000', currency: 'JPY', note: 'nope' }));
  expect(realRefund.status).toBe('error');
  expect((await adminRefundOrder(currentDb, DEMO_ADMIN, { orderId: world.realOrder.id, expectedAmountMinor: 10000, note: 'nope' })).ok).toBe(false);
  expect((await refundOrderAction(init, makeForm({ locale: 'en', orderId: String(world.demoOrder.id), orderCode: world.demoOrder.code, expectedAmountMinor: '10000', currency: 'JPY', note: 'demo refund' }))).status).toBe('success');

  const realCancel = await cancelRaceDayAction(init, makeForm({ locale: 'en', raceDayId: String(world.dayReal.id), slug: world.dayReal.slug, confirmVenueName: 'Tokyo', note: 'nope' }));
  expect(realCancel.status).toBe('error');
  expect((await adminCancelRaceDay(currentDb, DEMO_ADMIN, { raceDayId: world.dayReal.id, confirmVenueName: 'Tokyo', note: 'nope' })).ok).toBe(false);
  expect((await cancelRaceDayAction(init, makeForm({ locale: 'en', raceDayId: String(world.dayDemo.id), slug: world.dayDemo.slug, confirmVenueName: 'Tokyo', note: 'demo cancel' }))).status).toBe('success');

  expect((await adminRetryFailedRefund(currentDb, DEMO_ADMIN, world.realRef.id, GATEWAYS)).ok).toBe(false);
  expect((await retryFailedRefundAction(init, makeForm({ locale: 'en', refundId: String(world.realRef.id) }))).status).toBe('error');
  expect((await retryFailedRefundAction(init, makeForm({ locale: 'en', refundId: String(world.demoRef.id) }))).status).toBe('success');
  expect((await adminRetryDeadJob(currentDb, DEMO_ADMIN, world.realJob.id, GATEWAYS)).ok).toBe(false);
  expect((await retryDeadJobAction(init, makeForm({ locale: 'en', jobId: String(world.realJob.id) }))).status).toBe('error');
  expect((await retryDeadJobAction(init, makeForm({ locale: 'en', jobId: String(world.demoJob.id) }))).status).toBe('success');
});

it('keeps all 10 catalog and CSV import actions read-only and blocks preview before file validation (F18, F19)', async () => {
  await seedMatrixWorld(currentDb);
  const catalog = await import('@/app/[locale]/admin/_actions/content-catalog-actions');
  const venueActions = await import('@/app/[locale]/admin/_actions/content-venue-actions');
  const importActions = await import('@/app/[locale]/admin/_actions/import-actions');
  const none = {} as never;
  const demoMsg = (enAdmin.admin.shared as Record<string, string>).demoReadOnly;

  for (const res of [
    await createAdminHorse(currentDb, DEMO_ADMIN, none),
    await updateAdminHorse(currentDb, DEMO_ADMIN, none),
    await createAdminJockey(currentDb, DEMO_ADMIN, none),
    await updateAdminJockey(currentDb, DEMO_ADMIN, none),
    await createAdminVenue(currentDb, DEMO_ADMIN, none),
    await updateAdminVenue(currentDb, DEMO_ADMIN, none),
    await createAdminVenueEvent(currentDb, DEMO_ADMIN, none),
    await updateAdminVenueEvent(currentDb, DEMO_ADMIN, none),
    await previewCsvImport(currentDb, DEMO_ADMIN, none),
    await commitCsvImport(currentDb, DEMO_ADMIN, none),
  ]) {
    expect(res.ok).toBe(false);
  }

  const init = INITIAL_ADMIN_ACTION_STATE;
  for (const action of [
    catalog.createHorseAction, catalog.updateHorseAction,
    catalog.createJockeyAction, catalog.updateJockeyAction,
    venueActions.createVenueAction, venueActions.updateVenueAction,
    venueActions.createVenueEventAction, venueActions.updateVenueEventAction,
  ]) {
    const res = await action(init, makeForm({ locale: 'en', id: '1', eventId: '1', version: '1', venueSlug: 'tokyo' }));
    expect(res.status).toBe('error');
    expect(errorMsg(res)).not.toBe(enAdmin.admin.shared.unauthorized);
  }

  const previewNoFile = await importActions.previewImportAction(INITIAL_IMPORT_ACTION_STATE, makeForm({ locale: 'en', datasetType: 'venues' }));
  expect(previewNoFile.phase).toBe('error');
  expect(previewNoFile.message).toBe(demoMsg);
  expect(previewNoFile.fieldErrors?.['import-file']).toBeUndefined();

  const commitRes = await importActions.commitImportAction(INITIAL_IMPORT_ACTION_STATE, makeForm({ locale: 'en', previewToken: 'tok', contentHash: 'hash' }));
  expect(commitRes.phase).toBe('error');
  expect(commitRes.message).not.toBe(enAdmin.admin.shared.unauthorized);
});

it('allows demo admin status, prices, gate toggle, and settings actions', async () => {
  const world = await seedMatrixWorld(currentDb);
  const { changeRaceDayStatusAction } = await import('@/app/[locale]/admin/_actions/race-day-status-action');
  const { updateStandPricesAction } = await import('@/app/[locale]/admin/_actions/stand-prices-action');
  const { toggleRaceDayGateAction } = await import('@/app/[locale]/admin/_actions/race-day-gate-action');
  const { saveSettingsAction } = await import('@/app/[locale]/admin/_actions/settings-actions');
  const init = INITIAL_ADMIN_ACTION_STATE;

  expect((await changeRaceDayStatus(currentDb, DEMO_ADMIN, { raceDayId: world.dayReal.id, from: 'on_sale', to: 'closed' })).ok).toBe(true);
  expect((await changeRaceDayStatusAction(init, makeForm({ locale: 'en', raceDayId: String(world.dayReal.id), slug: world.dayReal.slug, from: 'closed', to: 'on_sale' }))).status).toBe('success');
  const [dayVer] = await currentDb.select({ version: raceDays.version }).from(raceDays).where(eq(raceDays.id, world.dayReal.id));
  expect((await updateStandPrices(currentDb, DEMO_ADMIN, { raceDayId: world.dayReal.id, expectedVersion: dayVer!.version, prices: [{ standId: world.stand.id, priceMinor: 15000 }] })).ok).toBe(true);
  expect((await updateStandPricesAction(init, makeForm({ locale: 'en', raceDayId: String(world.dayReal.id), slug: world.dayReal.slug, version: String(dayVer!.version + 1), standIds: String(world.stand.id), [`price_${world.stand.id}`]: '16000' }))).status).toBe('success');
  expect((await setRaceDayGateOpen(currentDb, DEMO_ADMIN, { raceDayId: world.dayReal.id, gateOpen: true })).ok).toBe(true);
  expect((await toggleRaceDayGateAction(init, makeForm({ locale: 'en', raceDayId: String(world.dayReal.id), slug: world.dayReal.slug, gateOpen: 'false' }))).status).toBe('success');
  expect((await updateSettings(currentDb, DEMO_ADMIN, { expectedVersion: 1, values: { holdMinutes: 12, holdExtensions: 2, ticketsPerDay: 6, salesCloseMinutes: 60, refundFullHours: 168, refundPartialHours: 48, refundPartialBps: 5000 } })).ok).toBe(true);
  expect((await saveSettingsAction(init, makeForm({ locale: 'en', version: '2', holdMinutes: '15', holdExtensions: '2', ticketsPerDay: '6', salesCloseMinutes: '60', refundFullHours: '168', refundPartialHours: '48', refundPartialPercent: '50' }))).status).toBe('success');
});
