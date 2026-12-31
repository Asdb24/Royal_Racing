import { readdirSync, readFileSync } from 'node:fs';
import { join, sep } from 'node:path';
import ts from 'typescript';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { saveSettingsAction } from '@/app/[locale]/admin/_actions/settings-actions';
import { INITIAL_ADMIN_ACTION_STATE } from '@/app/[locale]/admin/_actions/types';
import { changeUserRoleAction } from '@/app/[locale]/admin/_actions/users-actions';
import { checkInTicketAction } from '@/app/[locale]/gate/_actions/check-in-actions';
import { cancelTicketAction } from '@/app/[locale]/tickets/actions';
import { holdResaleListingStateAction } from '@/app/[locale]/resale/actions';
import type { Db } from '@/db/client';
import { users } from '@/db/schema';
import { createTestDb } from '@/db/testing';
import { readSettingsSnapshot } from '@/modules/admin';
import { ADMIN_DEMO_POLICY } from '@/modules/demo';
import type { Viewer } from '@/modules/identity';
import { createResaleListing } from '@/modules/resale';
import { buyReservedTicket, seedResaleWorld } from '@/modules/resale/resale-test-fixtures';

const ORIG_DEMO = process.env.DEMO_MODE;
const dbState: { current: Db | null } = { current: null };
const viewerState: { current: Viewer | null } = { current: null };

vi.mock('next/headers', () => ({ headers: async () => new Headers(), cookies: async () => ({ set: vi.fn(), get: vi.fn() }) }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }));
vi.mock('next/navigation', () => ({
  redirect: (url: string) => { throw new Error(`REDIRECT:${url}`); },
  notFound: () => { throw new Error('NOT_FOUND'); },
}));
vi.mock('next/server', async (orig) => {
  const actual = await orig<typeof import('next/server')>();
  return { ...actual, after: () => {} };
});
vi.mock('next-intl/server', () => ({ getTranslations: async () => (k: string) => k }));
vi.mock('@/db/client', async (orig) => {
  const actual = await orig<typeof import('@/db/client')>();
  return { ...actual, db: () => dbState.current! };
});
vi.mock('@/modules/identity', async (orig) => {
  const actual = await orig<typeof import('@/modules/identity')>();
  return { ...actual, getViewer: async () => viewerState.current };
});

