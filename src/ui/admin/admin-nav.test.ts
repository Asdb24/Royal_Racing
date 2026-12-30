import { describe, expect, it } from 'vitest';
import enAdmin from '../../../messages/en/admin.json';
import jaAdmin from '../../../messages/ja/admin.json';
import viAdmin from '../../../messages/vi/admin.json';
import { ADMIN_NAV_GROUPS } from './admin-nav-groups';

describe('ADMIN_NAV_GROUPS structure and 3-language labels', () => {
  it('defines exactly 3 named groups covering all 13 admin sections', () => {
    expect(ADMIN_NAV_GROUPS.map((g) => g.key)).toEqual(['ticketing', 'content', 'system']);
    expect(ADMIN_NAV_GROUPS.map((g) => g.items.map((i) => i.key))).toEqual([
      ['overview', 'raceDays', 'packages', 'orders', 'resale', 'recovery'],
      ['venues', 'horses', 'jockeys', 'import'],
      ['settings', 'users', 'audit'],
    ]);
  });

  it('has non-empty group labels, menuPrefix, and expected Vietnamese wording in en/ja/vi', () => {
    for (const [loc, admin] of [['en', enAdmin.admin], ['ja', jaAdmin.admin], ['vi', viAdmin.admin]] as const) {
      const nav = admin.nav as Record<string, unknown>;
      expect(typeof nav.menuPrefix, `${loc}.nav.menuPrefix`).toBe('string');
      const groups = nav.groups as Record<string, string>;
      for (const group of ADMIN_NAV_GROUPS) {
        expect(groups?.[group.key]?.trim().length ?? 0, `${loc}.nav.groups.${group.key}`).toBeGreaterThan(0);
      }
    }
    expect((viAdmin.admin.nav as Record<string, unknown>).groups).toEqual({
      ticketing: 'Bán vé',
      content: 'Nội dung',
      system: 'Hệ thống',
    });
    expect(viAdmin.admin.nav.jockeys).toBe('Nài ngựa');
    expect(viAdmin.admin.nav.settings).toBe('Cài đặt');
  });
});
