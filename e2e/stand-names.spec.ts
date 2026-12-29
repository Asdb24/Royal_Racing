import { expect, test, type Page } from '@playwright/test';
import { createVerifiedUserViaAuth, holdSeatsForUser, openPayDb } from './checkout-support';

const PAIRS = [
  { venue: '/venues/obihiro', raceDay: '/race-days/obihiro-2027-01-02' },
  { venue: '/venues/meadowlands', raceDay: '/race-days/meadowlands-2027-07-03' },
];

async function standsOnVenue(page: Page): Promise<Record<string, string>> {
  return page.locator('[id^="venue-stand-"]').evaluateAll((items) =>
    Object.fromEntries(
      items.map((li) => [li.id.replace('venue-stand-', ''), li.querySelector('button span span')?.textContent?.trim() ?? '']),
    ),
  );
}

for (const prefix of ['', '/ja', '/vi']) {
  for (const { venue, raceDay } of PAIRS) {
    test(`${prefix}${venue} and its race day call each stand by the same name`, async ({ page }) => {
      await page.goto(prefix + venue);
      const names = await standsOnVenue(page);
      expect(Object.keys(names).sort()).toEqual(['bend', 'finish', 'main', 'standing']);

      await page.goto(prefix + raceDay);
      for (const [code, name] of Object.entries(names)) {
        await expect(page.locator(`#stand-${code}`)).toContainText(name);
      }
    });
  }
}

test('Obihiro has no bend, so no stand there is named after one', async ({ page }) => {
  await page.goto('/venues/obihiro');
  await expect(page.locator('#venue-stand-bend')).toContainText('First hill stand');
  await expect(page.getByTestId('venue-stand-showcase')).not.toContainText(/bend|turn|homestretch/i);
});

test('checkout, order and tickets keep the stand name the buyer chose at Obihiro', async ({ page }) => {
  const { pool, db } = await openPayDb();
  try {
    const user = await createVerifiedUserViaAuth(page, pool, { prefix: 'stand' });
    const seat = await pool.query<{ race_day_id: number; slug: string; seat_id: number }>(`
      SELECT rd.id AS race_day_id, rd.slug, s.id AS seat_id
      FROM race_days rd
      JOIN venues v ON v.id = rd.venue_id AND v.slug = 'obihiro'
      JOIN race_day_stands rds ON rds.race_day_id = rd.id
      JOIN stands st ON st.id = rds.stand_id AND st.code = 'bend'
      JOIN seats s ON s.stand_id = st.id AND s.type = 'standard'
      WHERE rd.status = 'on_sale' AND rd.first_race_at > now() + interval '14 days'
        AND NOT EXISTS (SELECT 1 FROM seat_claims sc WHERE sc.race_day_id = rd.id AND sc.seat_id = s.id)
      ORDER BY rd.first_race_at, s.id LIMIT 1
    `);
    const { race_day_id: raceDayId, slug, seat_id: seatId } = seat.rows[0]!;
    await page.goto(`/race-days/${slug}`);
    await expect(page.locator('#stand-bend')).toContainText('First hill stand');

    const { orderCode } = await holdSeatsForUser(db, user.id, Number(raceDayId), [Number(seatId)]);
    await page.goto(`/checkout/${orderCode}`);
    await expect(page.locator('main')).toContainText('First hill stand');
    await page.getByTestId('checkout-pay-button').click();
    await page.getByRole('button', { name: /Payment succeeded/ }).click();
    await page.waitForURL(`**/orders/${orderCode}*`);
    await expect(page.locator('main')).toContainText('First hill stand', { timeout: 30_000 });

    await page.goto('/tickets');
    await expect(page.locator('[data-ticket-code]')).toContainText('First hill stand');
    const invoice = await pool.query<{ name: string }>(
      `SELECT i.snapshot #>> '{lines,0,standName,en}' AS name
       FROM invoices i JOIN orders o ON o.id = i.order_id WHERE o.code = $1`,
      [orderCode],
    );
    expect(invoice.rows[0]?.name).toBe('First hill stand');
  } finally {
    await pool.end();
  }
});