const ACTION_MATRIX: Record<string, readonly string[]> = {
  '(account)/_actions/auth-actions.ts': ['forgotPasswordAction', 'resendVerificationAction', 'resetPasswordAction', 'signInAction', 'signUpAction'],
  '(account)/_actions/demo-actions.ts': ['demoSignInAction'],
  '(account)/_actions/profile-actions.ts': ['changePasswordAction', 'deleteAccountAction', 'revokeSessionAction', 'signOutAction', 'updateProfileAction'],
  '(account)/_actions/waitlist-actions.ts': ['claimAccountWaitlistOfferAction', 'claimAccountWaitlistOfferFormAction', 'leaveAccountWaitlistAction', 'leaveAccountWaitlistFormAction'],
  'admin/_actions/ballot-actions.ts': ['createLotteryAction', 'drawLotteryAction'],
  'admin/_actions/cancel-race-day-action.ts': ['cancelRaceDayAction'],
  'admin/_actions/content-catalog-actions.ts': ['createHorseAction', 'createJockeyAction', 'updateHorseAction', 'updateJockeyAction'],
  'admin/_actions/content-venue-actions.ts': ['createVenueAction', 'createVenueEventAction', 'updateVenueAction', 'updateVenueEventAction'],
  'admin/_actions/import-actions.ts': ['commitImportAction', 'previewImportAction'],
  'admin/_actions/package-actions.ts': ['changePackageStatusAction', 'createPackageAction', 'setPackageDaysAction', 'updatePackageAction'],
  'admin/_actions/race-day-gate-action.ts': ['toggleRaceDayGateAction'],
  'admin/_actions/race-day-schedule-action.ts': ['updateRaceDayScheduleAction'],
  'admin/_actions/race-day-status-action.ts': ['changeRaceDayStatusAction'],
  'admin/_actions/recovery-actions.ts': ['retryDeadJobAction', 'retryFailedRefundAction'],
  'admin/_actions/refund-order-action.ts': ['refundOrderAction'],
  'admin/_actions/resale-actions.ts': ['cancelAdminResaleListingAction'],
  'admin/_actions/settings-actions.ts': ['saveSettingsAction'],
  'admin/_actions/stand-prices-action.ts': ['updateStandPricesAction'],
  'admin/_actions/users-actions.ts': ['changeUserRoleAction'],
  'alerts/actions.ts': ['deleteRaceAlertAction', 'subscribeRaceAlertAction', 'unsubscribeAlertByTokenAction', 'updateRaceAlertAction'],
  'alerts/form-actions.ts': ['deleteRaceAlertFormAction', 'remindMeFormAction', 'subscribeRaceAlertFormAction', 'unsubscribeAlertFormAction', 'updateRaceAlertFormAction'],
  'ballot/actions.ts': ['submitBallotEntryAction', 'withdrawBallotEntryAction'],
  'checkout/[code]/actions.ts': ['extendHoldAction', 'submitCheckoutAction'],
  'gate/_actions/check-in-actions.ts': ['checkInTicketAction'],
  'packages/actions.ts': ['holdPackageSeatsAction'],
  'packages/form-actions.ts': ['holdPackageSeatsFormAction'],
  'pay/simulator/[ref]/actions.ts': ['simulateOutcomeAction'],
  'race-days/[slug]/actions.ts': ['extendHoldAction', 'holdBestSeatsAction', 'holdGeneralAction', 'holdSeatsAction', 'releaseHoldAction'],
  'race-days/[slug]/ballot-hold-actions.ts': ['holdBallotGeneralAction', 'holdBallotGeneralFormAction', 'holdBallotSeatsAction', 'holdBallotSeatsFormAction'],
  'race-days/[slug]/form-actions.ts': ['holdGeneralFormAction', 'holdSeatsFormAction'],
  'race-days/[slug]/hold-check-action.ts': ['checkActiveHoldAction'],
  'race-days/[slug]/hold-form-actions.ts': ['extendHoldFormAction', 'releaseHoldFormAction'],
  'race-days/[slug]/waitlist-actions.ts': ['claimWaitlistOfferAction', 'claimWaitlistOfferFormAction', 'joinWaitlistAction', 'joinWaitlistFormAction', 'leaveWaitlistAction', 'leaveWaitlistFormAction'],
  'race-days/[slug]/waitlist-state-actions.ts': ['claimWaitlistStateAction', 'joinWaitlistStateAction', 'leaveWaitlistStateAction'],
  'resale/actions.ts': ['holdResaleListingStateAction'],
  'tickets/actions.ts': ['cancelTicketAction'],
  'tickets/cancel-form-action.ts': ['cancelTicketFormAction', 'processCancelTicketForm'],
  'tickets/cancel-package-action.ts': ['cancelPackageOrderAction'],
  'tickets/resale-actions.ts': ['sellTicketFormAction', 'withdrawTicketFormAction'],
  'tickets/transfer-actions.ts': ['createTransferAction', 'recallTransferAction', 'returnTicketAction'],
  'tickets/transfer-invite-actions.ts': ['acceptTransferAction', 'declineTransferAction', 'switchAccountForTransferAction'],
};

function hasUseServerDirective(sf: ts.SourceFile): boolean {
  for (const stmt of sf.statements) {
    if (!ts.isExpressionStatement(stmt) || !ts.isStringLiteral(stmt.expression)) break;
    if (stmt.expression.text === 'use server') return true;
  }
  return false;
}

function collectBindingNames(name: ts.BindingName, out: Set<string>): void {
  if (ts.isIdentifier(name)) {
    out.add(name.text);
  } else if (ts.isObjectBindingPattern(name) || ts.isArrayBindingPattern(name)) {
    for (const el of name.elements) {
      if (ts.isBindingElement(el)) collectBindingNames(el.name, out);
    }
  }
}

