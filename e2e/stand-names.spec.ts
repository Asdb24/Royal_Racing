import { expect, test, type Page } from '@playwright/test';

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
