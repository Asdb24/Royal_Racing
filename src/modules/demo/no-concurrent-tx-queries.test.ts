import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import type { Db } from '@/db/client';
import { lotteries, packageRaceDays, packages, raceAlerts, users, waitlistEntries } from '@/db/schema';
import { createTestDbWithClient } from '@/db/testing';
import { guardSingleFlight } from '@/db/testing-single-flight';
import { seedMinimalSeason } from '@/importer/test-fixtures';
import { holdSeats } from '@/modules/booking';
import { createResaleListing, holdResaleListing } from '@/modules/resale';
import { buyReservedTicket, seedResaleWorld } from '@/modules/resale/resale-test-fixtures';
import { advanceAllWaitlists, advanceWaitlistForStand } from '@/modules/waitlist';
import { runDemoReset } from './index';
import { collectTxSourceFiles, scanSourceForViolations } from './no-concurrent-tx-scanner-test-fixtures';

const MODULES_DIR = path.resolve(import.meta.dirname, '..');
const IMPORTER_DIR = path.resolve(import.meta.dirname, '..', '..', 'importer');

async function seedDemoResetRecords(db: Db) {
  const fx = await seedResaleWorld(db);
  const bought = await buyReservedTicket(db, {
    userId: fx.demoSeller,
    raceDayId: fx.raceDayId,
    seatIds: [fx.finishSeats[0]!],
  });
  const listed = await createResaleListing(db, {
    actorId: fx.demoSeller,
    ticketCode: bought.ticketCodes[0]!,
    askPriceMinor: 8_000,
  });
  if (!listed.ok) throw new Error(`listing failed: ${listed.error}`);

  await db.insert(users).values({
    id: 'u-demo-expired-sf', name: 'Expired Demo', email: 'expired-sf@demo.royal-racing.invalid',
    emailVerified: true, role: 'customer', locale: 'en', isDemo: true, demoKind: 'customer',
    demoExpiresAt: new Date(Date.now() - 86_400_000),
  });
  await db.insert(lotteries).values({
    raceDayId: fx.raceDay2Id, status: 'open',
    registrationOpensAt: new Date(Date.now() - 3_600_000),
    registrationClosesAt: new Date(Date.now() + 86_400_000),
    seedCommitment: 'a'.repeat(64),
    seedSecretCiphertext: `v1:${'a'.repeat(24)}:${'a'.repeat(32)}:${'a'.repeat(128)}`,
    isDemo: true,
  });
  const [pkg] = await db.insert(packages).values({
    slug: 'demo-sf-bundle', venueId: fx.venueId, nameEn: 'Demo Bundle', nameJa: 'デモ',
    nameVi: 'Demo', discountBps: 500, status: 'on_sale', isDemo: true,
  }).returning({ id: packages.id });
  await db.insert(packageRaceDays).values({
    packageId: pkg!.id, raceDayId: fx.raceDayId, venueId: fx.venueId, dayOrder: 1,
  });
  await db.insert(raceAlerts).values({ userId: fx.demoBuyer, raceDayId: fx.raceDayId, notifyOnSale: true });
  return { fx, listingId: listed.value.id };
}

function assertScannerRules() {
  const sample = path.join(IMPORTER_DIR, 'sample.ts');
  const splitAwait = `
    async function run(db: Db) {
      await db.transaction(async (tx) => {
        const p1 = tx.execute(sql\`SELECT 1\`);
        const p2 = tx.execute(sql\`SELECT 2\`);
        await p1;
        await p2;
      });
    }
  `;
  expect(scanSourceForViolations(sample, splitAwait).length).toBeGreaterThan(0);

  const interleaved = `
    async function run(db: Db) {
      await db.transaction(async (tx) => {
        const tdb = tx as unknown as Db;
        const p1 = queryRows(tdb, sql\`SELECT 1\`);
        await queryRows(tdb, sql\`SELECT 2\`);
        await p1;
      });
    }
  `;
  expect(scanSourceForViolations(sample, interleaved).length).toBeGreaterThan(0);

  const lazySubquery = `
    async function run(tx: Db, venueIds: number[]) {
      const venueStands = tx.select({ id: stands.id }).from(stands).where(inArray(stands.venueId, venueIds));
      await tx.delete(seats).where(inArray(seats.standId, venueStands));
    }
  `;
  expect(scanSourceForViolations(sample, lazySubquery)).toEqual([]);

  const sequential = `
    async function run(tx: Db) {
      const p1 = tx.execute(sql\`SELECT 1\`);
      await p1;
      const p2 = tx.execute(sql\`SELECT 2\`);
      await p2;
    }
  `;
  expect(scanSourceForViolations(sample, sequential)).toEqual([]);

  const topLevelInterleaved = `
    async function helper(tdb: Db) {
      const p1 = queryRows(tdb, sql\`SELECT 1\`);
      await queryRows(tdb, sql\`SELECT 2\`);
      await p1;
    }
  `;
  expect(scanSourceForViolations(sample, topLevelInterleaved).length).toBeGreaterThan(0);
}

describe('no concurrent queries inside module and importer transactions', () => {
  it('contains no concurrent or split-await queries inside src/modules or src/importer', () => {
    const files = collectTxSourceFiles([MODULES_DIR, IMPORTER_DIR]);
    expect(files.length).toBeGreaterThan(0);
    const violations = files.flatMap((file) => scanSourceForViolations(file, fs.readFileSync(file, 'utf8')));
    expect(violations).toEqual([]);
  });

  it('catches split-await and interleaved queries while allowing lazy subqueries and sequential awaits', assertScannerRules);

  it('runs demo reset, waitlist advance, and resale hold with an existing order without overlapping PGlite queries', async () => {
    const { db, client } = await createTestDbWithClient();
    const { fx, listingId } = await seedDemoResetRecords(db);
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rr-demo-sf-'));
    seedMinimalSeason(dataDir);
    const guard = guardSingleFlight(client);
    try {
      const priorHold = await holdSeats(db, {
        userId: fx.demoBuyer,
        raceDayId: fx.raceDayId,
        seatIds: [fx.finishSeats[1]!],
        locale: 'en',
      });
      expect(priorHold.ok).toBe(true);

      await db.insert(waitlistEntries).values({
        raceDayId: fx.raceDayId,
        standId: fx.finishStandId,
        venueId: fx.venueId,
        userId: fx.demoBuyer,
        quantity: 1,
        status: 'waiting',
        currency: 'JPY',
        isDemo: true,
      });

      const held = await holdResaleListing(db, { buyerId: fx.demoBuyer, listingId, locale: 'en' });
      expect(held.ok).toBe(true);
      await db.execute(sql`UPDATE orders SET expires_at = clock_timestamp() - interval '1 minute' WHERE is_demo = true`);

      const resetRes = await runDemoReset(db, { demoMode: true, dataDir });
      expect(resetRes.ok).toBe(true);

      await db.insert(waitlistEntries).values({
        raceDayId: fx.raceDay2Id,
        standId: fx.finishStandId,
        venueId: fx.venueId,
        userId: fx.buyer,
        quantity: 1,
        status: 'waiting',
        currency: 'JPY',
        isDemo: false,
      });

      expect((await advanceAllWaitlists(db)).totalOffered).toBe(1);
      expect(await advanceWaitlistForStand(db, fx.raceDay2Id, fx.finishStandId)).toMatchObject({ offered: 0 });
      expect(guard.overlaps).toBe(0);
    } finally {
      guard.restore();
      fs.rmSync(dataDir, { recursive: true, force: true });
    }
  });
});
