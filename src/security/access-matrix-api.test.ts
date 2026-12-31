import { readdirSync, readFileSync } from 'node:fs';
import { join, sep } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { handleAccountResaleResponse } from '@/app/api/account/resale/account-resale-response';
import { GET as importTemplateGet } from '@/app/api/admin/import/template/route';
import { GET as ballotProofGet } from '@/app/api/ballots/[id]/proof/route';
import { POST as gateCheckInPost } from '@/app/api/gate/check-in/route';
import { GET as healthGet } from '@/app/api/health/route';
import {
  handleDemoResetRequest,
  handleDemoResetStatusRequest,
} from '@/app/api/internal/jobs/demo-reset-response';
import { handleJobsRequest } from '@/app/api/internal/jobs/jobs-response';
import { POST as revalidatePost } from '@/app/api/internal/revalidate/route';
import { handleInvoicePdfRequest } from '@/app/api/invoices/[number]/invoice-pdf-response';
import { handleDetailResaleResponse, handleHoldResaleResponse, handleWithdrawResaleResponse } from '@/app/api/resale/[id]/item-response';
import { handleCreateResaleResponse, handleListResaleResponse } from '@/app/api/resale/list-response';
import { handleTicketCalendarRequest } from '@/app/api/tickets/[code]/calendar/calendar-response';
import { handleReturnTicketRequest } from '@/app/api/tickets/[code]/return/return-response';
import { handleCreateTransferRequest } from '@/app/api/tickets/[code]/transfer/transfer-response';
import { handleAcceptTransferRequest } from '@/app/api/tickets/transfer/[token]/accept/accept-response';
import { handleDeclineTransferRequest } from '@/app/api/tickets/transfer/[token]/decline/decline-response';
import { handleRecallTransferRequest } from '@/app/api/tickets/transfers/[id]/recall/recall-response';
import { handleWebhookRequest } from '@/app/api/webhooks/shared';
import type { Db } from '@/db/client';
import { createHash } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { ticketTransfers, users } from '@/db/schema';
import { createTestDb } from '@/db/testing';
import type { Viewer } from '@/modules/identity';
import { issueInvoice } from '@/modules/invoicing';
import { createSimulatorGateway } from '@/modules/payments';
import { createResaleListing } from '@/modules/resale';
import { buyReservedTicket, seedResaleWorld } from '@/modules/resale/resale-test-fixtures';
import { createTransfer } from '@/modules/tickets';

const SITE = 'http://localhost:3000';
const SECRET = 'x'.repeat(40);
const ORIG_DEMO = process.env.DEMO_MODE;
const ORIG_REVAL = process.env.REVALIDATE_SECRET;
const ORIG_SITE = process.env.SITE_URL;

const dbState: { current: Db | null } = { current: null };
const viewerState: { current: Viewer | null } = { current: null };

vi.mock('next/headers', () => ({ headers: async () => new Headers() }));
vi.mock('@/db/client', async (orig) => {
  const actual = await orig<typeof import('@/db/client')>();
  return { ...actual, db: () => dbState.current! };
});
vi.mock('@/modules/identity', async (orig) => {
  const actual = await orig<typeof import('@/modules/identity')>();
  return { ...actual, getViewer: async () => viewerState.current };
});

type ApiEntry = { methods: readonly string[]; policy: string };

