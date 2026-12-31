import { eq, sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '@/db/client';
import { orders, resaleListings, users } from '@/db/schema';
import { createTestDb } from '@/db/testing';
import { adminCancelRaceDay, adminRefundOrder } from '@/modules/admin';
import { runDemoReset } from '@/modules/demo';
import { enableDemoModeForTest } from '@/modules/demo/demo-test-fixtures';
import { adminCancelResaleListing, createResaleListing, getPublicResaleListing, holdResaleListing, listPublicResaleListings } from './index';

enableDemoModeForTest();
import { buyReservedTicket, seedResaleWorld, startAndSettleOrder, type ResaleTestWorld } from './resale-test-fixtures';

let db: Db;
let fx: ResaleTestWorld;

beforeEach(async () => {
  db = await createTestDb();
  fx = await seedResaleWorld(db);
});

describe('resale demo/real isolation and nightly reset protection', () => {
  it('blocks real/demo crossover on both sides and returns DEMO_READ_ONLY for demo admin', async () => {
    const realBuy = await buyReservedTicket(db, { userId: fx.seller, raceDayId: fx.raceDayId, seatIds: [fx.finishSeats[0]!] });
    const demoBuy = await buyReservedTicket(db, { userId: fx.demoSeller, raceDayId: fx.raceDayId, seatIds: [fx.finishSeats[1]!] });

    expect(await createResaleListing(db, { actorId: fx.demoSeller, ticketCode: realBuy.ticketCodes[0]!, askPriceMinor: 8_000 }))
      .toEqual({ ok: false, error: 'FORBIDDEN' });
    expect(await createResaleListing(db, { actorId: fx.seller, ticketCode: demoBuy.ticketCodes[0]!, askPriceMinor: 8_000 }))
      .toEqual({ ok: false, error: 'FORBIDDEN' });

    const realList = await createResaleListing(db, { actorId: fx.seller, ticketCode: realBuy.ticketCodes[0]!, askPriceMinor: 8_000 });
    const demoList = await createResaleListing(db, { actorId: fx.demoSeller, ticketCode: demoBuy.ticketCodes[0]!, askPriceMinor: 8_000 });
    if (!realList.ok || !demoList.ok) throw new Error('listing failed');

    expect(await holdResaleListing(db, { buyerId: fx.demoBuyer, listingId: realList.value.id, locale: 'en' }))
      .toEqual({ ok: false, error: 'FORBIDDEN' });
    expect(await holdResaleListing(db, { buyerId: fx.buyer, listingId: demoList.value.id, locale: 'en' }))
      .toEqual({ ok: false, error: 'FORBIDDEN' });

    expect((await listPublicResaleListings(db, { viewerIsDemo: false })).items.map((i) => i.id)).toEqual([realList.value.id]);
    expect((await listPublicResaleListings(db, { viewerIsDemo: true })).items.map((i) => i.id)).toEqual([demoList.value.id]);
    expect(await getPublicResaleListing(db, realList.value.id, { viewerIsDemo: true })).toBeNull();
    expect(await getPublicResaleListing(db, demoList.value.id, { viewerIsDemo: false })).toBeNull();

    const demoAdminActor = { id: fx.demoAdmin, name: 'Demo Admin', email: 'dadmin@demo.royal-racing.invalid', emailVerified: true, role: 'admin' as const, locale: 'en' as const, isDemo: true };
    expect(await adminCancelResaleListing(db, demoAdminActor, { listingId: realList.value.id, note: 'nope' }))
      .toEqual({ ok: false, error: 'DEMO_READ_ONLY' });
    expect(await adminRefundOrder(db, demoAdminActor, { orderId: realBuy.orderId, expectedAmountMinor: 10_000, note: 'nope' }))
      .toEqual({ ok: false, error: 'DEMO_READ_ONLY' });
    expect(await adminCancelRaceDay(db, demoAdminActor, { raceDayId: fx.raceDayId, confirmVenueName: 'Tokyo Racecourse', note: 'nope' }))
      .toEqual({ ok: false, error: 'DEMO_READ_ONLY' });

    const nonAdmin = { id: fx.stranger, name: 'S', email: 'stranger@example.com', emailVerified: true, role: 'customer' as const, locale: 'en' as const, isDemo: false };
    expect(await adminCancelResaleListing(db, nonAdmin, { listingId: realList.value.id, note: 'nope' }))
      .toEqual({ ok: false, error: 'FORBIDDEN' });

    // Demo admin can cancel demo listing
    expect((await adminCancelResaleListing(db, demoAdminActor, { listingId: demoList.value.id, note: 'demo clean' })).ok).toBe(true);
  });

  it('protects active demo resale hold (listing, buyer order, seller order, expired seller user) during runDemoReset', async () => {
    const demoBuy = await buyReservedTicket(db, { userId: fx.demoSeller, raceDayId: fx.raceDayId, seatIds: [fx.finishSeats[0]!] });
    const demoIdle = await buyReservedTicket(db, { userId: fx.demoSeller, raceDayId: fx.raceDay2Id, seatIds: [fx.finishSeats[0]!] });
    const activeList = await createResaleListing(db, { actorId: fx.demoSeller, ticketCode: demoBuy.ticketCodes[0]!, askPriceMinor: 8_000 });
    const idleList = await createResaleListing(db, { actorId: fx.demoSeller, ticketCode: demoIdle.ticketCodes[0]!, askPriceMinor: 8_000 });
    if (!activeList.ok || !idleList.ok) throw new Error('demo listing failed');

    const held = await holdResaleListing(db, { buyerId: fx.demoBuyer, listingId: activeList.value.id, locale: 'en' });
    expect(held.ok).toBe(true);
    if (!held.ok) return;

    // Make demoSeller expired so reset would delete them unless protected by the active resale hold
    await db.execute(sql`UPDATE users SET demo_expires_at = clock_timestamp() - interval '1 hour' WHERE id = ${fx.demoSeller}`);

    const reset = await runDemoReset(db, { demoMode: true });
    expect(reset.ok).toBe(true);

    // Active listing, its seller order, buyer pending order, and seller user survive
    expect((await db.select().from(resaleListings).where(eq(resaleListings.id, activeList.value.id)))[0]?.status).toBe('held');
    expect(await db.select().from(orders).where(eq(orders.id, demoBuy.orderId))).toHaveLength(1);
    expect(await db.select().from(orders).where(eq(orders.id, held.value.order.orderId))).toHaveLength(1);
    expect(await db.select().from(users).where(eq(users.id, fx.demoSeller))).toHaveLength(1);

    // Idle demo listing & order are deleted
    expect(await db.select().from(resaleListings).where(eq(resaleListings.id, idleList.value.id))).toHaveLength(0);
    expect(await db.select().from(orders).where(eq(orders.id, demoIdle.orderId))).toHaveLength(0);

    // The surviving demo checkout still settles cleanly afterwards
    const settled = await startAndSettleOrder(db, fx.demoBuyer, held.value.order.orderId, held.value.order.code);
    expect(settled.outcome).toBe('PAID');
  });
});
