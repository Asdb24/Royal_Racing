import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

describe('Global 404 route structure (M10)', () => {
  it('provides root app/not-found.tsx, removes [locale]/[...rest]/page.tsx, and shares NotFoundContent', () => {
    expect(existsSync(path.resolve(process.cwd(), 'src/app/not-found.tsx'))).toBe(true);
    expect(existsSync(path.resolve(process.cwd(), 'src/ui/not-found-content.tsx'))).toBe(true);
    expect(existsSync(path.resolve(process.cwd(), 'src/app/[locale]/[...rest]/page.tsx'))).toBe(false);

    const rootNotFound = readFileSync(path.resolve(process.cwd(), 'src/app/not-found.tsx'), 'utf8');
    expect(rootNotFound).toContain('robots: { index: false, follow: false }');
    expect(rootNotFound).not.toContain('alternates');
    expect(rootNotFound).toContain('<NotFoundContent');
    expect(rootNotFound).toContain('<SiteHeader');
    expect(rootNotFound).toContain('<RouteAnnouncer />');
    expect(rootNotFound).toContain('<SiteFooter');
  });
});
