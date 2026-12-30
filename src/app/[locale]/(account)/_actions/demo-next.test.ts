import { describe, expect, it } from 'vitest';
import { isNextAllowedForDemoRole, mayOpenStaffPath } from './demo-next';

describe('where a demo role may go next', () => {
  it.each(['/admin', '/en/admin', '/JA/admin', '/%61dmin', '/ja/%67ate', '/%2561dmin', '//admin', '/vi/gate/?day=1', '/x/../admin', '/en/ja/admin', '/EN/en/JA/gate'])(
    'a customer is not sent to %s',
    (path) => {
      expect(mayOpenStaffPath('customer', path)).toBe(false);
      expect(isNextAllowedForDemoRole('customer', path)).toBe(false);
    },
  );

  it.each(['/en/checkout/RR123', '/JA/orders/1', '/en/tickets', '/%6frders/1', '/en/vi/orders/1', '/en/en/tickets'])('a demo admin is not sent to %s', (path) => {
    expect(isNextAllowedForDemoRole('admin', path)).toBe(false);
  });

  it('refuses an address that cannot be read', () => {
    expect(mayOpenStaffPath('customer', '/%E0%A4%A')).toBe(false);
  });

  it('allows what the role can open', () => {
    expect(mayOpenStaffPath('admin', '/JA/admin/orders')).toBe(true);
    expect(mayOpenStaffPath('gate', '/vi/gate')).toBe(true);
    expect(isNextAllowedForDemoRole('customer', '/ja/tickets')).toBe(true);
    expect(isNextAllowedForDemoRole('customer', '/season?q=100%25')).toBe(true);
    expect(isNextAllowedForDemoRole('customer', '/administration')).toBe(true);
  });
});
