import { eq, sql } from 'drizzle-orm';
import { queryRows, type Db } from '@/db/client';
import {
  addOns,
  orders,
  payments,
  raceDayAddOns,
  raceDays,
  raceDayStands,
  seats,
  stands,
  tickets,
  users,
  venues,
} from '@/db/schema';
import { buildStandSeats, holdSeats } from '@/modules/booking';
import { startCheckout, settlePayment, createSimulatorGateway } from '@/modules/payments';

export const RESALE_TEST_SECRET = 'r'.repeat(40);
export const RESALE_TEST_SITE = 'http://localhost:3000';

export interface ResaleTestWorld {
  venueId: number;
  raceDayId: number;
  raceDaySlug: string;
  raceDay2Id: number;
  finishStandId: number;
  finishSeats: number[];
  parkingRaceDayAddOnId: number;
  seller: string;
  buyer: string;
  buyer2: string;
  stranger: string;
  admin: string;
  gateStaff: string;
  demoSeller: string;
  demoBuyer: string;
  demoAdmin: string;
}

async function insertResaleTestUsers(db: Db, now: Date) {
  const ids = {
    seller: 'u-resale-seller',
    buyer: 'u-resale-buyer',
    buyer2: 'u-resale-buyer-2',
    stranger: 'u-resale-stranger',
    admin: 'u-resale-admin',
    gateStaff: 'u-resale-gate',
    demoSeller: 'u-resale-demo-seller',
    demoBuyer: 'u-resale-demo-buyer',
    demoAdmin: 'u-resale-demo-admin',
  };
  await db.insert(users).values([
    { id: ids.seller, name: 'Secret Seller Name', email: 'secret-seller@example.com', emailVerified: true, role: 'customer', locale: 'en', isDemo: false },
    { id: ids.buyer, name: 'Buyer One', email: 'buyer1@example.com', emailVerified: true, role: 'customer', locale: 'en', isDemo: false },
    { id: ids.buyer2, name: 'Buyer Two', email: 'buyer2@example.com', emailVerified: true, role: 'customer', locale: 'en', isDemo: false },
    { id: ids.stranger, name: 'Stranger', email: 'stranger@example.com', emailVerified: true, role: 'customer', locale: 'en', isDemo: false },
    { id: ids.admin, name: 'Real Admin', email: 'admin@example.com', emailVerified: true, role: 'admin', locale: 'en', isDemo: false },
    { id: ids.gateStaff, name: 'Gate Staff', email: 'gate@example.com', emailVerified: true, role: 'gate', locale: 'en', isDemo: false },
    { id: ids.demoSeller, name: 'Demo Seller', email: 'dseller@demo.royal-racing.invalid', emailVerified: true, role: 'customer', locale: 'en', isDemo: true, demoKind: 'customer', demoExpiresAt: new Date(now.getTime() + 86_400_000) },
    { id: ids.demoBuyer, name: 'Demo Buyer', email: 'dbuyer@demo.royal-racing.invalid', emailVerified: true, role: 'customer', locale: 'en', isDemo: true, demoKind: 'customer', demoExpiresAt: new Date(now.getTime() + 86_400_000) },
    { id: ids.demoAdmin, name: 'Demo Admin', email: 'dadmin@demo.royal-racing.invalid', emailVerified: true, role: 'admin', locale: 'en', isDemo: true, demoKind: 'admin', demoExpiresAt: new Date(now.getTime() + 86_400_000) },
  ]);
  return ids;
}

export async function seedResaleWorld(db: Db): Promise<ResaleTestWorld> {
  const [venue] = await db
    .insert(venues)
    .values({
      slug: 'tokyo-resale', nameEn: 'Tokyo Racecourse', nameJa: '東京競馬場', country: 'JP', region: 'Tokyo',
      timezone: 'Asia/Tokyo', lat: 35.6625, lng: 139.485, surface: ['turf', 'dirt'], direction: 'left',
      disciplines: ['gallop'], organiser: 'JRA', status: 'active', circumferenceM: 2083, sourceUrl: 'https://japanracing.jp/tokyo-resale',
    })
    .returning();
  const [finishStand] = await db
    .insert(stands)
    .values({ venueId: venue!.id, code: 'finish', kind: 'reserved', capacity: 18, covered: true, trackView: 'finish' })
    .returning();
  const seatRows = await db
    .insert(seats)
    .values(buildStandSeats({ kind: 'reserved', capacity: 18 }).map((s) => ({ standId: finishStand!.id, ...s })))
    .returning({ id: seats.id, type: seats.type });
  const finishSeats = seatRows.filter((r) => r.type === 'standard').map((r) => r.id);

  const [nowRow] = await queryRows<{ now: Date | string }>(db, sql`SELECT clock_timestamp() AS now`);
  const now = new Date(nowRow!.now);
  const [day1] = await db.insert(raceDays).values({
    slug: 'tokyo-resale-day-1', venueId: venue!.id, onDate: '2027-05-30',
    firstRaceAt: new Date(now.getTime() + 72 * 60 * 60_000), status: 'on_sale', dateStatus: 'confirmed',
  }).returning();
  const [day2] = await db.insert(raceDays).values({
    slug: 'tokyo-resale-day-2', venueId: venue!.id, onDate: '2027-06-06',
    firstRaceAt: new Date(now.getTime() + 144 * 60 * 60_000), status: 'on_sale', dateStatus: 'confirmed',
  }).returning();
  await db.insert(raceDayStands).values([
    { raceDayId: day1!.id, standId: finishStand!.id, venueId: venue!.id, priceMinor: 10_000, currency: 'JPY' },
    { raceDayId: day2!.id, standId: finishStand!.id, venueId: venue!.id, priceMinor: 10_000, currency: 'JPY' },
  ]);
  const [ao] = await db.insert(addOns).values({ kind: 'parking', nameEn: 'Parking', nameJa: '駐車場', nameVi: 'Gửi xe' }).returning();
  const [rdao] = await db.insert(raceDayAddOns).values({ raceDayId: day1!.id, addOnId: ao!.id, priceMinor: 2_000, currency: 'JPY', capacity: 20 }).returning();
  const ids = await insertResaleTestUsers(db, now);
  return {
    venueId: venue!.id, raceDayId: day1!.id, raceDaySlug: day1!.slug, raceDay2Id: day2!.id,
    finishStandId: finishStand!.id, finishSeats, parkingRaceDayAddOnId: rdao!.id, ...ids,
  };
}

