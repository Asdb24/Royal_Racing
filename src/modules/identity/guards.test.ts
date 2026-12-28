import { describe, expect, it } from 'vitest';
import { requireRole, type Viewer } from './guards';

function makeViewer(role: Viewer['role']): Viewer {
  return {
    id: 'user-1',
    name: 'Test User',
    email: 'test@example.com',
    emailVerified: true,
    role,
    locale: 'en',
  };
}

describe('requireRole', () => {
  it('trả UNAUTHENTICATED khi chưa đăng nhập', () => {
    expect(requireRole(null, 'customer')).toEqual({
      ok: false,
      error: 'UNAUTHENTICATED',
    });
    expect(requireRole(null, 'admin', 'gate')).toEqual({
      ok: false,
      error: 'UNAUTHENTICATED',
    });
  });

  it('trả FORBIDDEN khi sai vai trò', () => {
    const customer = makeViewer('customer');
    expect(requireRole(customer, 'admin')).toEqual({
      ok: false,
      error: 'FORBIDDEN',
    });
    expect(requireRole(customer, 'gate', 'admin')).toEqual({
      ok: false,
      error: 'FORBIDDEN',
    });
  });

  it('trả ok cùng viewer khi đúng vai trò', () => {
    const admin = makeViewer('admin');
    const gate = makeViewer('gate');
    expect(requireRole(admin, 'admin')).toEqual({ ok: true, value: admin });
    expect(requireRole(gate, 'gate', 'admin')).toEqual({ ok: true, value: gate });
  });
});
