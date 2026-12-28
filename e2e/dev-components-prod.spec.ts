import { expect, test } from '@playwright/test';

test.skip(process.env.E2E_DEV_MODE === '1', 'Production-only 404 check');

test('internal component showcase returns 404 in production across all locales', async ({
  request,
}) => {
  for (const path of ['/dev/components', '/ja/dev/components', '/vi/dev/components'] as const) {
    const res = await request.get(path);
    expect(res.status(), `expected 404 on ${path}`).toBe(404);
  }
});
