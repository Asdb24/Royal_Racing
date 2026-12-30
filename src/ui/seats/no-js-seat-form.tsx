import { DEFAULT_BOOKING_LIMITS } from '@/lib/booking-limits';
import type { FullSeatMessages } from './labels';
import { seatKey } from './geometry';
import { formatMoneyMinor } from './format-money';
import type { SeatItem, SeatLocale, StandCode, StandSummary } from './types';

export interface NoJsSeatFormProps {
  raceDayId: number;
  slug: string;
  locale: SeatLocale;
  stands: readonly StandSummary[];
  standIdByCode: Partial<Record<StandCode, number>>;
  activeStand: StandSummary;
  seats: readonly SeatItem[];
  labels: FullSeatMessages;
  maxTickets?: number;
  ballotEntryId?: number;
  allowWaitlistStand?: boolean;
  holdSeatsAction: (formData: FormData) => Promise<void>;
  holdGeneralAction: (formData: FormData) => Promise<void>;
  basePath: string;
}

export function NoJsSeatForm({
  raceDayId,
  slug,
  locale,
  stands,
  standIdByCode,
  activeStand,
  seats,
  labels,
  maxTickets = DEFAULT_BOOKING_LIMITS.ticketsPerDay,
  ballotEntryId,
  allowWaitlistStand = false,
  holdSeatsAction,
  holdGeneralAction,
  basePath,
}: NoJsSeatFormProps) {
  if (activeStand.hasWaitlist && !allowWaitlistStand && !ballotEntryId) {
    return null;
  }
  const freeSeats = seats.filter((s) => s.state === 'free' || s.state === 'mine');
  const activeStandId = standIdByCode[activeStand.code] ?? 0;
  const standingCap = Math.min(Math.max(0, activeStand.freeCount), Math.max(1, maxTickets));
  const standingOptions = Array.from({ length: standingCap }, (_, i) => i + 1);

  return (
    <noscript>
      <section className="mt-8 border-t-2 border-ink bg-surface p-5">
        <h3 className="text-[1.25rem] font-semibold text-ink">{labels.booking.noJsHeading}</h3>
        <p className="mt-1 text-base text-muted">{labels.booking.noJsIntro}</p>

        <nav aria-label={labels.booking.noJsStandLinks} className="mt-4 flex flex-wrap gap-2">
          {stands.map((stand) => (
            <a
              key={stand.code}
              href={`${basePath}?stand=${stand.code}`}
              className={`inline-flex min-h-[44px] items-center rounded-[6px] border px-4 text-base font-medium no-underline ${
                stand.code === activeStand.code
                  ? 'border-ink bg-ink text-paper'
                  : 'border-field bg-paper text-ink'
              }`}
            >
              {stand.name} ({formatMoneyMinor(stand.priceMinor, stand.currency, locale)})
            </a>
          ))}
        </nav>

        {activeStand.kind === 'general' ? (
          standingCap === 0 ? (
            <p className="mt-5 text-base font-medium text-muted">{labels.booking.standingSoldOut}</p>
          ) : (
            <form action={holdGeneralAction} className="mt-5 flex flex-wrap items-end gap-4">
              <input type="hidden" name="locale" value={locale} />
              <input type="hidden" name="slug" value={slug} />
              <input type="hidden" name="raceDayId" value={String(raceDayId)} />
              <input type="hidden" name="standId" value={String(activeStandId)} />
              {ballotEntryId ? <input type="hidden" name="entryId" value={String(ballotEntryId)} /> : null}
              <label className="flex flex-col gap-1 text-base font-medium text-ink">
                <span>{labels.booking.standingCountLabel}</span>
                <select
                  name="count"
                  defaultValue="1"
                  className="min-h-[44px] rounded-[6px] border border-field bg-surface px-3 text-base text-ink"
                >
                  {standingOptions.map((n) => (
                    <option key={n} value={String(n)}>{n}</option>
                  ))}
                </select>
              </label>
              <button
                type="submit"
                className="inline-flex min-h-[44px] items-center rounded-[6px] bg-ink px-5 text-base font-semibold text-paper"
              >
                {labels.booking.standingHoldAction}
              </button>
            </form>
          )
        ) : freeSeats.length === 0 ? (
          <p className="mt-5 text-base font-medium text-muted">{labels.standPicker.soldOut}</p>
        ) : (
          <form action={holdSeatsAction} className="mt-5">
            <input type="hidden" name="locale" value={locale} />
            <input type="hidden" name="slug" value={slug} />
            <input type="hidden" name="raceDayId" value={String(raceDayId)} />
            <input type="hidden" name="stand" value={activeStand.code} />
            {ballotEntryId ? <input type="hidden" name="entryId" value={String(ballotEntryId)} /> : null}

            <div className="grid grid-cols-2 gap-2 min-[420px]:grid-cols-3 min-[640px]:grid-cols-6">
              {freeSeats.map((seat) => {
                const code = seatKey(seat.row, seat.number);
                return (
                  <label
                    key={seat.id}
                    className="inline-flex min-h-[44px] min-w-0 items-center gap-2 rounded-[6px] border border-field bg-paper px-2.5 text-base text-ink"
                  >
                    <input type="checkbox" name="seatId" value={String(seat.id)} className="h-5 w-5 shrink-0" />
                    <span className="break-words">{code}</span>
                  </label>
                );
              })}
            </div>

            <button
              type="submit"
              className="mt-5 inline-flex min-h-[44px] items-center rounded-[6px] bg-ink px-6 text-base font-semibold text-paper"
            >
              {labels.booking.noJsSubmit}
            </button>
          </form>
        )}
      </section>
    </noscript>
  );
}
