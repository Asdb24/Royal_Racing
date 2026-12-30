export interface AdminNavItemSpec {
  readonly href: string;
  readonly key:
    | 'overview'
    | 'raceDays'
    | 'packages'
    | 'orders'
    | 'resale'
    | 'recovery'
    | 'venues'
    | 'horses'
    | 'jockeys'
    | 'import'
    | 'settings'
    | 'users'
    | 'audit';
  readonly exact: boolean;
}

export interface AdminNavGroupSpec {
  readonly key: 'ticketing' | 'content' | 'system';
  readonly items: readonly AdminNavItemSpec[];
}

export const ADMIN_NAV_GROUPS: readonly AdminNavGroupSpec[] = [
  {
    key: 'ticketing',
    items: [
      { href: '/admin', key: 'overview', exact: true },
      { href: '/admin/race-days', key: 'raceDays', exact: false },
      { href: '/admin/packages', key: 'packages', exact: false },
      { href: '/admin/orders', key: 'orders', exact: false },
      { href: '/admin/resale', key: 'resale', exact: false },
      { href: '/admin/recovery', key: 'recovery', exact: true },
    ],
  },
  {
    key: 'content',
    items: [
      { href: '/admin/venues', key: 'venues', exact: false },
      { href: '/admin/horses', key: 'horses', exact: false },
      { href: '/admin/jockeys', key: 'jockeys', exact: false },
      { href: '/admin/import', key: 'import', exact: true },
    ],
  },
  {
    key: 'system',
    items: [
      { href: '/admin/settings', key: 'settings', exact: true },
      { href: '/admin/users', key: 'users', exact: true },
      { href: '/admin/audit', key: 'audit', exact: true },
    ],
  },
];