const API_MATRIX: Record<string, ApiEntry> = {
  '[[...rest]]/route.ts': { methods: ['DELETE', 'GET', 'OPTIONS', 'PATCH', 'POST', 'PUT'], policy: 'catchall' },
  'account/resale/route.ts': { methods: ['GET'], policy: 'user' },
  'admin/import/template/route.ts': { methods: ['GET'], policy: 'admin' },
  'alerts/unsubscribe/route.ts': { methods: ['POST'], policy: 'token' },
  'auth/[...all]/route.ts': { methods: ['GET', 'POST'], policy: 'auth' },
  'ballots/[id]/proof/route.ts': { methods: ['GET'], policy: 'public' },
  'gate/check-in/route.ts': { methods: ['POST'], policy: 'gate' },
  'health/route.ts': { methods: ['GET'], policy: 'public' },
  'internal/jobs/demo-reset/route.ts': { methods: ['GET', 'POST'], policy: 'bearer_job' },
  'internal/jobs/route.ts': { methods: ['POST'], policy: 'bearer_job' },
  'internal/revalidate/route.ts': { methods: ['POST'], policy: 'secret_revalidate' },
  'invoices/[number]/route.ts': { methods: ['GET'], policy: 'owner_or_admin' },
  'packages/[slug]/availability/route.ts': { methods: ['GET'], policy: 'public_demo_scoped' },
  'race-days/[slug]/availability/route.ts': { methods: ['GET'], policy: 'public_scoped' },
  'ready/route.ts': { methods: ['GET'], policy: 'public' },
  'resale/[id]/hold/route.ts': { methods: ['POST'], policy: 'user_realm' },
  'resale/[id]/route.ts': { methods: ['GET'], policy: 'public_demo_scoped' },
  'resale/[id]/withdraw/route.ts': { methods: ['POST'], policy: 'owner_realm' },
  'resale/route.ts': { methods: ['GET', 'POST'], policy: 'public_or_owner' },
  'tickets/[code]/calendar/route.ts': { methods: ['GET'], policy: 'holder_or_admin' },
  'tickets/[code]/return/route.ts': { methods: ['POST'], policy: 'holder_realm' },
  'tickets/[code]/transfer/route.ts': { methods: ['POST'], policy: 'owner_realm' },
  'tickets/transfer/[token]/accept/route.ts': { methods: ['POST'], policy: 'token_recipient' },
  'tickets/transfer/[token]/decline/route.ts': { methods: ['POST'], policy: 'token_recipient' },
  'tickets/transfers/[id]/recall/route.ts': { methods: ['POST'], policy: 'owner_realm' },
  'webhooks/simulator/route.ts': { methods: ['POST'], policy: 'webhook_sig' },
  'webhooks/stripe/route.ts': { methods: ['POST'], policy: 'webhook_sig' },
};

