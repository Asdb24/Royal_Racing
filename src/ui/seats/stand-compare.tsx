'use client';

import { isMotionReduced } from '@/ui/motion/motion-pref';
import { formatMoneyMinor } from './format-money';
import { formatLabel, type FullSeatMessages } from './labels';
import type {
  SeatLocale,
  StandCode,
  StandSummary,
  TrackDirection,
  TrackDiscipline,
  TrackSurface,
} from './types';
import { ViewFromSeat } from './view-from-seat';

export interface StandCompareProps {
  stands: readonly StandSummary[];
  compareCodes: readonly StandCode[];
  surface: TrackSurface;
  direction: TrackDirection;
  discipline: TrackDiscipline;
  locale: SeatLocale;
  labels: FullSeatMessages;
  onSelectStand: (code: StandCode) => void;
  onRemoveCompare: (code: StandCode) => void;
}

export function StandCompare({
  stands,
  compareCodes,
  surface,
  direction,
  discipline,
  locale,
  labels,
  onSelectStand,
  onRemoveCompare,
}: StandCompareProps) {
  const compared = compareCodes
    .map((code) => stands.find((s) => s.code === code))
    .filter((s): s is StandSummary => Boolean(s));

  if (compared.length === 0) return null;

  return (
    <section
      aria-labelledby="stand-compare-heading"
      data-testid="stand-compare"
      className="mt-8 border-t border-rule pt-8"
    >
      <h3 id="stand-compare-heading" className="text-[1.35rem] font-semibold text-ink">
        {formatLabel(labels.compare.heading, { count: compared.length })}
      </h3>
      <p className="mt-1 text-base text-muted">{labels.compare.intro}</p>
      {compared.length >= 3 ? (
        <p className="mt-1 text-base font-medium text-ink">{labels.compare.limitNotice}</p>
      ) : null}

      <div className="mt-5 grid grid-cols-1 gap-6 min-[768px]:grid-cols-2 min-[1024px]:grid-cols-3">
        {compared.map((stand) => (
          <article
            key={stand.code}
            className="flex flex-col gap-3 border-t-2 border-ink bg-surface p-4"
          >
            <div className="flex items-start justify-between gap-2">
              <h4 className="text-[1.15rem] font-semibold text-ink">{stand.name}</h4>
              <button
                type="button"
                aria-label={formatLabel(labels.compare.removeCompare, { stand: stand.name })}
                onClick={() => onRemoveCompare(stand.code)}
                className="inline-flex min-h-[44px] min-w-[44px] shrink-0 cursor-pointer items-center justify-center rounded-[6px] border border-field px-2 text-base text-ink hover:bg-mist"
              >
                ×
              </button>
            </div>

            <ViewFromSeat
              stand={stand.code}
              seat={null}
              surface={surface}
              direction={direction}
              discipline={discipline}
              standName={stand.name}
              covered={stand.covered}
              labels={labels.view}
            />

            <dl className="grid grid-cols-2 gap-2 border-t border-rule pt-3 text-base">
              <div>
                <dt className="text-muted">{labels.compare.colPrice}</dt>
                <dd className="font-semibold text-ink tabular-nums">
                  {formatMoneyMinor(stand.priceMinor, stand.currency, locale)}
                </dd>
              </div>
              <div>
                <dt className="text-muted">{labels.compare.colType}</dt>
                <dd className="font-medium text-ink">
                  {stand.kind === 'general' ? labels.standPicker.standingBadge : labels.standPicker.reservedBadge}
                </dd>
              </div>
              <div>
                <dt className="text-muted">{labels.compare.colRoof}</dt>
                <dd className="font-medium text-ink">
                  {stand.covered ? labels.standPicker.coveredYes : labels.standPicker.coveredNo}
                </dd>
              </div>
              <div>
                <dt className="text-muted">{labels.compare.colSeats}</dt>
                <dd className="font-medium text-ink tabular-nums">
                  {stand.freeCount > 0
                    ? formatLabel(stand.kind === 'general' ? labels.standPicker.seatsLeftStanding : labels.standPicker.seatsLeft, { count: stand.freeCount })
                    : labels.standPicker.soldOut}
                </dd>
              </div>
            </dl>

            <button
              type="button"
              onClick={() => {
                onSelectStand(stand.code);
                document.getElementById('seat-selection')?.scrollIntoView({ behavior: isMotionReduced() ? 'auto' : 'smooth', block: 'start' });
              }}
              className="mt-auto inline-flex min-h-[44px] w-full cursor-pointer items-center justify-center rounded-[6px] border border-ink bg-ink px-4 text-base font-medium text-paper hover:bg-turf"
            >
              {formatLabel(labels.compare.selectStand, { stand: stand.name })}
            </button>
          </article>
        ))}
      </div>
    </section>
  );
}