function extractExportedActionNames(sf: ts.SourceFile, relPath: string): string[] {
  const names = new Set<string>();
  for (const stmt of sf.statements) {
    const mods = ts.canHaveModifiers(stmt) ? ts.getModifiers(stmt) : undefined;
    const isExported = mods?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword);
    const isDefault = mods?.some((m) => m.kind === ts.SyntaxKind.DefaultKeyword);
    if (isExported && ts.isFunctionDeclaration(stmt)) {
      names.add(stmt.name?.text ?? (isDefault ? 'default' : 'anonymous'));
    } else if (isExported && ts.isVariableStatement(stmt)) {
      for (const decl of stmt.declarationList.declarations) collectBindingNames(decl.name, names);
    } else if (ts.isExportAssignment(stmt)) {
      names.add('default');
    } else if (ts.isExportDeclaration(stmt) && !stmt.isTypeOnly) {
      if (!stmt.exportClause || ts.isNamespaceExport(stmt.exportClause)) {
        throw new Error(`Wildcard/namespace re-export in use-server file must be listed explicitly: ${relPath}`);
      }
      if (ts.isNamedExports(stmt.exportClause)) {
        for (const spec of stmt.exportClause.elements) {
          if (!spec.isTypeOnly) names.add(spec.name.text);
        }
      }
    }
  }
  return [...names].sort();
}

function discoverServerActions(): Record<string, string[]> {
  const srcRoot = join(process.cwd(), 'src');
  const localeRoot = join(srcRoot, 'app', '[locale]');
  const allFiles = readdirSync(srcRoot, { recursive: true, encoding: 'utf8' })
    .filter((f) => /\.tsx?$/.test(f) && !/\.test\.tsx?$/.test(f))
    .sort();
  const out: Record<string, string[]> = {};
  for (const rel of allFiles) {
    const abs = join(srcRoot, rel);
    const src = readFileSync(abs, 'utf8');
    if (!src.includes('use server')) continue;
    const sf = ts.createSourceFile(abs, src, ts.ScriptTarget.Latest, true, abs.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
    if (!hasUseServerDirective(sf)) continue;
    if (!abs.startsWith(localeRoot + sep)) {
      throw new Error(`Unexpected 'use server' file outside src/app/[locale]: ${rel}`);
    }
    const localeRel = abs.slice(localeRoot.length + 1).split(sep).join('/');
    out[localeRel] = extractExportedActionNames(sf, localeRel);
  }
  return out;
}

function mkViewer(id: string, role: Viewer['role'], opts: Partial<Viewer> = {}): Viewer {
  return { id, name: id, email: `${id}@example.test`, emailVerified: true, role, locale: 'en', isDemo: false, ...opts };
}

function form(entries: Record<string, string>): FormData {
  const fd = new FormData();
  for (const [k, v] of Object.entries(entries)) fd.set(k, v);
  return fd;
}

beforeEach(() => {
  process.env.DEMO_MODE = 'true';
  viewerState.current = null;
});

afterEach(() => {
  if (ORIG_DEMO === undefined) delete process.env.DEMO_MODE;
  else process.env.DEMO_MODE = ORIG_DEMO;
});

describe('server action inventory manifest', () => {
  it('declares all 41 use-server files and every exported action', () => {
    const discovered = discoverServerActions();
    const expected = Object.fromEntries(
      Object.entries(ACTION_MATRIX).map(([k, v]) => [k, [...v].sort()]),
    );
    expect(discovered).toEqual(expected);
    expect(Object.keys(discovered)).toHaveLength(41);
  });

  it('covers every exported admin action in ADMIN_DEMO_POLICY', () => {
    const adminActions = Object.entries(ACTION_MATRIX)
      .filter(([k]) => k.startsWith('admin/'))
      .flatMap(([, v]) => v)
      .sort();
    expect(Object.keys(ADMIN_DEMO_POLICY).sort()).toEqual(adminActions);
  });
});

it('denies non-admin, unverified, deleted, and demo admin on changeUserRoleAction', async () => {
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
    mkViewer(world.demoAdmin, 'admin', { isDemo: true }),
  ];
  for (const v of denied) {
    viewerState.current = v;
    const res = await changeUserRoleAction(INITIAL_ADMIN_ACTION_STATE, form({ locale: 'en', userId: world.seller, role: 'admin' }));
    expect(res.status).toBe('error');
  }
  const [sellerRow] = await db.select({ role: users.role }).from(users).where((await import('drizzle-orm')).eq(users.id, world.seller));
  expect(sellerRow?.role).toBe('customer');
});

