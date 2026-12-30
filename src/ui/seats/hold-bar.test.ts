import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { HoldBar, type HoldBarOrder } from './hold-bar';

let mockPathname = '/race-days/churchill-downs-2027-05-01';

vi.mock('@/i18n/navigation', () => ({
  usePathname: () => mockPathname,
  Link: ({
    href,
    children,
    ...rest
  }: {
    href: string;
    children: React.ReactNode;
    [key: string]: unknown;
  }) => createElement('a', { href, ...rest }, children),
}));

const sampleOrder: HoldBarOrder = {
  orderId: 42,
  code: 'RR23456789',
  expiresAt: '2027-05-01T12:10:00.000Z',
  totalMinor: 24000,
  currency: 'USD',
  raceDaySlug: 'churchill-downs-2027-05-01',
  extensionsLeft: 2,
  holdDurationSeconds: 600,
  items: [
    { seatId: 101, standCode: 'main', row: 'E', number: 9, priceMinor: 12000 },
    { seatId: 102, standCode: 'main', row: 'E', number: 10, priceMinor: 12000 },
  ],
};

describe('HoldBar', () => {
  it('renders localized checkout link, seat summary, and countdown rail', () => {
    mockPathname = '/race-days/churchill-downs-2027-05-01';
    const htmlVi = renderToStaticMarkup(
      createElement(HoldBar, {
        initialOrder: sampleOrder,
        initialServerTime: '2027-05-01T12:00:00.000Z',
        locale: 'vi',
        onExtendHold: vi.fn(),
        onReleaseHold: vi.fn(),
      }),
    );
    expect(htmlVi).toContain('href="/checkout/RR23456789"');
    expect(htmlVi).toContain('Đi tới thanh toán');
    expect(htmlVi).toContain('E9, E10');
    expect(htmlVi).toContain('Thêm 10 phút');
    expect(htmlVi).toContain('Bỏ giữ');
  });

  it('hides itself on /admin and /pay routes', () => {
    for (const path of ['/admin', '/admin/race-days', '/pay', '/pay/RR23456789']) {
      mockPathname = path;
      const html = renderToStaticMarkup(
        createElement(HoldBar, {
          initialOrder: sampleOrder,
          initialServerTime: '2027-05-01T12:00:00.000Z',
          locale: 'en',
        }),
      );
      expect(html, `HoldBar must hide on ${path}`).toBe('');
    }
  });

  it('renders nothing when there is no active order', () => {
    mockPathname = '/season';
    const html = renderToStaticMarkup(
      createElement(HoldBar, {
        initialOrder: null,
        initialServerTime: null,
        locale: 'ja',
      }),
    );
    expect(html).toBe('');
  });

  it('keeps role="alert" live region mounted even when there is no error (U-18)', () => {
    mockPathname = '/race-days/churchill-downs-2027-05-01';
    const html = renderToStaticMarkup(
      createElement(HoldBar, {
        initialOrder: sampleOrder,
        initialServerTime: '2027-05-01T12:00:00.000Z',
        locale: 'en',
      }),
    );
    expect(html).toContain('role="alert"');
  });
});
