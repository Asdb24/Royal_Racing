import { beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '@/db/client';
import { createTestDb } from '@/db/testing';
import { buyReservedTicket, RESALE_TEST_SITE, seedResaleWorld, type ResaleTestWorld } from '@/modules/resale/resale-test-fixtures';
import { handleCreateResaleResponse, handleListResaleResponse } from './list-response';
import { handleDetailResaleResponse, handleHoldResaleResponse, handleWithdrawResaleResponse } from './[id]/item-response';
import { handleAccountResaleResponse } from '../account/resale/account-resale-response';

let db: Db;
let fx: ResaleTestWorld;

beforeEach(async () => {
  db = await createTestDb();
  fx = await seedResaleWorld(db);
});

const postJson = (url: string, body: unknown, origin = RESALE_TEST_SITE) =>
  new Request(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin },
    body: JSON.stringify(body),
  });

describe('resale API response handlers', () => {
  it('handles auth, origin checks, status codes, and hides seller PII', async () => {
    const sellerViewer = { id: fx.seller, name: 'Secret Seller Name', email: 'secret-seller@example.com', emailVerified: true, role: 'customer' as const, locale: 'en' as const, isDemo: false };
    const buyerViewer = { id: fx.buyer, name: 'Buyer', email: 'buyer1@example.com', emailVerified: true, role: 'customer' as const, locale: 'en' as const, isDemo: false };
    const bought = await buyReservedTicket(db, { userId: fx.seller, raceDayId: fx.raceDayId, seatIds: [fx.finishSeats[0]!] });

    expect((await handleCreateResaleResponse(postJson(`${RESALE_TEST_SITE}/api/resale`, { ticketCode: bought.ticketCodes[0], askPriceMinor: 8_000 }, 'https://evil.example'), { db, viewer: sellerViewer, siteUrl: RESALE_TEST_SITE })).status).toBe(403);
    expect((await handleCreateResaleResponse(postJson(`${RESALE_TEST_SITE}/api/resale`, { ticketCode: bought.ticketCodes[0], askPriceMinor: 8_000 }), { db, viewer: null, siteUrl: RESALE_TEST_SITE })).status).toBe(401);
    expect((await handleCreateResaleResponse(postJson(`${RESALE_TEST_SITE}/api/resale`, { ticketCode: bought.ticketCodes[0], askPriceMinor: 15_000 }), { db, viewer: sellerViewer, siteUrl: RESALE_TEST_SITE })).status).toBe(422);

    const createdRes = await handleCreateResaleResponse(postJson(`${RESALE_TEST_SITE}/api/resale`, { ticketCode: bought.ticketCodes[0], askPriceMinor: 8_000 }), { db, viewer: sellerViewer, siteUrl: RESALE_TEST_SITE });
    expect(createdRes.status).toBe(201);
    const { listing } = (await createdRes.json()) as { listing: { id: number } };

    const listRes = await handleListResaleResponse(new Request(`${RESALE_TEST_SITE}/api/resale`), { db, viewer: null });
    expect(listRes.status).toBe(200);
    const listText = await listRes.text();
    expect(listText).not.toContain('Secret Seller Name');
    expect(listText).not.toContain('secret-seller@example.com');
    expect(listText).not.toContain(bought.orderCode);
    expect(listText).not.toContain(bought.ticketCodes[0]!);

    const detailRes = await handleDetailResaleResponse(String(listing.id), { db, viewer: buyerViewer });
    expect(detailRes.status).toBe(200);
    expect(await detailRes.text()).not.toContain(fx.seller);

    expect((await handleHoldResaleResponse(postJson(`${RESALE_TEST_SITE}/api/resale/${listing.id}/hold`, { locale: 'en' }), String(listing.id), { db, viewer: sellerViewer, siteUrl: RESALE_TEST_SITE })).status).toBe(409);

    const holdRes1 = await handleHoldResaleResponse(postJson(`${RESALE_TEST_SITE}/api/resale/${listing.id}/hold`, { locale: 'en' }), String(listing.id), { db, viewer: buyerViewer, siteUrl: RESALE_TEST_SITE });
    expect(holdRes1.status).toBe(201);
    const holdRes2 = await handleHoldResaleResponse(postJson(`${RESALE_TEST_SITE}/api/resale/${listing.id}/hold`, { locale: 'en' }), String(listing.id), { db, viewer: buyerViewer, siteUrl: RESALE_TEST_SITE });
    expect(holdRes2.status).toBe(200);

    expect((await handleWithdrawResaleResponse(postJson(`${RESALE_TEST_SITE}/api/resale/${listing.id}/withdraw`, {}), String(listing.id), { db, viewer: buyerViewer, siteUrl: RESALE_TEST_SITE })).status).toBe(403);
    expect((await handleWithdrawResaleResponse(postJson(`${RESALE_TEST_SITE}/api/resale/${listing.id}/withdraw`, {}), String(listing.id), { db, viewer: sellerViewer, siteUrl: RESALE_TEST_SITE })).status).toBe(409);

    expect((await handleAccountResaleResponse({ db, viewer: null })).status).toBe(401);
    const accRes = await handleAccountResaleResponse({ db, viewer: sellerViewer });
    expect(accRes.status).toBe(200);
    expect(((await accRes.json()) as { items: unknown[] }).items).toHaveLength(1);
  });

  it('tells a malformed request apart from a price that is not allowed', async () => {
    const viewer = { id: fx.seller, name: 'Seller', email: 'secret-seller@example.com', emailVerified: true, role: 'customer' as const, locale: 'en' as const, isDemo: false };
    const url = `${RESALE_TEST_SITE}/api/resale`;
    const create = async (request: Request) => {
      const response = await handleCreateResaleResponse(request, { db, viewer, siteUrl: RESALE_TEST_SITE });
      return [response.status, ((await response.json()) as { error: string }).error];
    };
    const brokenJson = new Request(url, { method: 'POST', headers: { origin: RESALE_TEST_SITE }, body: '{' });
    expect(await create(brokenJson)).toEqual([400, 'INVALID_INPUT']);
    expect(await create(postJson(url, { ticketCode: ' ', askPriceMinor: 100 }))).toEqual([400, 'INVALID_INPUT']);
    expect(await create(postJson(url, null))).toEqual([400, 'INVALID_INPUT']);
    expect(await create(postJson(url, { ticketCode: 'T23456789ABC', askPriceMinor: 1.5 }))).toEqual([422, 'INVALID_PRICE']);
  });

  it('refuses filters it cannot understand instead of ignoring them', async () => {
    const list = async (query: string) =>
      (await handleListResaleResponse(new Request(`${RESALE_TEST_SITE}/api/resale?${query}`), { db, viewer: null })).status;
    for (const query of ['raceDayId=abc', 'raceDayId=99999999999', 'standId=-1', 'sort=cheapest', 'limit=2x', 'limit=0']) {
      expect([query, await list(query)]).toEqual([query, 400]);
    }
    expect(await list(`raceDayId=${fx.raceDayId}&standId=${fx.finishStandId}&sort=recent&limit=5`)).toBe(200);
  });
});
