'use client';

import { useTranslations } from 'next-intl';
import type { Locale } from '@/i18n/routing';
import type { PackageDayInfo, PackageSeatState } from '@/modules/packages';
import { SeatChipIcon } from '@/ui/seats/seat-glyphs';
import { dayLabelById } from './package-format';

function seatReasonText(
  seat: PackageSeatState,
  days: readonly PackageDayInfo[],
  locale: Locale,
  t: ReturnType<typeof useTranslations<'packages'>>,
): string {
  if (seat.state === 'free') return t('seatFree');
  if (seat.state === 'held_by_you') return t('seatHeldByYou');
  if (seat.blockedRaceDayIds.length > 0) {
    return t('seatTakenOnDays', { days: dayLabelById(days, seat.blockedRaceDayIds, locale) });
  }
  if (seat.heldByViewerRaceDayIds.length > 0) {
    return t('seatHeldPartiallyOnDays', {
      days: dayLabelById(days, seat.heldByViewerRaceDayIds, locale),
    });
  }
  return t('seatUnavailable');
}

function SeatCheckboxTile({
  seat,
  checked,
  days,
  locale,
  disabled,
  onToggle,
}: {
  seat: PackageSeatState;
  checked: boolean;
  days: readonly PackageDayInfo[];
  locale: Locale;
  disabled: boolean;
  onToggle: (seatId: number) => void;
}) {
  const t = useTranslations('packages');
  const code = `${seat.row}${seat.number}`;
  const isAvailable = seat.state === 'free' || seat.state === 'held_by_you';
  const reason = seatReasonText(seat, days, locale, t);
  const typeTag =
    seat.type === 'wheelchair'
      ? t('wheelchairTag')
      : seat.type === 'companion'
        ? t('companionTag')
        : null;

  if (!isAvailable) {
    return (
      <div
        role="group"
        aria-label={`${code}, ${reason}`}
        className="flex min-h-[44px] flex-col justify-center gap-0.5 rounded-[6px] border border-dashed border-field bg-mist px-3 py-2 text-muted"
      >
        <span className="flex items-center gap-1.5 text-base font-medium tabular-nums">
          <SeatChipIcon state="sold" type={seat.type} />
          <span>{code}</span>
        </span>
        <span className="text-[max(16px,0.9rem)] leading-snug text-ink">{reason}</span>
      </div>
    );
  }

  const isHeldByYou = seat.state === 'held_by_you';
  return (
    <label
      className={`flex min-h-[44px] cursor-pointer flex-col justify-center gap-0.5 rounded-[6px] border px-3 py-2 transition-[background-color,border-color] duration-[var(--motion-fast)] motion-reduce:transition-none ${
        checked
          ? 'border-2 border-ink bg-ink text-paper'
          : isHeldByYou
            ? 'border-2 border-dashed border-ink bg-mist text-ink hover:bg-paper'
            : 'border-field bg-surface text-ink hover:bg-mist'
      }`}
    >
      <span className="flex items-center gap-2 text-base font-semibold tabular-nums">
        <input
          type="checkbox"
          name="seatId"
          value={String(seat.seatId)}
          checked={checked}
          disabled={disabled}
          onChange={() => onToggle(seat.seatId)}
          className="h-5 w-5 shrink-0 accent-turf"
        />
        <SeatChipIcon state={checked ? 'mine' : 'free'} type={seat.type} />
        <span>{code}</span>
      </span>
      {isHeldByYou && !checked ? (
        <span className="text-[max(16px,0.9rem)] text-ink">{t('seatHeldByYou')}</span>
      ) : null}
      {typeTag ? (
        <span className={`text-[max(16px,0.9rem)] ${checked ? 'text-paper' : 'text-muted'}`}>
          {typeTag}
        </span>
      ) : null}
    </label>
  );
}

export function PackageSeatGrid({
  seats,
  selectedIds,
  days,
  locale,
  disabled,
  onToggleSeat,
}: {
  seats: readonly PackageSeatState[];
  selectedIds: ReadonlySet<number>;
  days: readonly PackageDayInfo[];
  locale: Locale;
  disabled: boolean;
  onToggleSeat: (seatId: number) => void;
}) {
  const t = useTranslations('packages');
  const byRow = new Map<string, PackageSeatState[]>();
  for (const seat of seats) {
    const bucket = byRow.get(seat.row) ?? [];
    bucket.push(seat);
    byRow.set(seat.row, bucket);
  }
  const hasAnyFree = seats.some((s) => s.state === 'free' || s.state === 'held_by_you');

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap gap-4 border-y border-rule py-3 text-[max(16px,0.9rem)] text-ink">
        <span className="inline-flex items-center gap-1.5">
          <span aria-hidden="true" className="inline-block h-4 w-4 rounded-[3px] border border-field bg-surface" />
          {t('seatFree')}
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span aria-hidden="true" className="inline-block h-4 w-4 rounded-[3px] border border-ink bg-ink" />
          {t('seatSelected')}
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span aria-hidden="true" className="inline-block h-4 w-4 rounded-[3px] border-2 border-dashed border-ink bg-mist" />
          {t('seatHeldByYou')}
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span aria-hidden="true" className="inline-block h-4 w-4 rounded-[3px] border border-dashed border-field bg-mist" />
          {t('seatUnavailable')}
        </span>
      </div>

      {!hasAnyFree ? (
        <p className="rounded-[6px] border border-field bg-mist p-4 text-base text-ink">
          {t('noSeatsFree')}
        </p>
      ) : null}

      <p className="text-base text-muted">{t('wheelchairHint')}</p>

      <div className="space-y-5">
        {[...byRow.entries()].map(([row, rowSeats]) => (
          <fieldset key={row} className="space-y-2.5 border-b border-rule pb-5">
            <legend className="text-base font-semibold text-ink">
              {t('seatListHeading', { row })}
            </legend>
            <div className="grid grid-cols-[repeat(auto-fill,minmax(max(7rem,calc((100%-2.6rem)/5)),1fr))] gap-2.5">
              {rowSeats.map((seat) => (
                <SeatCheckboxTile
                  key={seat.seatId}
                  seat={seat}
                  checked={selectedIds.has(seat.seatId)}
                  days={days}
                  locale={locale}
                  disabled={disabled}
                  onToggle={onToggleSeat}
                />
              ))}
            </div>
          </fieldset>
        ))}
      </div>
    </div>
  );
}
