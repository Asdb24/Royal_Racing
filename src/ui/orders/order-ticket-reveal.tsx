'use client';

import { useEffect, useRef } from 'react';
import Image from 'next/image';
import { useTranslations } from 'next-intl';
import type { OrderPageData } from '@/app/[locale]/orders/[code]/order-page-data';
import type { Locale } from '@/i18n/routing';
import { standNameKey } from '@/lib/stand-names';
import { buttonClasses } from '@/ui/button';
import { Course, sourcedSurfaceOrder } from '@/ui/course';
import styles from './order-reveal.module.css';

export interface OrderTicketRevealProps {
  data: OrderPageData;
  locale: Locale;
  shouldAnimateOnArrival: boolean;
}

export function OrderTicketReveal({
  data,
  locale,
  shouldAnimateOnArrival,
}: OrderTicketRevealProps) {
  const t = useTranslations('orders');
  const tCourse = useTranslations('common.course');
  const listRef = useRef<HTMLUListElement | null>(null);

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

  const raceTitle =
    locale === 'ja' ? (data.raceNameJa ?? data.raceNameEn) : data.raceNameEn;
  const venueTitle =
    locale === 'ja'
      ? (data.order.raceDay.venueNameJa ?? data.order.raceDay.venueNameEn)
      : data.order.raceDay.venueNameEn;

  return (
    <section aria-labelledby="order-tickets-heading" className="border-t border-rule pt-6">
      <h2 id="order-tickets-heading" className="text-[1.3rem] font-semibold text-ink">
        {t('ticketsHeading')}
      </h2>

      <ul ref={listRef} className="mt-4 grid grid-cols-1 gap-5 min-[760px]:grid-cols-2">
        {itemsWithTickets.map((item) => {
          const code = item.ticketCode!;
          const qrUrl = data.ticketQrUrls[code];
          const standName = tCourse(standNameKey(item.standCode, data.order.raceDay.venueDirection));
          const seatText =
            item.standKind === 'reserved'
              ? t('seatLabel', { seat: `${item.row}${item.number}` })
              : t('generalAdmission');
          const status = item.ticketStatus ?? 'valid';

          return (
            <li
              key={code}
              data-reveal-item="1"
              className={`${styles.ticketReveal} flex flex-col justify-between gap-4 rounded-[6px] border-2 border-ink bg-surface p-5`}
            >
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-lg font-semibold text-ink">{raceTitle}</p>
                  <p className="text-[max(16px,0.9rem)] text-muted">{venueTitle}</p>
                  <p className="mt-2 text-base font-medium text-ink">
                    {item.standKind === 'reserved' ? `${standName} · ${seatText}` : standName}
                  </p>
                  <p className="mt-1 font-mono text-[max(16px,0.9rem)] text-muted">{code}</p>
                </div>
                <Course
                  surfaceOrder={sourcedSurfaceOrder(data.venueSlug)}
                  surfaces={data.venueSurface}
                  direction={data.venueDirection}
                  size="mini"
                  decorative
                />
              </div>

              <div className="flex flex-wrap items-center justify-between gap-4 border-t border-dashed border-field pt-4">
                <span
                  className={`inline-flex rounded-[4px] border px-2.5 py-0.5 text-[max(16px,0.9rem)] font-medium ${
                    status === 'cancelled'
                      ? 'border-finish bg-surface text-finish'
                      : 'border-ink bg-surface text-ink'
                  }`}
                >
                  {t(`ticketStatus.${status}`)}
                </span>

                {qrUrl && status === 'valid' ? (
                  <div className={`${styles.qrReveal} rounded-[4px] border border-rule bg-white p-1.5`}>
                    <Image
                      src={qrUrl}
                      alt={t('ticketQrAlt', { code })}
                      width={132}
                      height={132}
                      unoptimized
                      style={{ imageRendering: 'pixelated' }}
                      className="block h-[132px] w-[132px]"
                    />
                  </div>
                ) : null}
              </div>

              {status === 'valid' ? (
                <a
                  href={`/api/tickets/${encodeURIComponent(code)}/calendar?locale=${locale}`}
                  className={buttonClasses('quiet')}
                >
                  {t('calendarLink')}
                </a>
              ) : null}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
