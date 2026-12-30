'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import type { OrderPageData } from '@/app/[locale]/orders/[code]/order-page-data';
import type { Locale } from '@/i18n/routing';
import { FormStatusBanner } from '@/ui/form-error';
import { OrderTicketCard } from './order-ticket-card';

export interface OrderTicketRevealProps {
  data: OrderPageData;
  locale: Locale;
  shouldAnimateOnArrival: boolean;
  viewerIsDemo?: boolean;
  viewerEmailVerified?: boolean;
  initialTransferBanner?: string;
  initialTransferKey?: string;
}

export function OrderTicketReveal({
  data,
  locale,
  shouldAnimateOnArrival,
  viewerIsDemo = false,
  viewerEmailVerified = true,
  initialTransferBanner,
  initialTransferKey,
}: OrderTicketRevealProps) {
  const t = useTranslations('orders');
  const listRef = useRef<HTMLUListElement | null>(null);
  const [banner, setBanner] = useState<{ message: string; seq: number }>({
    message: initialTransferBanner ?? '',
    seq: 0,
  });
  const bannerKey = initialTransferKey ?? initialTransferBanner ?? '';
  const [prevBannerKey, setPrevBannerKey] = useState(bannerKey);
  if (bannerKey && bannerKey !== prevBannerKey) {
    setPrevBannerKey(bannerKey);
    if (initialTransferBanner) {
      setBanner((prev) => ({ message: initialTransferBanner, seq: prev.seq + 1 }));
    }
  }

  const handleTransferChanged = useCallback((message: string) => {
    setBanner((prev) => ({ message, seq: prev.seq + 1 }));
  }, []);

  useEffect(() => {
    if (!shouldAnimateOnArrival || !listRef.current) return;
    const key = `rr_ticket_revealed_${data.order.code}`;
    let shouldPlay = true;
    try {
      if (window.sessionStorage.getItem(key) === '1') {
        shouldPlay = false;
      } else {
        window.sessionStorage.setItem(key, '1');
      }
    } catch {
      shouldPlay = true;
    }
    if (!shouldPlay) return;
    for (const el of listRef.current.querySelectorAll<HTMLLIElement>('[data-reveal-item]')) {
      el.dataset.animate = 'true';
    }
  }, [shouldAnimateOnArrival, data.order.code]);

  const itemsWithTickets = data.order.items.filter((i) => i.ticketCode !== null);
  if (itemsWithTickets.length === 0) return null;

  return (
    <section aria-labelledby="order-tickets-heading" className="border-t border-rule pt-6">
      <h2 id="order-tickets-heading" className="text-[1.3rem] font-semibold text-ink">
        {t('ticketsHeading')}
      </h2>

      <div className={banner.message ? 'mt-3' : 'sr-only'}>
        <FormStatusBanner message={banner.message || undefined} attemptId={banner.seq} />
      </div>

      <ul ref={listRef} className="mt-4 grid grid-cols-1 gap-5 min-[760px]:grid-cols-2">
        {itemsWithTickets.map((item) => (
          <OrderTicketCard
            key={item.orderItemId}
            item={item}
            data={data}
            locale={locale}
            viewerIsDemo={viewerIsDemo}
            viewerEmailVerified={viewerEmailVerified}
            onTransferChanged={handleTransferChanged}
          />
        ))}
      </ul>
    </section>
  );
}
