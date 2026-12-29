import { createElement, type ComponentProps, type ComponentType, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { NextIntlClientProvider } from 'next-intl';
import { describe, expect, it, vi } from 'vitest';
import type { SimulatorSessionData } from '@/app/[locale]/pay/simulator/[ref]/simulator-data';
import { loadMessages } from '@/i18n/messages';
import { SimulatorGateway } from './simulator-gateway';

vi.mock('@/i18n/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  Link: ({ href, children, ...rest }: { href: string; children: ReactNode; [key: string]: unknown }) =>
    createElement('a', { href, ...rest }, children),
}));
vi.mock('@/app/[locale]/pay/simulator/[ref]/actions', () => ({ simulateOutcomeAction: vi.fn() }));

const Provider = NextIntlClientProvider as unknown as ComponentType<
  Omit<ComponentProps<typeof NextIntlClientProvider>, 'children'> & { children?: ReactNode }
>;

const SESSION: SimulatorSessionData = {
  paymentId: 99, orderId: 10, gatewayRef: 'sim_99_RRDEMO1234', orderCode: 'RRDEMO1234',
  amountMinor: 5000, currency: 'USD', paymentStatus: 'open', orderStatus: 'pending',
  venueNameEn: 'Churchill Downs', venueNameJa: 'チャーチルダウンズ競馬場', onDate: '2027-05-01',
};

function stripDetails(html: string): string {
  return html.replace(/<details[\s\S]*?<\/details>/g, '').replace(/<input\b[^>]*>/g, '');
}

describe('Item 3: non-technical demo payment gateway', () => {
  it.each([
    { locale: 'en' as const, labels: ['Payment succeeded', 'Card declined', 'Bank replies late'] },
    { locale: 'ja' as const, labels: ['支払い成功', 'カードが承認されない', '銀行の応答が遅い'] },
    { locale: 'vi' as const, labels: ['Thanh toán thành công', 'Thẻ bị từ chối', 'Ngân hàng trả lời chậm'] },
  ])('uses outcome-focused plain language and hides jargon in collapsed details ($locale)', async ({ locale, labels }) => {
    const messages = await loadMessages(locale);
    const html = renderToStaticMarkup(
      createElement(Provider, { locale, messages, timeZone: 'Asia/Tokyo' },
        createElement(SimulatorGateway, { session: SESSION, locale }),
      ),
    );
    const visibleMain = stripDetails(html);
    for (const label of labels) expect(visibleMain).toContain(label);
    expect(visibleMain).not.toMatch(/webhook|HMAC|payment\.succeeded|payment\.declined|sim_99_RRDEMO1234|Sandbox|サンドボックス/i);

    const detailsMatch = html.match(/<details\b([^>]*)>([\s\S]*?)<\/details>/);
    expect(detailsMatch).not.toBeNull();
    expect(detailsMatch![1]).not.toMatch(/\bopen\b/);
    expect(detailsMatch![2]).toContain('sim_99_RRDEMO1234');
    expect(detailsMatch![2]).toContain('/api/webhooks/simulator');
    expect(detailsMatch![2]).toContain('payment.succeeded');
  });

  it('U-16: renders closed-session panel with return links when paymentStatus is no longer open', async () => {
    const messages = await loadMessages('en');
    const html = renderToStaticMarkup(
      createElement(Provider, { locale: 'en', messages, timeZone: 'UTC' },
        createElement(SimulatorGateway, { session: { ...SESSION, paymentStatus: 'succeeded' }, locale: 'en' }),
      ),
    );
    expect(html).not.toContain('name="outcome"');
    expect(html).toContain('href="/orders/RRDEMO1234"');
    expect(html).toContain('href="/checkout/RRDEMO1234"');
  });
});
