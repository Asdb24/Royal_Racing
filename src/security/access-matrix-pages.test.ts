import { readdirSync, readFileSync } from 'node:fs';
import { join, sep } from 'node:path';
import { describe, expect, it } from 'vitest';

type PageClass =
  | 'public'
  | 'private'
  | 'user-scoped'
  | 'token-gated'
  | 'gate'
  | 'admin'
  | 'dev'
  | 'demo';

const PAGE_MATRIX: Record<string, PageClass> = {
  '(account)/account/page.tsx': 'private',
  '(account)/account/waitlist/page.tsx': 'private',
  '(account)/forgot/page.tsx': 'public',
  '(account)/reset/page.tsx': 'token-gated',
  '(account)/sign-in/page.tsx': 'public',
  '(account)/sign-up/page.tsx': 'public',
  '(account)/verify/page.tsx': 'token-gated',
  'accessibility/page.tsx': 'public',
  'admin/audit/page.tsx': 'admin',
  'admin/horses/[slug]/page.tsx': 'admin',
  'admin/horses/new/page.tsx': 'admin',
  'admin/horses/page.tsx': 'admin',
  'admin/import/page.tsx': 'admin',
  'admin/jockeys/[slug]/page.tsx': 'admin',
  'admin/jockeys/new/page.tsx': 'admin',
  'admin/jockeys/page.tsx': 'admin',
  'admin/orders/[code]/page.tsx': 'admin',
  'admin/orders/page.tsx': 'admin',
  'admin/packages/[slug]/page.tsx': 'admin',
  'admin/packages/new/page.tsx': 'admin',
  'admin/packages/page.tsx': 'admin',
  'admin/page.tsx': 'admin',
  'admin/race-days/[slug]/cancel/page.tsx': 'admin',
  'admin/race-days/[slug]/page.tsx': 'admin',
  'admin/race-days/page.tsx': 'admin',
  'admin/recovery/page.tsx': 'admin',
  'admin/resale/[id]/cancel/page.tsx': 'admin',
  'admin/resale/page.tsx': 'admin',
  'admin/settings/page.tsx': 'admin',
  'admin/users/page.tsx': 'admin',
  'admin/venues/[slug]/events/[id]/page.tsx': 'admin',
  'admin/venues/[slug]/events/new/page.tsx': 'admin',
  'admin/venues/[slug]/page.tsx': 'admin',
  'admin/venues/new/page.tsx': 'admin',
  'admin/venues/page.tsx': 'admin',
  'alerts/unsubscribe/page.tsx': 'token-gated',
  'ballot/[id]/proof/page.tsx': 'public',
  'ballot/page.tsx': 'public',
  'checkout/[code]/page.tsx': 'user-scoped',
  'demo/page.tsx': 'demo',
  'dev/components/page.tsx': 'dev',
  'gate/page.tsx': 'gate',
  'glossary/page.tsx': 'public',
  'help/page.tsx': 'public',
  'horses/[slug]/page.tsx': 'public',
  'horses/page.tsx': 'public',
  'invoices/verify/[token]/page.tsx': 'token-gated',
  'jockeys/[slug]/page.tsx': 'public',
  'jockeys/page.tsx': 'public',
  'orders/[code]/page.tsx': 'user-scoped',
  'packages/[slug]/page.tsx': 'public',
  'packages/page.tsx': 'public',
  'page.tsx': 'public',
  'pay/simulator/[ref]/page.tsx': 'user-scoped',
  'race-days/[slug]/page.tsx': 'public',
  'resale/[id]/page.tsx': 'public',
  'resale/page.tsx': 'public',
  'season/page.tsx': 'public',
  'tickets/[code]/cancel/page.tsx': 'user-scoped',
  'tickets/[code]/return/page.tsx': 'user-scoped',
  'tickets/[code]/sell/page.tsx': 'user-scoped',
  'tickets/[code]/transfer/page.tsx': 'user-scoped',
  'tickets/bundle/[code]/cancel/page.tsx': 'user-scoped',
  'tickets/page.tsx': 'private',
  'tickets/transfer/[token]/page.tsx': 'token-gated',
  'venues/[slug]/page.tsx': 'public',
  'venues/page.tsx': 'public',
};

function discoverPages(): string[] {
  const root = join(process.cwd(), 'src', 'app', '[locale]');
  return readdirSync(root, { recursive: true, encoding: 'utf8' })
    .filter((f) => f === 'page.tsx' || f.endsWith(`${sep}page.tsx`))
    .map((f) => f.split(sep).join('/'))
    .sort();
}

function readPage(rel: string): string {
  return readFileSync(join(process.cwd(), 'src', 'app', '[locale]', ...rel.split('/')), 'utf8');
}

describe('page inventory manifest and authz guards', () => {
  it('declares all 67 locale page files in PAGE_MATRIX', () => {
    const discovered = discoverPages();
    expect(discovered).toEqual(Object.keys(PAGE_MATRIX).sort());
    expect(discovered).toHaveLength(67);
  });

  it('requires admin guard in admin layout and every admin page', () => {
    const layout = readFileSync(join(process.cwd(), 'src', 'app', '[locale]', 'admin', 'layout.tsx'), 'utf8');
    expect(layout).toContain('requireAdminPage');
    for (const [rel, kind] of Object.entries(PAGE_MATRIX)) {
      if (kind !== 'admin') continue;
      const src = readPage(rel);
      expect(src, `${rel} must call requireAdminPage`).toContain('requireAdminPage');
    }
  });

  it('requires auth checks on gate, dev, demo, private, and user-scoped pages', () => {
    expect(readPage('gate/page.tsx')).toContain('requireGatePage');
    expect(readPage('dev/components/page.tsx')).toContain('isDevShowcaseEnabled');
    expect(readPage('demo/page.tsx')).toContain('isDemoMode');
    for (const [rel, kind] of Object.entries(PAGE_MATRIX)) {
      if (kind !== 'private' && kind !== 'user-scoped') continue;
      const src = readPage(rel);
      expect(/getCurrentViewer|getViewer/.test(src), `${rel} must check viewer`).toBe(true);
      expect(src, `${rel} must redirect unauthenticated users`).toContain('redirect(');
    }
  });

  it('uses fresh DB requireActor in admin-page-data and gate-page-data', () => {
    const adminData = readFileSync(join(process.cwd(), 'src', 'app', '[locale]', 'admin', 'admin-page-data.ts'), 'utf8');
    const gateData = readFileSync(join(process.cwd(), 'src', 'app', '[locale]', 'gate', 'gate-page-data.ts'), 'utf8');
    expect(adminData).toContain('requireActor');
    expect(adminData).toContain('notFound()');
    expect(gateData).toContain('requireActor');
    expect(gateData).toContain('notFound()');
  });
});
