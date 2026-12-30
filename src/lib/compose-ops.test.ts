import fs from 'node:fs';
import path from 'node:path';
import { expect, it } from 'vitest';

it('restarts app automatically on crash and documents --no-deps for external DB/SMTP', () => {
  const compose = fs.readFileSync(path.resolve(process.cwd(), 'compose.yaml'), 'utf8');
  const appBlock = compose.slice(compose.indexOf('\n  app:'), compose.indexOf('\n  jobs:'));
  expect(appBlock).toMatch(/^\s{4}restart:\s*unless-stopped\s*$/m);

  const deployDoc = fs.readFileSync(path.resolve(process.cwd(), 'docs/DEPLOY.md'), 'utf8');
  expect(deployDoc).not.toContain('\u2014');
  expect(deployDoc).toContain('docker compose run --rm --no-deps setup');
  expect(deployDoc).toContain('docker compose up -d --no-deps app jobs');
});