export async function buyReservedTicket(
  db: Db,
  input: {
    userId: string;
    raceDayId: number;
    seatIds: number[];
    addOns?: Array<{ raceDayAddOnId: number; quantity: number }>;
  },
): Promise<{ orderId: number; orderCode: string; paymentId: number; ticketCodes: string[]; totalMinor: number }> {
  const held = await holdSeats(db, { userId: input.userId, raceDayId: input.raceDayId, seatIds: input.seatIds, locale: 'en' });
  if (!held.ok) throw new Error(`holdSeats failed: ${JSON.stringify(held.error)}`);
  const gw = createSimulatorGateway({ secret: RESALE_TEST_SECRET, siteUrl: RESALE_TEST_SITE });
  const started = await startCheckout(db, { simulator: gw }, {
    userId: input.userId,
    orderCode: held.value.code,
    gateway: 'simulator',
    locale: 'en',
    returnUrl: `${RESALE_TEST_SITE}/orders/${held.value.code}`,
    addOns: input.addOns,
  });
  if (!started.ok) throw new Error(`startCheckout failed: ${started.error}`);
  const [pay] = await db.select().from(payments).where(eq(payments.orderId, held.value.orderId));
  const [ord] = await db.select().from(orders).where(eq(orders.id, held.value.orderId));
  const outcome = await settlePayment(db, {
    gateway: 'simulator',
    eventId: `evt-buy-${pay!.id}`,
    gatewayRef: pay!.gatewayRef,
    type: 'succeeded',
    chargeRef: `chg-${pay!.id}`,
    amountMinor: ord!.totalMinor,
    currency: ord!.currency,
    paidAt: new Date(),
  });
  if (outcome !== 'PAID' && outcome !== 'PAID_LATE') throw new Error(`settlePayment failed: ${outcome}`);
  const ticketRows = await db.select({ code: tickets.code }).from(tickets).where(eq(tickets.orderId, held.value.orderId)).orderBy(tickets.id);
  return {
    orderId: held.value.orderId,
    orderCode: held.value.code,
    paymentId: pay!.id,
    ticketCodes: ticketRows.map((t) => t.code),
    totalMinor: ord!.totalMinor,
  };
}

export async function startAndSettleOrder(
  db: Db,
  userId: string,
  orderId: number,
  orderCode: string,
  opts: { eventId?: string; amountMinor?: number } = {},
) {
  const gw = createSimulatorGateway({ secret: RESALE_TEST_SECRET, siteUrl: RESALE_TEST_SITE });
  const started = await startCheckout(db, { simulator: gw }, {
    userId,
    orderCode,
    gateway: 'simulator',
    locale: 'en',
    returnUrl: `${RESALE_TEST_SITE}/orders/${orderCode}`,
  });
  if (!started.ok) throw new Error(`startCheckout failed: ${started.error}`);
  const [pay] = await db
    .select()
    .from(payments)
    .where(sql`${payments.orderId} = ${orderId} AND ${payments.status} = 'open'`);
  const [ord] = await db.select().from(orders).where(eq(orders.id, orderId));
  const outcome = await settlePayment(db, {
    gateway: 'simulator',
    eventId: opts.eventId ?? `evt-resale-${pay!.id}`,
    gatewayRef: pay!.gatewayRef,
    type: 'succeeded',
    chargeRef: `chg-${pay!.id}`,
    amountMinor: opts.amountMinor ?? ord!.totalMinor,
    currency: ord!.currency,
    paidAt: new Date(),
  });
  return { outcome, paymentId: pay!.id, gatewayRef: pay!.gatewayRef, totalMinor: ord!.totalMinor };
}
