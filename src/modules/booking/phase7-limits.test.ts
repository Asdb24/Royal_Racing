import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { settings } from '@/db/schema';
import { createTestDb } from '@/db/testing';
import { runDemoReset } from '@/modules/demo';
import { DEFAULT_PHASE7_LIMITS, getPhase7Limits } from './phase7-limits';

describe('getPhase7Limits', () => {
  it('reads seeded values, applies overrides, falls back when absent, and rejects out-of-range values', async () => {
    const db = await createTestDb();
    expect(await getPhase7Limits(db)).toEqual({
      transferExpiryHours: 48,
      waitlistOfferMinutes: 30,
      ballotClaimHours: 48,
      maxAlertsPerUser: 50,
    });

    await db.update(settings).set({ value: 72 }).where(eq(settings.key, 'transfer_expiry_hours'));
    await db.update(settings).set({ value: 45 }).where(eq(settings.key, 'waitlist_offer_minutes'));
    await db.update(settings).set({ value: 24 }).where(eq(settings.key, 'ballot_claim_hours'));
    await db.update(settings).set({ value: 25 }).where(eq(settings.key, 'max_alerts_per_user'));
    expect(await getPhase7Limits(db)).toEqual({
      transferExpiryHours: 72,
      waitlistOfferMinutes: 45,
      ballotClaimHours: 24,
      maxAlertsPerUser: 25,
    });

    await db.delete(settings).where(eq(settings.key, 'ballot_claim_hours'));
    expect((await getPhase7Limits(db)).ballotClaimHours).toBe(DEFAULT_PHASE7_LIMITS.ballotClaimHours);

    await db.update(settings).set({ value: 2 }).where(eq(settings.key, 'waitlist_offer_minutes'));
    await expect(getPhase7Limits(db)).rejects.toThrow(/waitlist_offer_minutes/);

    const resetRes = await runDemoReset(db, { demoMode: true, dataDir: null });
    expect(resetRes.ok).toBe(true);
    expect(await getPhase7Limits(db)).toEqual(DEFAULT_PHASE7_LIMITS);
  });
});