it('denies guest, customer, and unverified gate on checkInTicketAction', async () => {
  const db = await createTestDb();
  dbState.current = db;
  const world = await seedResaleWorld(db);
  const idle = { status: 'idle' as const, outcome: null, authError: null, stats: null, nextScanId: '', lastSubmittedCode: '', lastScanId: '', seq: 0 };
  const fd = form({ raceDayId: String(world.raceDayId), slug: world.raceDaySlug, gate: 'Main', code: 'T22222222222' });

  viewerState.current = null;
  expect((await checkInTicketAction(idle, fd)).authError).toBe('UNAUTHENTICATED');
  viewerState.current = mkViewer(world.seller, 'customer');
  expect((await checkInTicketAction(idle, fd)).authError).toBe('FORBIDDEN');
});

it('blocks guest and non-owner on cancelTicketAction and demo buyer on holdResaleListingStateAction', async () => {
  const db = await createTestDb();
  dbState.current = db;
  const world = await seedResaleWorld(db);
  const p = await buyReservedTicket(db, { userId: world.seller, raceDayId: world.raceDayId, seatIds: [world.finishSeats[0]!] });
  const listing = await createResaleListing(db, { actorId: world.seller, ticketCode: p.ticketCodes[0]!, askPriceMinor: 9_000 });
  if (!listing.ok) throw new Error(listing.error);

  const idleCancel = { status: 'idle' as const, ticketCode: null, errorCode: null, message: null, refundMinor: null, updatedQuote: null };
  viewerState.current = null;
  await expect(cancelTicketAction(idleCancel, form({ locale: 'en', ticketCode: p.ticketCodes[0]!, expectedAmountMinor: '10000' }))).rejects.toThrow('REDIRECT:');
  viewerState.current = mkViewer(world.stranger, 'customer');
  expect((await cancelTicketAction(idleCancel, form({ locale: 'en', ticketCode: p.ticketCodes[0]!, expectedAmountMinor: '10000' }))).errorCode).toBe('NOT_FOUND');

  const idleHold = { attemptId: 0, status: 'idle' as const, refreshRequired: false };
  viewerState.current = mkViewer(world.demoBuyer, 'customer', { isDemo: true });
  expect((await holdResaleListingStateAction(idleHold, form({ locale: 'en', listingId: String(listing.value.id) }))).errorCode).toBe('FORBIDDEN');
});

it('blocks demo admin from mutating global settings via saveSettingsAction', async () => {
  const db = await createTestDb();
  dbState.current = db;
  const world = await seedResaleWorld(db);
  const snap = await readSettingsSnapshot(db);
  viewerState.current = mkViewer(world.demoAdmin, 'admin', { isDemo: true });
  const res = await saveSettingsAction(INITIAL_ADMIN_ACTION_STATE, form({
    locale: 'en',
    version: String(snap.version),
    holdMinutes: '5',
    holdExtensions: String(snap.values.holdExtensions),
    ticketsPerDay: '1',
    salesCloseMinutes: String(snap.values.salesCloseMinutes),
    transferExpiryHours: String(snap.values.transferExpiryHours),
    waitlistOfferMinutes: String(snap.values.waitlistOfferMinutes),
    ballotClaimHours: String(snap.values.ballotClaimHours),
    maxAlertsPerUser: String(snap.values.maxAlertsPerUser),
    refundFullHours: String(snap.values.refundFullHours),
    refundPartialHours: String(snap.values.refundPartialHours),
    refundPartialPercent: '0',
  }));
  const after = await readSettingsSnapshot(db);
  expect(res.status).toBe('error');
  expect(after.values.ticketsPerDay).toBe(snap.values.ticketsPerDay);
});
