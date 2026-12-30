import crypto from 'node:crypto';
import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { AXE_TAGS, withDb } from './seats-fixture';

const PROOF_DAY_SLUG = 'hanshin-2027-03-21';
const OPEN_DAY_SLUG = 'nakayama-2027-03-27';
const VIEWPORTS = [
  { width: 390, height: 844 },
  { width: 1440, height: 900 },
] as const;
const LOCALE_PREFIXES = ['', '/ja', '/vi'] as const;

async function sha256(input: string): Promise<string> {
  return crypto.createHash('sha256').update(input, 'utf8').digest('hex');
}

async function seedOpenBallot(): Promise<void> {
  await withDb(async (client) => {
    const dayRes = await client.query<{ id: number }>('SELECT id FROM race_days WHERE slug = $1', [OPEN_DAY_SLUG]);
    const dayId = dayRes.rows[0]!.id;
    await client.query('DELETE FROM lottery_entries WHERE race_day_id = $1', [dayId]);
    await client.query('DELETE FROM lotteries WHERE race_day_id = $1', [dayId]);
    const commit = await sha256('f'.repeat(64));
    await client.query(
      `INSERT INTO lotteries (
         race_day_id, status, registration_opens_at, registration_closes_at,
         claim_window_hours, seed_commitment, seed_secret_ciphertext, is_demo
       ) VALUES (
         $1, 'open', clock_timestamp() - interval '1 hour', clock_timestamp() + interval '1 day',
         48, $2,
         'v1:000000000000000000000000:00000000000000000000000000000000:00000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000',
         false
       )`,
      [dayId, commit],
    );
  });
}

async function seedDrawnBallot(): Promise<number> {
  return withDb(async (client) => {
    const dayRes = await client.query<{ id: number }>('SELECT id FROM race_days WHERE slug = $1', [PROOF_DAY_SLUG]);
    const dayId = dayRes.rows[0]!.id;
    await client.query('DELETE FROM lottery_entries WHERE race_day_id = $1', [dayId]);
    await client.query('DELETE FROM lotteries WHERE race_day_id = $1', [dayId]);

    const standRes = await client.query<{ stand_id: number; cap: number }>(
      `SELECT rds.stand_id, count(s.id)::int AS cap
       FROM race_day_stands rds LEFT JOIN seats s ON s.stand_id = rds.stand_id
       WHERE rds.race_day_id = $1 GROUP BY rds.stand_id ORDER BY rds.stand_id LIMIT 1`,
      [dayId],
    );
    const stand = standRes.rows[0]!;
    const seed = 'e'.repeat(64);
    const commit = await sha256(seed);
    const digest = await sha256('');
    const caps = JSON.stringify({ [String(stand.stand_id)]: Number(stand.cap) });

    const ins = await client.query<{ id: number }>(
      `INSERT INTO lotteries (
         race_day_id, status, registration_opens_at, registration_closes_at,
         claim_window_hours, claim_ends_at, seed_commitment, seed_secret_ciphertext,
         seed_revealed, entries_digest, stand_capacities, drawn_at, drawn_by_actor_id, is_demo
       ) VALUES (
         $1, 'completed', clock_timestamp() - interval '3 days', clock_timestamp() - interval '2 days',
         48, clock_timestamp() - interval '1 hour', $2,
         'v1:000000000000000000000000:00000000000000000000000000000000:00000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000',
         $3, $4, $5::jsonb, clock_timestamp() - interval '2 days', 'system:jobs', false
       ) RETURNING id`,
      [dayId, commit, seed, digest, caps],
    );
    return Number(ins.rows[0]!.id);
  });
}

async function cleanupBallots(): Promise<void> {
  await withDb(async (client) => {
    for (const slug of [PROOF_DAY_SLUG, OPEN_DAY_SLUG]) {
      const res = await client.query<{ id: number }>('SELECT id FROM race_days WHERE slug = $1', [slug]);
      const dayId = res.rows[0]?.id;
      if (!dayId) continue;
      await client.query('DELETE FROM lottery_entries WHERE race_day_id = $1', [dayId]);
      await client.query('DELETE FROM lotteries WHERE race_day_id = $1', [dayId]);
    }
  });
}

test.beforeEach(() => cleanupBallots());
test.afterEach(() => cleanupBallots());

test('ballot list, race day ballot page, and proof page pass axe AAA, 44px targets, and zero overflow across 3 locales', async ({ page }) => {
  await seedOpenBallot();
  const proofId = await seedDrawnBallot();

  for (const vp of VIEWPORTS) {
    await page.setViewportSize(vp);
    for (const prefix of LOCALE_PREFIXES) {
      const routes = [
        `${prefix}/ballot`,
        `${prefix}/race-days/${OPEN_DAY_SLUG}`,
        `${prefix}/ballot/${proofId}/proof`,
      ];
      for (const route of routes) {
        await page.goto(route);
        await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
        const overflow = await page.evaluate(
          () => document.documentElement.scrollWidth - window.innerWidth,
        );
        expect(overflow, `overflow on ${route}@${vp.width}`).toBeLessThanOrEqual(0);

        const smallTargets = await page
          .locator('main a, main button, main summary')
          .evaluateAll((els) =>
            els
              .filter((el) => el.checkVisibility())
              .map((el) => {
                const r = el.getBoundingClientRect();
                return { text: el.textContent?.trim() ?? '', w: Math.round(r.width), h: Math.round(r.height) };
              })
              .filter((t) => t.w < 44 || t.h < 44),
          );
        expect(smallTargets, `small targets on ${route}@${vp.width}`).toEqual([]);

        const axe = await new AxeBuilder({ page }).withTags([...AXE_TAGS]).analyze();
        expect(axe.violations.map((v) => `${route}@${vp.width} ${v.id}`)).toEqual([]);
      }
    }
  }
});

test('proof page keeps result readable immediately under prefers-reduced-motion', async ({ page }) => {
  const proofId = await seedDrawnBallot();
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto(`/ballot/${proofId}/proof`);
  await expect(page.getByText('Verified: calculation matches commitment')).toBeVisible();
  await page.getByRole('button', { name: 'Verify draw' }).click();
  await expect(page.getByText('Verified in your browser')).toBeVisible();
});