function discoverApiRoutes(): Record<string, string[]> {
  const root = join(process.cwd(), 'src', 'app', 'api');
  const files = readdirSync(root, { recursive: true, encoding: 'utf8' })
    .filter((f) => f.endsWith(`${sep}route.ts`) || f === 'route.ts')
    .sort();
  const out: Record<string, string[]> = {};
  for (const rel of files) {
    const src = readFileSync(join(root, rel), 'utf8');
    const methods = new Set<string>();
    for (const m of src.matchAll(/export\s+(?:async\s+)?(?:function|const)\s+(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\b/g)) {
      methods.add(m[1]!);
    }
    for (const block of src.matchAll(/export\s*\{([^}]+)\}/g)) {
      for (const m of block[1]!.matchAll(/\bas\s+(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\b/g)) {
        methods.add(m[1]!);
      }
    }
    out[rel.split(sep).join('/')] = [...methods].sort();
  }
  return out;
}

function mkViewer(id: string, role: Viewer['role'], opts: Partial<Viewer> = {}): Viewer {
  return { id, name: id, email: `${id}@example.test`, emailVerified: true, role, locale: 'en', isDemo: false, ...opts };
}

function postJson(url: string, body: unknown, origin = SITE): Request {
  return new Request(url, {
    method: 'POST',
    headers: { origin, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  process.env.DEMO_MODE = 'true';
  process.env.REVALIDATE_SECRET = SECRET;
  process.env.SITE_URL = SITE;
  viewerState.current = null;
});

afterEach(() => {
  if (ORIG_DEMO === undefined) delete process.env.DEMO_MODE;
  else process.env.DEMO_MODE = ORIG_DEMO;
  if (ORIG_REVAL === undefined) delete process.env.REVALIDATE_SECRET;
  else process.env.REVALIDATE_SECRET = ORIG_REVAL;
  if (ORIG_SITE === undefined) delete process.env.SITE_URL;
  else process.env.SITE_URL = ORIG_SITE;
});

describe('API route inventory manifest', () => {
  it('declares all 27 API route files and every exported HTTP handler', () => {
    const discovered = discoverApiRoutes();
    const expected = Object.fromEntries(
      Object.entries(API_MATRIX).map(([k, v]) => [k, [...v.methods].sort()]),
    );
    expect(discovered).toEqual(expected);
  });

  it('health endpoint responds 200 and invalid ballot proof id returns 400', async () => {
    expect((await healthGet()).status).toBe(200);
    const bad = await ballotProofGet(new Request(`${SITE}/api/ballots/abc/proof`), { params: Promise.resolve({ id: 'abc' }) });
    expect(bad.status).toBe(400);
  });
});

describe('API admin, internal, webhook, and gate authz', () => {
  it('enforces admin-only access on GET /api/admin/import/template', async () => {
    const db = await createTestDb();
    dbState.current = db;
    const world = await seedResaleWorld(db);
    await db.insert(users).values({ id: 'u-unver', name: 'U', email: 'unver@x.test', emailVerified: false, role: 'admin', isDemo: false });
    const denied: Array<Viewer | null> = [
      null,
      mkViewer(world.seller, 'customer'),
      mkViewer(world.gateStaff, 'gate'),
      mkViewer('u-unver', 'admin', { emailVerified: false }),
      mkViewer('u-deleted', 'admin'),
    ];
    for (const v of denied) {
      viewerState.current = v;
      const res = await importTemplateGet(new Request(`${SITE}/api/admin/import/template?type=venues`));
      expect(res.status).toBe(404);
    }
    viewerState.current = mkViewer(world.admin, 'admin');
    expect((await importTemplateGet(new Request(`${SITE}/api/admin/import/template?type=venues`))).status).toBe(200);
    viewerState.current = mkViewer(world.demoAdmin, 'admin', { isDemo: true });
    expect((await importTemplateGet(new Request(`${SITE}/api/admin/import/template?type=venues`))).status).toBe(200);
    process.env.DEMO_MODE = 'false';
    expect((await importTemplateGet(new Request(`${SITE}/api/admin/import/template?type=venues`))).status).toBe(404);
  });

  it('enforces secrets and DEMO_MODE on internal jobs, demo-reset, revalidate, and webhooks', async () => {
    const db = await createTestDb();
    const dummyJobs = { handlers: {}, ballotJobs: { openScheduledLotteries: async () => 0, drawDueLotteries: async () => 0, finalizeExpiredLotteries: async () => 0 } } as Parameters<typeof handleJobsRequest>[1]['jobsDeps'];
    expect((await handleJobsRequest(new Request(`${SITE}/api/internal/jobs`, { method: 'POST' }), { db, secret: SECRET, jobsDeps: dummyJobs })).status).toBe(401);
    expect((await handleDemoResetStatusRequest(new Request(`${SITE}/api/internal/jobs/demo-reset`, { headers: { authorization: `Bearer ${SECRET}` } }), { db, secret: SECRET, demoMode: false })).status).toBe(404);
    expect((await handleDemoResetRequest(new Request(`${SITE}/api/internal/jobs/demo-reset`, { method: 'POST', headers: { authorization: `Bearer ${SECRET}` } }), { db, secret: SECRET, demoMode: false })).status).toBe(404);
    expect((await handleDemoResetStatusRequest(new Request(`${SITE}/api/internal/jobs/demo-reset`), { db, secret: SECRET, demoMode: true })).status).toBe(401);
    expect((await revalidatePost(new Request(`${SITE}/api/internal/revalidate`, { method: 'POST' }))).status).toBe(403);
    const gw = createSimulatorGateway({ secret: SECRET, siteUrl: SITE });
    expect((await handleWebhookRequest(postJson(`${SITE}/api/webhooks/simulator`, { id: 'e1' }), { db, gateway: gw })).status).toBe(400);
  });

  it('enforces origin, content-type, and role on POST /api/gate/check-in', async () => {
    const db = await createTestDb();
    dbState.current = db;
    const world = await seedResaleWorld(db);
    const xOrigin = await gateCheckInPost(new Request(`${SITE}/api/gate/check-in`, {
      method: 'POST',
      headers: { origin: 'https://evil.example', 'content-type': 'application/x-www-form-urlencoded' },
      body: 'code=T1&raceDayId=1&gate=Main',
    }));
    expect(xOrigin.status).toBe(403);

    viewerState.current = mkViewer(world.seller, 'customer');
    const custRes = await gateCheckInPost(new Request(`${SITE}/api/gate/check-in`, {
      method: 'POST',
      headers: { origin: SITE, 'content-type': 'application/x-www-form-urlencoded' },
      body: `code=T22222222222&raceDayId=${world.raceDayId}&gate=Main`,
    }));
    const body = (await custRes.json()) as { status: string; authError: string };
    expect(body.status).toBe('error');
    expect(body.authError).toBe('FORBIDDEN');
  });
});

it('blocks non-owner and demo admin on invoice PDF and ticket calendar', async () => {
  const db = await createTestDb();
  const world = await seedResaleWorld(db);
  const purchase = await buyReservedTicket(db, { userId: world.seller, raceDayId: world.raceDayId, seatIds: [world.finishSeats[0]!] });
  const inv = await db.transaction((tx) => issueInvoice(tx as unknown as Db, purchase.orderId));
  const ticketCode = purchase.ticketCodes[0]!;
  const reqInv = new Request(`${SITE}/api/invoices/${inv.number}`);
  const reqCal = new Request(`${SITE}/api/tickets/${ticketCode}/calendar`);

  expect((await handleInvoicePdfRequest(reqInv, { number: inv.number }, { db, viewer: null, verifyBaseUrl: SITE, verifySecret: SECRET })).status).toBe(401);
  expect((await handleInvoicePdfRequest(reqInv, { number: inv.number }, { db, viewer: mkViewer(world.stranger, 'customer'), verifyBaseUrl: SITE, verifySecret: SECRET })).status).toBe(404);
  expect((await handleInvoicePdfRequest(reqInv, { number: inv.number }, { db, viewer: mkViewer(world.demoAdmin, 'admin', { isDemo: true }), verifyBaseUrl: SITE, verifySecret: SECRET })).status).toBe(404);
  expect((await handleInvoicePdfRequest(reqInv, { number: inv.number }, { db, viewer: mkViewer(world.gateStaff, 'gate'), verifyBaseUrl: SITE, verifySecret: SECRET })).status).toBe(404);

  expect((await handleTicketCalendarRequest(reqCal, { code: ticketCode }, { db, viewer: null })).status).toBe(401);
  expect((await handleTicketCalendarRequest(reqCal, { code: ticketCode }, { db, viewer: mkViewer(world.stranger, 'customer') })).status).toBe(404);
  expect((await handleTicketCalendarRequest(reqCal, { code: ticketCode }, { db, viewer: mkViewer(world.demoAdmin, 'admin', { isDemo: true }) })).status).toBe(404);
  expect((await handleTicketCalendarRequest(reqCal, { code: ticketCode }, { db, viewer: mkViewer(world.seller, 'customer') })).status).toBe(200);
});

it('isolates resale API across guest, non-owner, and demo realm', async () => {
  const db = await createTestDb();
  const world = await seedResaleWorld(db);
  const p = await buyReservedTicket(db, { userId: world.seller, raceDayId: world.raceDayId, seatIds: [world.finishSeats[0]!] });
  const listing = await createResaleListing(db, { actorId: world.seller, ticketCode: p.ticketCodes[0]!, askPriceMinor: 9_000 });
  if (!listing.ok) throw new Error(listing.error);
  const id = String(listing.value.id);

  expect((await handleAccountResaleResponse({ db, viewer: null })).status).toBe(401);
  const strangerRes = await handleAccountResaleResponse({ db, viewer: mkViewer(world.stranger, 'customer') });
  expect(((await strangerRes.json()) as { items: unknown[] }).items).toHaveLength(0);
  expect((await handleListResaleResponse(new Request(`${SITE}/api/resale`), { db, viewer: mkViewer(world.demoBuyer, 'customer', { isDemo: true }) })).status).toBe(200);
  expect((await handleDetailResaleResponse(id, { db, viewer: mkViewer(world.demoBuyer, 'customer', { isDemo: true }) })).status).toBe(404);
  expect((await handleCreateResaleResponse(postJson(`${SITE}/api/resale`, { ticketCode: p.ticketCodes[0], askPriceMinor: 8_000 }), { db, viewer: mkViewer(world.stranger, 'customer'), siteUrl: SITE })).status).toBe(403);
  expect((await handleHoldResaleResponse(postJson(`${SITE}/api/resale/${id}/hold`, { locale: 'en' }), id, { db, viewer: mkViewer(world.demoBuyer, 'customer', { isDemo: true }), siteUrl: SITE })).status).toBe(403);
  expect((await handleWithdrawResaleResponse(postJson(`${SITE}/api/resale/${id}/withdraw`, {}), id, { db, viewer: mkViewer(world.stranger, 'customer'), siteUrl: SITE })).status).toBe(403);
});

it('isolates transfer API across guest, stranger, wrong recipient, and demo realm', async () => {
  const db = await createTestDb();
  const world = await seedResaleWorld(db);
  const p = await buyReservedTicket(db, { userId: world.seller, raceDayId: world.raceDayId, seatIds: [world.finishSeats[0]!] });
  const tr = await createTransfer(db, { actorId: world.seller, ticketCode: p.ticketCodes[0]!, toEmail: 'buyer1@example.com', ticketSecret: SECRET });
  if (!tr.ok) throw new Error(tr.error);
  const tid = String(tr.value.transferId);
  const knownToken = 't'.repeat(43);
  const tokenHash = createHash('sha256').update(knownToken).digest('hex');
  await db.update(ticketTransfers).set({ tokenHash }).where(eq(ticketTransfers.id, tr.value.transferId));

  expect((await handleCreateTransferRequest(postJson(`${SITE}/api/tickets/${p.ticketCodes[0]}/transfer`, { toEmail: 'x@example.com' }), { code: p.ticketCodes[0]! }, { db, viewer: mkViewer(world.stranger, 'customer'), siteUrl: SITE })).status).toBe(404);
  expect((await handleRecallTransferRequest(postJson(`${SITE}/api/tickets/transfers/${tid}/recall`, {}), { id: tid }, { db, viewer: mkViewer(world.stranger, 'customer'), siteUrl: SITE })).status).toBe(404);
  expect((await handleAcceptTransferRequest(postJson(`${SITE}/api/tickets/transfer/${knownToken}/accept`, {}), { token: knownToken }, { db, viewer: mkViewer(world.stranger, 'customer'), siteUrl: SITE })).status).toBe(403);
  expect((await handleDeclineTransferRequest(postJson(`${SITE}/api/tickets/transfer/${knownToken}/decline`, {}), { token: knownToken }, { db, viewer: mkViewer(world.demoBuyer, 'customer', { isDemo: true }), siteUrl: SITE })).status).toBe(403);
  expect((await handleReturnTicketRequest(postJson(`${SITE}/api/tickets/${p.ticketCodes[0]}/return`, {}), { code: p.ticketCodes[0]! }, { db, viewer: mkViewer(world.stranger, 'customer'), siteUrl: SITE })).status).toBe(404);
});
